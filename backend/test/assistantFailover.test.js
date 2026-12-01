import test from 'node:test';
import assert from 'node:assert/strict';
import {createGroqPlanner,approvedGroqModels} from '../src/assistant/provider.js';
import {nativeMessages,normalizeNative} from '../src/assistant/groqNative.js';
import {assistantStatusForRole} from '../src/assistant/register.js';
const key='gsk_SYNTHETIC_UNIT_TEST_CREDENTIAL',models=approvedGroqModels;
const quota=(model,scope='model')=>({ok:false,status:429,headers:{get:k=>k==='retry-after'?'7200':null},json:async()=>({error:{code:'rate_limit_exceeded',message:scope==='model'?`Rate limit reached for model \`${model}\` on tokens per day (TPD): Limit 200000, Used 199999, Requested 3000.`:'Organization-wide shared limit exceeded.'}})});
const ok=model=>({ok:true,json:async()=>({model,choices:[{message:{tool_calls:[]},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:2}})});
const request=provider=>provider.complete([{role:'user',content:'Synthetic QA only'}],{});

test('a model-specific quota switches once to an approved backup and the next request skips its full cooldown',async()=>{
  const calls=[];let saved,now=1000;
  const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),clock:()=>now,persistAvailability:async s=>{saved=s;},fetchImpl:async(_u,o)=>{const id=JSON.parse(o.body).model;calls.push(id);return id===models[0]?quota(id):ok(id);}});
  const r=await request(p);assert.equal(r.metrics.model,models[1]);assert.equal(r.metrics.networkRequests,2);assert.equal(p.status().models[0].cooldownUntil,7201000);
  await request(p);assert.deepEqual(calls,[models[0],models[1],models[1]]);assert.equal(saved.models[0].cooldownUntil,7201000);
  const restored=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),clock:()=>now,availabilityState:saved,fetchImpl:async(_u,o)=>ok(JSON.parse(o.body).model)});
  assert.equal((await request(restored)).metrics.model,models[1]);
});

test('provider-wide quota and invalid key never rotate through models',async()=>{
  for(const response of [quota(models[0],'provider'),{ok:false,status:401,json:async()=>({error:{code:'invalid_api_key'}})}]){
    let calls=0;const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async()=>{calls++;return response;}});
    await assert.rejects(request(p));await assert.rejects(request(p),{networkRequests:0});assert.equal(calls,1);
  }
});

test('vendor model naming is recognized without depending on one sentence template; explicit shared scope still stops',async()=>{
  for(const shared of [false,true]){
    let calls=0;const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async(_u,o)=>{
      calls++;const id=JSON.parse(o.body).model;if(calls>1)return ok(id);
      return {ok:false,status:429,json:async()=>({error:{code:'rate_limit_exceeded',message:`${shared?'Shared quota: ':''}TPD limit reached for \`${id}\`. Limit 200000 Used 199999 Requested 3000`}})};
    }});
    if(shared){await assert.rejects(request(p));assert.equal(calls,1);}else{assert.equal((await request(p)).metrics.model,models[1]);assert.equal(calls,2);}
  }
});

test('an informational billing-upgrade link in a model quota message does not masquerade as a billing failure',async()=>{
  let calls=0;const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async(_u,o)=>{calls++;const id=JSON.parse(o.body).model;
    if(calls>1)return ok(id);return {ok:false,status:429,json:async()=>({error:{code:'rate_limit_exceeded',message:`Rate limit reached for model \`${id}\` on TPD. Upgrade at https://console.groq.com/settings/billing`}})};
  }});assert.equal((await request(p)).metrics.model,models[1]);assert.equal(calls,2);
});

test('at most two model attempts per turn and one shared request budget cover the whole pool',async()=>{
  let calls=0;const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),maxRequests:3,fetchImpl:async(_u,o)=>{calls++;return quota(JSON.parse(o.body).model);}});
  await assert.rejects(request(p),{networkRequests:2});assert.equal(calls,2);
  await assert.rejects(request(p),{networkRequests:1});assert.equal(calls,3);
  await assert.rejects(request(p),{networkRequests:0});assert.equal(calls,3);
});

test('a disabled model cannot keep generating 403s; its authorized backup remains usable',async()=>{
  const calls=[];const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async(_u,o)=>{const id=JSON.parse(o.body).model;calls.push(id);return id===models[0]?{ok:false,status:403,json:async()=>({error:{code:'model_permission_blocked_project'}})}:ok(id);}});
  assert.equal((await request(p)).metrics.model,models[1]);await request(p);assert.deepEqual(calls,[models[0],models[1],models[1]]);
});

test('all models cooling down fall back immediately without another network request',async()=>{
  let calls=0;const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),clock:()=>1000,availabilityState:{version:1,models:models.map(model=>({model,cooldownUntil:2000}))},fetchImpl:async()=>{calls++;return ok(models[0]);}});
  await assert.rejects(request(p),{message:'PROVIDER_QUOTA_WAIT',networkRequests:0});assert.equal(calls,0);
});

test('transient server failure can use one backup but cancellation and network failure stop',async()=>{
  let calls=0;const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async(_u,o)=>{calls++;return calls===1?{ok:false,status:503,json:async()=>({})}:ok(JSON.parse(o.body).model);}});
  assert.equal((await request(p)).metrics.networkRequests,2);
  const stopped=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async()=>{throw Error('untrusted network detail');}});
  await assert.rejects(request(stopped),{message:'PROVIDER_UNAVAILABLE',networkRequests:1});
});

test('a model tool-call failure gets a short circuit and one validated backup attempt',async()=>{
  let calls=0;const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async(_u,o)=>{calls++;return calls===1?{ok:false,status:400,json:async()=>({error:{code:'tool_use_failed'}})}:ok(JSON.parse(o.body).model);}});
  const r=await request(p);assert.equal(r.metrics.model,models[1]);assert.equal(r.metrics.networkRequests,2);assert.equal(p.status().models[0].lastError,'GROQ_TOOL_USE_FAILED');
});

test('native tool normalization preserves scope and followups but never accepts a function outside the read catalog',()=>{
  const definitions=[{function:{name:'get_my_session'}}];
  const r=normalizeNative({tool_calls:[{type:'function',function:{name:'get_my_session',arguments:'{"_scope":"own","_followup":true}'}}]},definitions);
  assert.deepEqual(JSON.parse(r.tool_calls[0].function.arguments),{update:'followup',goals:[{tool:'get_my_session',arguments:{},requestedScope:'own'}]});
  assert.throws(()=>normalizeNative({tool_calls:[{type:'function',function:{name:'execute_sql',arguments:'{}'}}]},definitions),/PROVIDER_INVALID_OUTPUT/);
  assert.throws(()=>normalizeNative({tool_calls:[]},definitions),/PROVIDER_INVALID_OUTPUT/);
  const m=nativeMessages([{role:'assistant',content:'PRIVATE_HISTORY_CANARY'},{role:'user',content:'FILTERED_QUESTION'}],{today:'2026-11-29',prior:[]});assert.doesNotMatch(JSON.stringify(m),/PRIVATE_HISTORY_CANARY/);
});

test('low known TPM reserve rests that model proactively instead of spending a request on 429',async()=>{
  const calls=[];const p=createGroqPlanner({apiKey:key,fallbackModels:models.slice(1),fetchImpl:async(_u,o)=>{const id=JSON.parse(o.body).model;calls.push(id);return {...ok(id),headers:{get:k=>k==='x-ratelimit-remaining-tokens'?'1':k==='x-ratelimit-reset-tokens'?'60s':null}};}});
  await request(p);await request(p);assert.deepEqual(calls,[models[0],models[1]]);
});

test('normal Customer and Admin status omit model identity, organization quota and pool diagnostics',()=>{
  const s={enabled:true,requests:5,errors:1,providerRequests:8,completed:4,provider:{provider:'GROQ',model:models[1],scope:'MAIN_FILTERED_INTENTS',quota:{remainingTokens:'1'},models:[{limitDetails:{used:199999}}]}};
  for(const role of ['customer','admin']){const result=assistantStatusForRole(s,role);assert.equal(result.serviceMode,'STANDARD');assert.doesNotMatch(JSON.stringify(result),/GROQ|gpt-oss|remainingTokens|199999/);assert.equal(result.requests,undefined);}
});
