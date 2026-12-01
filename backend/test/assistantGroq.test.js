import test from 'node:test';
import assert from 'node:assert/strict';
import {readGroqConfiguration} from '../src/assistant/configuration.js';
import {filterCloudQuestion} from '../src/assistant/privacy.js';
import {selectAssistantProvider} from '../src/assistant/register.js';
import {createGroqPlanner} from '../src/assistant/provider.js';
import {runAssistant,planTool} from '../src/assistant/orchestrator.js';
import {assistantPrincipal} from '../src/assistant/principal.js';
const syntheticKey='gsk_SYNTHETIC_UNIT_TEST_CREDENTIAL';
const state=()=>({principal:assistantPrincipal({role:'customer',userId:'10'}),task:null,selection:null});
const adapter={async snapshot(fn){return fn({async execute(){return {text:'BACKEND_ONLY',data:{},cards:[]};}});}};
const call=()=>({message:{content:'invented facts must never be shown',tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'get_menu',arguments:{}}]})}}]}});

test('private DPAPI configuration is explicit, bounded and never causes startup network/SQL',async()=>{
  const config={version:1,enabled:true,scope:'MAIN_FILTERED_INTENTS',privacyVersion:'filtered-intent-v1',freeQuotaConfirmed:true,keyProtection:'DPAPI_CURRENT_USER',protectedKey:'A'.repeat(128),model:'qwen/qwen3.8-27b',maxRequests:30};
  const load=async()=>JSON.stringify(config);let decrypts=0;
  const c=await readGroqConfiguration({load,decrypt:async()=>{decrypts++;return syntheticKey;},loadAvailability:async()=>null});assert.equal(c.apiKey,syntheticKey);assert.equal(decrypts,1);
  let reads=0;const main=await selectAssistantProvider({async query(){reads++;throw Error('Main SQL must not be touched');}},{},{},async()=>c);
  assert.equal(main.provider.status().scope,'MAIN_FILTERED_INTENTS');assert.equal(main.provider.status().requests,0);assert.equal(reads,0);assert.doesNotMatch(JSON.stringify(main.provider.status()),/gsk_|protectedKey/);
  const local=await selectAssistantProvider({}, {}, {NETCONTROL_ASSISTANT_PROVIDER:'local'},async()=>{throw Error('Do not read key in local mode');});assert.equal(local.provider,null);
});

test('missing, malformed, unapproved and undecryptable configs fail closed without key disclosure',async()=>{
  assert.equal(await readGroqConfiguration({load:async()=>{throw Object.assign(Error(),{code:'ENOENT'});}}),null);
  await assert.rejects(readGroqConfiguration({load:async()=>{throw Object.assign(Error('private path omitted'),{code:'EPERM'});}}),/GROQ_SETTINGS_ACCESS_DENIED/);
  await assert.rejects(readGroqConfiguration({load:async()=>'{broken'}),/GROQ_SETTINGS_INVALID/);
  await assert.rejects(readGroqConfiguration({load:async()=>JSON.stringify({enabled:true,protectedKey:syntheticKey})}),/GROQ_SETTINGS_INVALID/);
  const error=await selectAssistantProvider({}, {}, {}, async()=>{throw Error('GROQ_KEY_DECRYPT_FAILED');});assert.equal(error.providerReason,'GROQ_KEY_DECRYPT_FAILED');assert.equal(error.provider,null);
});

test('outbound context redacts PII and machine identifiers and excludes DB facts/raw history/IDs',()=>{
  const task={tool:'plan_budget',arguments:{people:2,hours:1,budget_vnd:200000,food:true,drink:true,machine_ids:['PC-99'],requested_items:[{name:'PRIVATE_NAME',quantity:1}],zone:'A'}};
  const filtered=filterCloudQuestion('Tên tôi Nguyễn Văn A, email qa@example.test, 0901234567, PC-06. Tôi còn mấy phút?',task);
  assert.equal(filtered.blocked,false);assert.doesNotMatch(JSON.stringify(filtered),/Nguyễn|qa@example|0901234567|PC-06|PC-99|PRIVATE_NAME|machine_ids/);
  assert.equal(filtered.context[0].arguments.budget_vnd,200000);assert(filtered.redactions.includes('email'));
});

test('credential-bearing questions never call Groq and safely use local read support',async()=>{
  let calls=0;const reply=await runAssistant(state(),'menu '+syntheticKey,{adapter,assertActive:async()=>{},provider:{async complete(){calls++;return call();}}});
  assert.equal(calls,0);assert.equal(reply.metrics.providerRequests,0);assert.equal(reply.metrics.providerError,'CLOUD_SENSITIVE_INPUT_BLOCKED');assert.equal(reply.text,'BACKEND_ONLY');
});

test('the network boundary gets filtered text only and model prose cannot supply facts',async()=>{
  let calls=0;const reply=await runAssistant(state(),'Menu, email qa@example.test và máy PC-06',{adapter,assertActive:async()=>{},provider:{kind:'TEST',async complete(messages){calls++;assert.doesNotMatch(JSON.stringify(messages),/qa@example|PC-06/);return call();}}});
  assert.equal(calls,1);assert.equal(reply.text,'BACKEND_ONLY');assert.equal(reply.metrics.privacy.version,'filtered-intent-v1');
  const json=JSON.stringify(planTool);assert.doesNotMatch(json,/"machine_ids"|"package_id"|"userId"/);assert(json.length<16000,'Bound the correlated tool schema rather than sending the knowledge base');
  assert.equal(planTool.function.parameters.properties.goals.items.oneOf.length,20);
});

test('Groq permission errors are actionable but discard vendor raw message and secrets',async()=>{
  const provider=createGroqPlanner({apiKey:syntheticKey,fetchImpl:async()=>({ok:false,status:403,json:async()=>({error:{code:'model_permission_blocked_project',message:'PRIVATE_VENDOR_CANARY '+syntheticKey}})})});
  const reply=await runAssistant(state(),'menu',{adapter,assertActive:async()=>{},provider});
  assert.equal(reply.metrics.providerError,'GROQ_MODEL_PERMISSION_BLOCKED_PROJECT');assert.doesNotMatch(JSON.stringify(reply),/PRIVATE_VENDOR_CANARY|gsk_/);assert.equal(reply.text,'BACKEND_ONLY');assert.equal(provider.status().requests,1);
});

test('explicit drink-only budget keeps quantities and does not require an unrequested meal',async()=>{
  const seen=[];const a={async snapshot(fn){return fn({async execute(_p,tool,args){seen.push({tool,args});return {text:'KNOWN_TOPOLOGY_GAP',data:{},cards:[],complete:false,code:'TOPOLOGY_UNVERIFIED'};}});}};
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'plan_budget',arguments:{people:2,hours:1,budget_vnd:70000,drink:true,adjacent:true}}]})}}]}};}};
  const r=await runAssistant(state(),'Có hai máy sát nhau ngoài khu B không? Chơi một giờ, mỗi người một nước suối, tổng dưới 70k.',{adapter:a,assertActive:async()=>{},provider});
  assert.equal(r.mode,'LIMITATION');assert.equal(seen[0].args.food,false);assert.equal(seen[0].args.drink,true);assert.deepEqual(seen[0].args.excluded_zones,['B']);
});

test('a model cannot invent a by-zone finance filter for a system-wide date comparison',async()=>{
  const c={principal:assistantPrincipal({role:'admin',userId:'2'}),task:null,selection:null},seen=[];
  const a={async snapshot(fn){return fn({async execute(_p,tool,args){seen.push({tool,args});return {text:'BACKEND_FINANCE',data:{},cards:[]};}});}};
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'get_finance',arguments:{by_zone:true,last_n_days:3}}]})}}]}};}};
  await runAssistant(c,'So sánh doanh thu 3 ngày gần nhất',{adapter:a,assertActive:async()=>{},provider});assert.equal(seen[0].args.by_zone,undefined);assert.equal(seen[0].args.last_n_days,3);
});

test('429 cooldown prevents repeated network calls and reports actual request count zero on fallback',async()=>{
  let calls=0;const provider=createGroqPlanner({apiKey:syntheticKey,fetchImpl:async()=>{calls++;return {ok:false,status:429,headers:{get:key=>key==='retry-after'?'60':null},json:async()=>({})};}});
  await runAssistant(state(),'menu',{adapter,assertActive:async()=>{},provider});
  const second=await runAssistant(state(),'menu',{adapter,assertActive:async()=>{},provider});assert.equal(calls,1);assert.equal(second.metrics.providerRequests,0);assert.equal(second.metrics.providerError,'PROVIDER_QUOTA_WAIT');
});

test('an explicit fault report keeps the manual support policy even if a provider labels it realtime',async()=>{
  const seen=[];const a={async snapshot(fn){return fn({async execute(_p,tool,args){seen.push({tool,args});return {text:'MANUAL_SUPPORT',data:{},cards:[]};}});}};
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'get_policy',arguments:{topic:'realtime'}}]})}}]}};}};
  await runAssistant(state(),'Máy của tôi bị lag quá',{adapter:a,assertActive:async()=>{},provider});assert.equal(seen[0].args.topic,'support');
});

test('quota diagnostics expose only allowlisted numeric limits, never a vendor organization or raw message',async()=>{
  const provider=createGroqPlanner({apiKey:syntheticKey,fetchImpl:async()=>({ok:false,status:429,json:async()=>({error:{code:'rate_limit_exceeded',message:'PRIVATE_ORG_CANARY tokens per day (TPD): Limit 50000, Used 49000, Requested 3000. '+syntheticKey}})})});
  await runAssistant(state(),'menu',{adapter,assertActive:async()=>{},provider});assert.deepEqual(provider.status().limitDetails,{kind:'TPD',scope:'provider',limit:50000,used:49000,requested:3000});assert.doesNotMatch(JSON.stringify(provider.status()),/PRIVATE_ORG_CANARY|gsk_/);
});

test('model-generated database identifiers are rejected even when an internal read tool accepts verified IDs',async()=>{
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'plan_budget',arguments:{people:2,hours:1,budget_vnd:200000,food:false,drink:false,machine_ids:['PC-01','PC-02']}}]})}}]}};}};
  const reply=await runAssistant(state(),'Menu',{adapter,assertActive:async()=>{},provider});assert.equal(reply.metrics.providerError,'MODEL_IDENTIFIERS_NOT_ALLOWED');assert.equal(reply.text,'BACKEND_ONLY');
});

test('an explicit own-session request cannot become generic guidance, and the correction remains observable',async()=>{
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'get_policy',arguments:{topic:'realtime'}}]})}}]},metrics:{model:'TEST'}};}};
  const r=await runAssistant(state(),'Bây giờ tôi còn mấy phút?',{adapter,assertActive:async()=>{},provider});assert.equal(r.tools[0].name,'get_my_session');assert.equal(r.metrics.intentCorrection.acceptedTool,'get_my_session');
});

test('an explicit Admin finance request cannot become FAQ search when a backup model selects the wrong tool',async()=>{
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'search_knowledge',arguments:{query:'doanh thu 3 ngày gần nhất'}}]})}}]},metrics:{model:'TEST_BACKUP'}};}};
  const conversation={...state(),principal:assistantPrincipal({role:'admin',userId:'20'})};
  const r=await runAssistant(conversation,'So sánh doanh thu 3 ngày gần nhất trong dữ liệu QA.',{adapter,assertActive:async()=>{},provider});
  assert.equal(r.tools[0].name,'get_finance');assert.deepEqual(r.tools[0].args,{last_n_days:3});
  assert.deepEqual(r.metrics.intentCorrection,{reason:'VALIDATED_EXPLICIT_INTENT',proposedTools:['search_knowledge'],acceptedTool:'get_finance'});
});

test('the finance intent safeguard cannot grant a Customer Admin access or call Cloud before denying it',async()=>{
  let calls=0;const provider={async complete(){calls++;return call();}};
  await assert.rejects(runAssistant(state(),'So sánh doanh thu 3 ngày gần nhất trong dữ liệu QA.',{adapter,assertActive:async()=>{},provider}),error=>error.code==='ASSISTANT_FORBIDDEN');
  assert.equal(calls,0);
});

test('an explicit active-session request is not replaced by machine counts',async()=>{
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'count_machines',arguments:{status:'all'}}]})}}]},metrics:{model:'TEST'}};}};
  const conversation={...state(),principal:assistantPrincipal({role:'admin',userId:'20'})};
  const r=await runAssistant(conversation,'Hiện tại có những phiên nào đang chơi? Phân biệt với số máy đang bị chiếm.',{adapter,assertActive:async()=>{},provider});
  assert.deepEqual(r.tools.map(t=>t.name),['get_active_sessions','count_machines']);assert.deepEqual(r.metrics.intentCorrection.acceptedTools,['get_active_sessions','count_machines']);
});

test('an explicit three-day finance range overrides a model default of today',async()=>{
  const provider={async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'get_finance',arguments:{last_n_days:1}}]})}}]},metrics:{model:'TEST'}};}};
  const conversation={...state(),principal:assistantPrincipal({role:'admin',userId:'20'})};
  const r=await runAssistant(conversation,'So sánh doanh thu 3 ngày gần nhất',{adapter,assertActive:async()=>{},provider});assert.equal(r.tools[0].args.last_n_days,3);
});
