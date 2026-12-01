import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {AccessError,tokenHash} from '../auth.js';
import {assistantPrincipal} from './principal.js';
import {createMainAdapter} from './mainAdapter.js';
import {runAssistant} from './orchestrator.js';
import {createGroqPlanner} from './provider.js';
import {readGroqConfiguration} from './configuration.js';
import {qaDiagnostic} from './diagnostics.js';

export function assistantStatusForRole(data,role){
  void role;
  const {provider,providerReason,requests,providerRequests,errors,completed,...publicData}=data;
  return {...publicData,serviceMode:provider?.provider==='GROQ'?'STANDARD':'BASIC'};
}

// The normal UI receives only verified presentation data, never model IDs,
// provider diagnostics, tool plans or raw provider error messages.
export function publicAssistantReply(reply){
  const {metrics,tools,...publicData}=reply;
  return {...publicData,serviceMode:metrics?.provider==='GROQ'||tools?.some(t=>t.name==='get_room_location')&&!metrics?.providerError?'STANDARD':'BASIC',
    ...(metrics?.privacy?.blocked?{privacyNotice:'Câu hỏi có thông tin xác thực đã được giữ tại máy.'}:{})};
}

export async function selectAssistantProvider(pool,config,env=process.env,loadConfiguration=readGroqConfiguration){
  const enabled=config.assistantEnabled??env.NETCONTROL_ASSISTANT_ENABLED!=='false';
  let provider=null,providerReason='CLOUD_MAIN_DATA_DISABLED';
  // Main opt-in comes from the user's private DPAPI configuration. QA defaults
  // explicitly local; tests never discover a configured production credential.
  if(!enabled||env.NETCONTROL_ASSISTANT_PROVIDER==='local'||config.assistantSyntheticQa===false||env.NODE_ENV==='test'&&config.assistantSyntheticQa!==true)return {enabled,provider,providerReason:'LOCAL_MODE'};
  if(config.assistantSyntheticQa===true){
    let target;
    try{[[target]]=await pool.query('SELECT DATABASE() AS schemaName');}catch{return {enabled,provider,providerReason:'ASSISTANT_CLOUD_QA_TARGET_UNVERIFIED'};}
    if(!/^netcontrol_pilot_[a-z0-9_]+$/.test(target?.schemaName??''))providerReason='ASSISTANT_CLOUD_QA_TARGET_REQUIRED';
    if(providerReason==='ASSISTANT_CLOUD_QA_TARGET_REQUIRED')return {enabled,provider,providerReason};
  }
  try{
    let settings=await loadConfiguration();
    // Retain explicit, synthetic-QA-only environment configuration for CI.
    if(!settings&&config.assistantSyntheticQa===true&&env.NETCONTROL_ASSISTANT_PROVIDER==='groq'&&env.GROQ_FREE_TIER_CONFIRMED==='1'&&env.GROQ_KEY_CONFIRMED_PRIVATE==='1')settings={apiKey:env.GROQ_API_KEY,model:env.GROQ_MODEL,maxRequests:30};
    if(settings){provider=createGroqPlanner({...settings,scope:config.assistantSyntheticQa===true?'SYNTHETIC_QA_FILTERED_INTENTS':'MAIN_FILTERED_INTENTS'});providerReason=null;}
    else providerReason='GROQ_NOT_CONFIGURED';
  }catch(error){providerReason=/^GROQ_[A-Z_]+$/.test(error.message)?error.message:'GROQ_CONFIGURATION_UNAVAILABLE';}
  return {enabled,provider,providerReason};
}

export async function registerAssistant(app,{pool,auth,machines,catalog,supportReady,payment,config}){
  const {enabled,provider,providerReason}=await selectAssistantProvider(pool,config);
  const adapter=createMainAdapter({pool,machines,catalog,supportReady,paymentMode:payment.mode,seatMap:config.assistantSeatMap,virtualRoom:config.virtualRoomEnabled!==false});
  const states=new Map(),attempts=new Map(),totals={requests:0,providerRequests:0,errors:0,completed:0};
  const status=()=>({enabled,readOnly:true,manualAdmin:true,provider:provider?.status?.()??{provider:'DETERMINISTIC_MAIN',model:null,scope:'MAIN_LOCAL_ONLY'},providerReason,
    data:'Main authenticated read services',paymentMode:payment.mode,physicalTopologyVerified:adapter.metadata.physicalTopologyVerified,virtualTopologyVerified:adapter.metadata.virtualTopologyVerified,
    financialAutomation:false,cloudMainDataEnabled:false,cloudFilteredIntentEnabled:Boolean(provider),privacyVersion:'filtered-intent-v1',history:'ephemeral per authenticated token and role',...totals});
  const signed=auth.middleware();let closed=false;
  const evidence=(reply,requestId)=>{if(config.assistantQa===true&&typeof config.assistantQaEvidenceSink==='function')config.assistantQaEvidenceSink(qaDiagnostic(reply,requestId,provider?.status?.()??{provider:'DETERMINISTIC_MAIN',requests:0}));};
  evidence(null,null);
  function profile(req){const value=req.get('x-netcontrol-profile');if(value!==req.user.role)throw new AccessError(403,'PROFILE_ROLE_MISMATCH','Giao diện không khớp tài khoản đăng nhập.');}
  function prune(){const now=Date.now();for(const [key,state] of states)if(!state.busy&&state.until<now)states.delete(key);for(const [key,a] of attempts)if(a.until<now)attempts.delete(key);}
  app.get('/api/assistant',signed,(req,res)=>{profile(req);res.json(assistantStatusForRole(status(),req.user.role));});
  app.post('/api/assistant/reset',signed,(req,res)=>{profile(req);const key=tokenHash(req.token)+':'+req.user.role;const state=states.get(key);state?.controller?.abort();states.delete(key);res.json({ok:true});});
  app.post('/api/assistant/chat',signed,async(req,res)=>{
    profile(req);
    if(!enabled||closed)throw new AccessError(503,'ASSISTANT_DISABLED','Trợ lý đang tắt. FAQ, Thao tác nhanh và nhắn Admin vẫn dùng ở màn Hỗ trợ.');
    const raw=req.body;
    if(!raw||Array.isArray(raw)||Object.keys(raw).some(k=>!['text','requestId'].includes(k))||typeof raw.text!=='string'||!raw.text.trim()||raw.text.length>1200||typeof raw.requestId!=='string'||!/^[-a-f0-9]{36}$/i.test(raw.requestId))throw new AccessError(400,'INVALID_MESSAGE','Câu hỏi hoặc mã gửi không hợp lệ.');
    prune();const key=tokenHash(req.token)+':'+req.user.role,now=Date.now();let state=states.get(key);
    if(!state){if(states.size>=100)throw new AccessError(429,'ASSISTANT_CAPACITY','Trợ lý đang bận. Hãy thử lại hoặc nhắn Admin.');state={id:randomUUID(),principal:assistantPrincipal(req.user),until:now+15*60000,cache:new Map(),task:null,selection:null};states.set(key,state);}
    const streaming=(req.get('accept')??'').includes('application/x-ndjson');
    const startStream=()=>{res.status(200).set({'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});res.flushHeaders();};
    const emit=(type,data)=>{if(!res.destroyed&&!res.writableEnded)res.write(JSON.stringify({type,...data})+'\n');};
    const cached=state.cache.get(raw.requestId);
    if(cached){if(cached.text!==raw.text)throw new AccessError(409,'REQUEST_CONFLICT','Mã gửi đã thuộc câu hỏi khác.');if(streaming){startStream();emit('result',{reply:cached.reply});return res.end();}return res.json(cached.reply);}
    if(state.busy)throw new AccessError(409,'ASSISTANT_BUSY','Đang xử lý câu hỏi trước.');
    const attempt=attempts.get(req.user.userId)??{count:0,until:now+60000};attempts.set(req.user.userId,attempt);
    if(++attempt.count>(config.assistantRateLimit??30))throw new AccessError(429,'ASSISTANT_RATE_LIMIT','Bạn gửi hơi nhanh. Hãy đợi một chút; các màn nghiệp vụ và nhắn Admin vẫn hoạt động.');
    state.busy=true;state.until=now+15*60000;state.controller=new AbortController();const started=performance.now();totals.requests++;
    const onClose=()=>{if(!res.writableFinished)state.controller.abort();};res.on('close',onClose);
    const assertActive=async(reader)=>{if(closed||state.controller.signal.aborted||states.get(key)!==state)throw new AccessError(401,'UNAUTHENTICATED','Phiên hội thoại đã được thay đổi.');
      const current=await auth.authenticate(req.token,reader);if(current.userId!==state.principal.userId||current.role!==state.principal.role)throw new AccessError(401,'UNAUTHENTICATED','Tài khoản đã thay đổi.');};
    try{
      if(streaming){startStream();emit('stage',{stage:'received'});}
      const reply=await runAssistant(state,raw.text.trim(),{adapter,assertActive,provider,signal:state.controller.signal,onProgress:stage=>{if(streaming)emit('stage',{stage});}});
      evidence(reply,raw.requestId);
      await assertActive();const output={...publicAssistantReply(reply),conversationId:state.id,requestId:raw.requestId,serverNow:Date.now(),readOnly:true};
      state.cache.set(raw.requestId,{text:raw.text,reply:output});if(state.cache.size>8)state.cache.delete(state.cache.keys().next().value);
      totals.providerRequests+=reply.metrics.providerRequests;totals.completed++;if(streaming){emit('result',{reply:output});res.end();}else res.json(output);
    }catch(error){totals.errors++;state.task=null;state.selection=null;
      const safe=error instanceof AccessError?error:new AccessError(503,'ASSISTANT_DATA_UNAVAILABLE','Chưa đọc được dữ liệu đã xác minh. Hãy thử lại hoặc nhắn Admin.');
      if(streaming&&res.headersSent){emit('error',{status:safe.status,message:safe.message});if(!res.writableEnded)res.end();}
      else throw safe;
    }finally{res.off('close',onClose);state.busy=false;state.lastDurationMs=performance.now()-started;}
  });
  return {status,close(){closed=true;for(const s of states.values())s.controller?.abort();states.clear();attempts.clear();}};
}
