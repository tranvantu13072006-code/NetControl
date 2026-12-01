import test from 'node:test';
import assert from 'node:assert/strict';
import {publicAssistantReply,assistantStatusForRole} from '../src/assistant/register.js';
import {assistantPrincipal} from '../src/assistant/principal.js';
import {runAssistant} from '../src/assistant/orchestrator.js';

const principal=role=>assistantPrincipal({role,userId:role==='admin'?'1':'2'});
const adapter={async snapshot(fn,{onProgress=()=>{}}={}){return fn({async execute(_user,name){if(name==='plan_budget')onProgress('calculating');return {text:'Dữ liệu xác minh',data:{},cards:[],source:{asOf:1,tool:name}};}});}};
const supportPlan=(tool,args={})=>({kind:'TEST',async complete(){return {message:{tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool,arguments:args}]})}}]},metrics:{provider:'GROQ',model:'private-model',attempts:[{model:'private-model'}]}};}});

test('normal assistant response and status never expose provider identity or diagnostic trace',()=>{
  const result=publicAssistantReply({text:'An toàn',cards:[],tools:[{name:'private-tool'}],metrics:{provider:'GROQ',model:'private-model',providerError:'private-error'}});
  assert.equal(result.serviceMode,'STANDARD');assert.doesNotMatch(JSON.stringify(result),/GROQ|private-model|private-error|private-tool/);
  const status=assistantStatusForRole({enabled:true,provider:{provider:'GROQ',model:'private-model'},providerReason:'private-error'},'admin');assert.doesNotMatch(JSON.stringify(status),/GROQ|private-model|private-error/);
});

test('progress records real read and calculation, while a greeting does not claim retrieval',async()=>{
  const events=[];await runAssistant({principal:principal('customer')},'Chào',{adapter,assertActive:async()=>{},onProgress:e=>events.push(e)});
  assert.deepEqual(events,['understanding','checking_permissions','preparing']);
  events.length=0;
  await runAssistant({principal:principal('customer')},'Tôi có 200k cho 2 người chơi 2 tiếng và ăn uống',{adapter,assertActive:async()=>{},onProgress:e=>events.push(e)});
  assert.deepEqual(events,['understanding','checking_permissions','retrieving','calculating','preparing']);
});

test('a cancelled provider request cannot commit stale conversation state',async()=>{
  const signal=new AbortController(),conversation={principal:principal('customer'),task:null,selection:null};let unblock;
  const provider={kind:'TEST',complete:()=>new Promise(resolve=>{unblock=()=>resolve({message:{tool_calls:[{function:{name:'support_plan',arguments:JSON.stringify({update:'new',goals:[{tool:'get_menu',arguments:{}}]})}}]}});})};
  const pending=runAssistant(conversation,'Menu',{adapter,provider,signal:signal.signal,assertActive:async()=>{if(signal.signal.aborted)throw Error('aborted');}});
  await new Promise(resolve=>setImmediate(resolve));signal.abort();unblock();await assert.rejects(pending,/aborted/);assert.equal(conversation.task,null);assert.equal(conversation.selection,null);
});

test('active sessions remain distinct from machine count after provider routing',async()=>{
  const reply=await runAssistant({principal:principal('admin')},'Hiện tại có những phiên nào đang chơi? Phân biệt với số máy đang bị chiếm.',{adapter,provider:supportPlan('count_machines',{status:'all'}),assertActive:async()=>{}});
  assert.deepEqual(reply.tools.map(t=>t.name),['get_active_sessions','count_machines']);assert.deepEqual(reply.metrics.intentCorrection.acceptedTools,['get_active_sessions','count_machines']);
});
