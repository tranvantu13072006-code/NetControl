// All candidates use the same official Groq endpoint and private key. Only
// filtered intent messages cross this boundary; business tools stay local.
import {nativeMessages,normalizeNative} from './groqNative.js';
export const approvedGroqModels=['qwen/qwen3.8-27b','openai/gpt-oss-20b','openai/gpt-oss-120b'];
const validModel=value=>typeof value==='string'&&/^[A-Za-z0-9_./-]{1,100}$/.test(value);
const duration=value=>{
  if(!value)return 0;if(/^\d+(?:\.\d+)?$/.test(value))return Number(value)*1000;
  let ms=0;for(const m of value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g))ms+=Number(m[1])*({ms:1,s:1000,m:60000,h:3600000}[m[2]]);return ms;
};
const failure=(code,networkRequests)=>Object.assign(Error(code),{networkRequests});
function responseQuota(response){
  const quota={};for(const [field,header] of [['remainingTokens','x-ratelimit-remaining-tokens'],['remainingRequests','x-ratelimit-remaining-requests'],['resetTokens','x-ratelimit-reset-tokens'],['retryAfter','retry-after']]){
    const value=response.headers?.get?.(header);if(value&&/^[\d.hms]{1,40}$/.test(value))quota[field]=value;
  }return quota;
}
function rateDetails(detail,model){
  const text=String(detail?.error?.message??''),kind=text.match(/\b(TPM|TPD|RPM|RPD)\b/);
  const number=label=>{const m=text.match(new RegExp('\\b'+label+'[: ]+([\\d,.]+)','i'));return m?Number(m[1].replaceAll(',','')):null;};
  const escaped=model.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const named=new RegExp('(?:^|[^A-Za-z0-9_./-])'+escaped+'(?:$|[^A-Za-z0-9_./-])','i').test(text)||detail?.error?.model===model;
  // An upgrade URL ending in /billing is not itself a shared billing failure.
  const shared=/organi[sz]ation[- ]wide|shared (?:limit|quota)|all models|billing\s*[:=-]?\s*(?:limit|quota|failure|failed|disabled|required|exceeded|error)|spend limit|(?:organi[sz]ation|project|account)\s+(?:has\s+)?(?:reached|exceeded|exhausted)/i.test(text);
  return {kind:kind?.[1]??'UNKNOWN',scope:named&&!shared?'model':'provider',limit:number('Limit'),used:number('Used'),requested:number('Requested')};
}

export function createGroqPlanner({apiKey,model='qwen/qwen3.8-27b',fallbackModels=[],maxRequests=30,scope='MAIN_FILTERED_INTENTS',fetchImpl=fetch,availabilityState=null,persistAvailability=async()=>{},clock=Date.now}={}){
  if(typeof apiKey!=='string'||!/^gsk_[A-Za-z0-9_-]{16,200}$/.test(apiKey)||!validModel(model)||!Array.isArray(fallbackModels)||fallbackModels.length>2||fallbackModels.some(m=>!approvedGroqModels.includes(m))||!Number.isSafeInteger(maxRequests)||maxRequests<1||maxRequests>30)throw Error('GROQ_CONFIGURATION_REQUIRED');
  const order=[...new Set([model,...fallbackModels])],health=new Map(order.map(id=>[id,{model:id,cooldownUntil:0,disabled:false,lastError:null,quota:{},quotaObservedAt:null,limitDetails:null,requests:0}]));
  let requests=0,pending=false,lastError=null,activeModel=model,globalCooldownUntil=0,persistenceError=null;
  if(availabilityState?.version===1){
    if(Number.isFinite(availabilityState.globalCooldownUntil))globalCooldownUntil=availabilityState.globalCooldownUntil;
    for(const row of availabilityState.models??[])if(health.has(row.model)){
      const h=health.get(row.model);if(Number.isFinite(row.cooldownUntil))h.cooldownUntil=row.cooldownUntil;
      h.disabled=row.disabled===true;h.lastError=/^(?:GROQ|PROVIDER)_[A-Z0-9_]+$/.test(row.lastError??'')?row.lastError:null;
    }
  }
  const persist=async()=>{try{await persistAvailability({version:1,globalCooldownUntil,models:[...health.values()].map(({model,cooldownUntil,disabled,lastError})=>({model,cooldownUntil,disabled,lastError}))});persistenceError=null;}catch{persistenceError='GROQ_AVAILABILITY_SAVE_FAILED';}};
  const available=h=>!h.disabled&&h.cooldownUntil<=clock();
  return {kind:'GROQ',status:()=>{
    const current=health.get(activeModel),ready=order.filter(id=>available(health.get(id))),waits=[...health.values()].filter(h=>!h.disabled).map(h=>h.cooldownUntil);
    return {provider:'GROQ',model:activeModel,configuredModel:model,modelOrder:order,requests,remainingRequests:maxRequests-requests,lastError,scope,
      quota:current.quota,quotaObservedAt:current.quotaObservedAt,limitDetails:current.limitDetails,
      cooldownUntil:globalCooldownUntil>clock()?globalCooldownUntil:ready.length?0:waits.length?Math.min(...waits):null,
      globalCooldownUntil,persistenceError,models:[...health.values()].map(h=>({...h,available:globalCooldownUntil<=clock()&&available(h)}))};
  },async complete(messages,{tools,toolChoice,nativeTools,intentContext,maxTokens=512,signal}={}){
    if(pending)throw failure('PROVIDER_BUSY',0);if(requests>=maxRequests)throw failure('PROVIDER_REQUEST_LIMIT',0);
    if(clock()<globalCooldownUntil||!order.some(id=>available(health.get(id))))throw failure('PROVIDER_QUOTA_WAIT',0);
    pending=true;let used=0;const attempts=[],overall=AbortSignal.timeout(14000);
    try{
      for(const id of order){
        const h=health.get(id);if(!available(h))continue;if(used>=2||requests>=maxRequests)break;
        if(signal?.aborted||overall.aborted)throw failure(signal?.aborted?'PROVIDER_CANCELLED':'PROVIDER_TIMEOUT',used);
        used++;requests++;h.requests++;const started=clock();let mayFailover=false;
        try{
          const native=id.startsWith('openai/gpt-oss-')&&Array.isArray(nativeTools)&&nativeTools.length>0;
          const requestMessages=native?nativeMessages(messages,intentContext):messages,requestTools=native?nativeTools:tools;
          const reserve=Math.ceil((Buffer.byteLength(JSON.stringify(requestMessages))+Buffer.byteLength(JSON.stringify(requestTools??[])))/4)+maxTokens+128;
          const combined=AbortSignal.any([overall,AbortSignal.timeout(6500),...(signal?[signal]:[])]);
          const response=await fetchImpl('https://api.groq.com/openai/v1/chat/completions',{method:'POST',redirect:'error',
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+apiKey},signal:combined,
            body:JSON.stringify({model:id,messages:requestMessages,tools:requestTools,tool_choice:native?'required':toolChoice,parallel_tool_calls:native,temperature:0,max_completion_tokens:maxTokens,stream:false,store:false,...(id.startsWith('openai/gpt-oss-')?{reasoning_effort:'low'}:{})})});
          h.quota=responseQuota(response);h.quotaObservedAt=clock();
          if(!response.ok){
            let detail;try{detail=await response.json();}catch{}
            const allowed=new Set(['model_permission_blocked_project','model_permission_blocked_org','model_decommissioned','model_not_found','invalid_api_key','rate_limit_exceeded','tool_use_failed']);
            const code=allowed.has(detail?.error?.code)?'GROQ_'+detail.error.code.toUpperCase():'PROVIDER_HTTP_'+response.status;
            if(response.status===429){
              h.limitDetails=rateDetails(detail,id);h.cooldownUntil=clock()+Math.max(1000,Math.max(duration(h.quota.retryAfter),duration(h.quota.resetTokens))||60000);
              mayFailover=h.limitDetails.scope==='model';if(!mayFailover)globalCooldownUntil=h.cooldownUntil;
            }else if(/MODEL_PERMISSION_BLOCKED|MODEL_DECOMMISSIONED|MODEL_NOT_FOUND/.test(code)){h.disabled=true;mayFailover=true;}
            else if(code==='GROQ_TOOL_USE_FAILED'){h.cooldownUntil=clock()+30000;mayFailover=true;}
            else if(response.status>=500){h.cooldownUntil=clock()+30000;mayFailover=true;}
            else if(response.status===401||response.status===402||response.status===403){globalCooldownUntil=clock()+60000;}
            throw Error(code);
          }
          const body=await response.json(),choice=body.choices?.[0];
          if(!choice?.message||choice.finish_reason==='length'){h.cooldownUntil=clock()+30000;mayFailover=true;throw Error('PROVIDER_INVALID_OUTPUT');}
          let normalized;try{normalized=native?normalizeNative(choice.message,nativeTools):choice.message;}catch{h.cooldownUntil=clock()+30000;mayFailover=true;throw Error('PROVIDER_INVALID_OUTPUT');}
          h.lastError=null;h.limitDetails=null;activeModel=id;lastError=null;
          if(h.quota.remainingTokens!==undefined&&Number(h.quota.remainingTokens)<reserve&&h.quota.resetTokens)h.cooldownUntil=clock()+duration(h.quota.resetTokens);
          attempts.push({model:id,status:'OK',elapsedMs:clock()-started});await persist();
          return {message:normalized,metrics:{provider:'GROQ',model:typeof body.model==='string'?body.model:id,networkRequests:used,attempts,planFormat:native?'NATIVE_TOOLS':'SUPPORT_PLAN',inputTokens:body.usage?.prompt_tokens??0,outputTokens:body.usage?.completion_tokens??0}};
        }catch(error){
          const code=/^(?:GROQ|PROVIDER)_[A-Z0-9_]+$/.test(error.message)?error.message:signal?.aborted?'PROVIDER_CANCELLED':error.name==='TimeoutError'?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE';
          h.lastError=code;lastError=code;attempts.push({model:id,status:code,elapsedMs:clock()-started});
          if(code==='PROVIDER_TIMEOUT'&&!overall.aborted){h.cooldownUntil=clock()+30000;mayFailover=true;}
          if(code==='PROVIDER_UNAVAILABLE')globalCooldownUntil=clock()+30000;
          if(code==='PROVIDER_CANCELLED')mayFailover=false;
          await persist();if(!mayFailover)throw failure(code,used);
        }
      }
      throw failure(lastError??'PROVIDER_QUOTA_WAIT',used);
    }finally{pending=false;}
  }};
}
