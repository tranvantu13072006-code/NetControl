import {performance} from 'node:perf_hooks';
import {AccessError} from '../auth.js';
import {toolCatalog,toolSpecs,socialTools,validateArguments,authorizeTool} from './tools.js';
import {explicitAdjacency} from './spatial.js';
import {localPlan,zoneConditions} from './planner.js';
import {filterCloudQuestion} from './privacy.js';

const spatialTools=new Set(['find_machines','get_largest_adjacent_group','plan_budget','quote_group']);
const families={find_machines:'machines',get_largest_adjacent_group:'machines',plan_budget:'budget',quote_group:'quote',get_finance:'finance',count_machines:'count',get_room_location:'location'};
const labels={count:'số máy',adjacent:'có cần máy kề nhau không',people:'số người',hours:'số giờ chơi',budget_vnd:'tổng ngân sách',food:'có cần mỗi người một món ăn không',drink:'có cần mỗi người một đồ uống không',machine_ids:'nhóm máy cần dự toán',items:'món và tổng số lượng'};
const outboundArguments=Object.fromEntries(toolCatalog.flatMap(t=>Object.entries(t.parameters.properties)).filter(([key])=>!['machine_ids','items','package_id'].includes(key)));
const correlatedTools=[...toolCatalog.map(t=>({name:t.name,properties:Object.fromEntries(Object.entries(t.parameters.properties).filter(([key])=>Object.hasOwn(outboundArguments,key)))})),...Array.from(socialTools,name=>({name,properties:{}}))];
export const nativeReadTools=correlatedTools.map(t=>({type:'function',function:{name:t.name,description:toolSpecs.get(t.name)?.description??t.name,parameters:{type:'object',properties:{...t.properties,_followup:{type:'boolean'},_scope:{type:'string',enum:['own','system','other']}},required:[],additionalProperties:false}}}));
export const planTool={type:'function',function:{name:'support_plan',description:'Interpret intent only. Backend validates each tool schema, authorizes and composes all facts.',parameters:{type:'object',additionalProperties:false,required:['update','goals'],properties:{update:{type:'string',enum:['new','followup']},goals:{type:'array',minItems:1,maxItems:4,items:{type:'object',required:['tool','arguments'],additionalProperties:false,properties:{tool:{type:'string',enum:[...toolSpecs.keys(),...socialTools]},requestedScope:{type:'string',enum:['own','system','other']},arguments:{type:'object'}},oneOf:correlatedTools.map(t=>({properties:{tool:{enum:[t.name]},arguments:{type:'object',properties:t.properties,additionalProperties:false}}}))}}}}}};

function parse(message){
  const calls=message?.tool_calls;
  if(!Array.isArray(calls)||calls.length!==1||calls[0].type!=='function'||calls[0].function?.name!=='support_plan')throw Error('SOURCE_REQUIRED');
  const raw=calls[0].function.arguments;if(typeof raw!=='string'||raw.length>6000)throw Error('INVALID_PLAN');
  const plan=JSON.parse(raw);
  if(!plan||Object.keys(plan).some(k=>!['update','goals'].includes(k))||!['new','followup'].includes(plan.update)||!Array.isArray(plan.goals)||!plan.goals.length||plan.goals.length>4)throw Error('INVALID_PLAN');
  for(const g of plan.goals){
    if(!g||Object.keys(g).some(k=>!['tool','arguments','requestedScope'].includes(k))||!toolSpecs.has(g.tool)&&!socialTools.has(g.tool)||g.requestedScope!==undefined&&!['own','system','other'].includes(g.requestedScope))throw Error('INVALID_PLAN');
    if(g.arguments&&['machine_ids','items','package_id'].some(key=>Object.hasOwn(g.arguments,key)))throw Error('MODEL_IDENTIFIERS_NOT_ALLOWED');
    validateArguments(g.arguments,toolSpecs.get(g.tool)?.parameters??{type:'object',properties:{},required:[],additionalProperties:false},{partial:true});
  }
  return plan;
}
function planDiagnostics(message){
  const calls=message?.tool_calls;if(!Array.isArray(calls))return {calls:0};
  const out={calls:calls.length};
  try{const p=JSON.parse(calls[0]?.function?.arguments??'');out.goals=(p.goals??[]).slice(0,4).map(g=>{
    const spec=toolSpecs.get(g.tool)?.parameters;if(!spec)return {tool:socialTools.has(g.tool)?g.tool:'UNKNOWN'};
    const args=g.arguments??{},allowed=new Set(Object.keys(spec.properties));return {tool:g.tool,
      unexpectedArguments:Object.keys(args).filter(k=>!allowed.has(k)).map(k=>Object.hasOwn(outboundArguments,k)?k:'UNKNOWN'),
      invalidArguments:Object.entries(args).filter(([k,v])=>{if(!allowed.has(k))return false;try{validateArguments(v,spec.properties[k]);return false;}catch{return true;}}).map(([k,v])=>({field:k,type:v===null?'null':Array.isArray(v)?'array':typeof v}))};
  });}catch{out.invalidJson=true;}return out;
}
export async function runAssistant(conversation,text,{adapter,assertActive,provider,clock=Date.now,signal,onProgress=()=>{}}={}){
  const started=performance.now(),principal=conversation.principal;
  await assertActive();
  onProgress('understanding');
  let plan,providerError=null,requests=0,providerMetrics={},usedProvider=false;
  // A known forbidden resource never needs a provider call, and no database
  // result/history is given to the model. Current questions are filtered first.
  const local=localPlan(text,conversation.task,clock());
  onProgress('checking_permissions');
  for(const g of local.goals)if(!socialTools.has(g.tool))authorizeTool(principal,g);
  const filtered=filterCloudQuestion(text,conversation.task);
  // Public spatial queries resolve against the shared virtual room directly.
  // A cloud outage or exhausted quota must never break facility lookup.
  if(provider&&!filtered.blocked&&!local.goals.some(g=>g.tool==='get_room_location')){
    requests++;
    try{
      const date=new Date(clock()+7*3600000).toISOString().slice(0,10);
      const definitions=toolCatalog.map(t=>`${t.name}${t.role==='admin'?' (ADMIN)':''}(${Object.keys(t.parameters.properties).filter(k=>Object.hasOwn(outboundArguments,k)).join(',')}): ${t.description}`).join('\n');
      const output=await provider.complete([{role:'system',content:`Interpret Vietnamese NetControl requests using exactly one support_plan function, no prose or invented facts. Today=${date}, Asia/Ho_Chi_Minh.\n${definitions}\nSocial tools: greeting, identity (actual configured model), clarify, unsupported (writes/discounts).\nUse only arguments allowed for that tool. Never put null, defaults or another tool's fields in arguments. New topics MUST use update=new and omit old filters/counts. Followups may change only stated slots. Counts use count_machines, not group search. Largest adjacency uses get_largest_adjacent_group. Menu uses get_menu. Own time uses get_my_session. Other users' sessions/orders use requestedScope=other; revenue always get_finance even for Customer, backend denies it. Never substitute own orders. Transfer/fees/refunds/compensation instructions use get_policy, not find_machines. No write tools exist.\nA group request with a total budget/duration/food/drink estimate MUST use plan_budget alone: that backend tool internally reads prices, packages, menu and machine availability. Do NOT decompose a budget into count_machines/find_machines/get_menu/get_packages preparation calls. plan_budget arguments: people,hours,budget_vnd,food,drink, optional adjacency/zone/exclusions. food/drink mean one per person when requested. Extract explicitly named menu products as requested_items[{name,quantity}], without invented IDs or prices. Preserve all constraints and cumulative exclusions. Do not infer adjacency if unstated for group-only search: omit and clarify. No raw database/history is supplied. Previous validated user intent slots: ${JSON.stringify(filtered.context)}`},
        {role:'system',content:'Only support_plan is a callable function. Names such as get_my_session and get_menu are values of goals[].tool INSIDE support_plan, never separate function calls. Intent boundary: an information question without a supported data tool (for example weather or outside NetControl) goes to search_knowledge with the filtered question; the backend may report no source. unsupported is ONLY an attempt to execute unavailable business actions, such as creating a discount or confirming a payment. Do not answer a mere information question with a prohibition about transactions.'},
        {role:'user',content:filtered.text}],{tools:[planTool],toolChoice:{type:'function',function:{name:'support_plan'}},nativeTools:nativeReadTools,intentContext:{today:date,prior:filtered.context},maxTokens:512,signal});
      providerMetrics=output.metrics??{};if(Number.isSafeInteger(providerMetrics.networkRequests))requests=providerMetrics.networkRequests;
      try{plan=parse(output.message);}catch(error){providerMetrics.planDiagnostics=planDiagnostics(output.message);throw error;}
      if(providerMetrics.planFormat==='NATIVE_TOOLS'&&local.update==='followup')plan.update='followup';usedProvider=true;
    }catch(error){if(Number.isSafeInteger(error.networkRequests))requests=error.networkRequests;providerError=/^[A-Z0-9_]+$/.test(error.message)?error.message:'PROVIDER_INVALID_PLAN';plan=local;}
  }else {plan=local;if(provider&&filtered.blocked)providerError=filtered.code;}
  for(const g of plan.goals){if(!socialTools.has(g.tool))authorizeTool(principal,g);validateArguments(g.arguments,toolSpecs.get(g.tool)?.parameters??{type:'object',properties:{},required:[],additionalProperties:false},{partial:true});}
  let intentCorrection=null;
  const comparison=local.goals.some(g=>g.tool==='get_active_sessions')&&local.goals.some(g=>g.tool==='count_machines');
  if(usedProvider&&comparison&&(!['get_active_sessions','count_machines'].every(tool=>plan.goals.some(g=>g.tool===tool))||plan.goals.find(g=>g.tool==='count_machines')?.arguments.status!=='busy')){
    for(const g of local.goals){authorizeTool(principal,g);validateArguments(g.arguments,toolSpecs.get(g.tool).parameters);}
    intentCorrection={reason:'VALIDATED_COMPARISON',proposedTools:plan.goals.map(g=>g.tool),acceptedTools:local.goals.map(g=>g.tool)};plan=local;
  }
  const explicit=local.goals.length===1?local.goals[0]:null;
  if(usedProvider&&explicit&&['get_my_session','get_active_sessions','count_machines','plan_budget','get_policy','get_finance','identity'].includes(explicit.tool)&&!plan.goals.some(g=>g.tool===explicit.tool)){
    try{
      validateArguments(explicit.arguments,toolSpecs.get(explicit.tool)?.parameters??{type:'object',properties:{},required:[],additionalProperties:false});
      intentCorrection={reason:'VALIDATED_EXPLICIT_INTENT',proposedTools:plan.goals.map(g=>g.tool),acceptedTool:explicit.tool};plan=local;
    }catch{/* Missing facts still require clarification; never infer them. */}
  }
  const spatial=explicitAdjacency(text),old=conversation.task?.goals??(conversation.task?[conversation.task]:[]);
  const explicitZones=zoneConditions(text);
  for(const g of plan.goals)if(spatialTools.has(g.tool)){
    // Hard constraints come from the current user, never weakened by the model.
    Object.assign(g.arguments,explicitZones);
    const count=local.goals.find(p=>p.tool==='find_machines')?.arguments.count;if(g.tool==='find_machines'&&count!==undefined)g.arguments.count=count;
    if(g.tool==='plan_budget'){
      const explicit=local.goals.find(p=>p.tool==='plan_budget')?.arguments??{};
      for(const key of ['people','hours','budget_vnd','food','drink'])if(explicit[key]!==undefined)g.arguments[key]=explicit[key];
    }
  }
  for(const g of plan.goals)if(g.tool==='get_finance'){
    const localFinance=local.goals.find(p=>p.tool==='get_finance');
    // Preserve explicit day ranges instead of letting a model silently use today.
    if(localFinance&&/(?:\b\d+\s*ng[aà]y|\b(?:hôm qua|hom qua|hôm nay|hom nay)\b|\b\d{1,2}[\/-]\d{1,2}\b)/i.test(text)){
      const requested={...localFinance.arguments};
      delete g.arguments.last_n_days;delete g.arguments.start_date;delete g.arguments.end_date;
      for(const key of ['last_n_days','start_date','end_date'])if(requested[key]!==undefined)g.arguments[key]=requested[key];
    }
    const explicit=local.goals.find(p=>p.tool==='get_finance')?.arguments.by_zone===true;
    const priorZonal=plan.update==='followup'&&old.some(p=>p.tool==='get_finance'&&p.arguments.by_zone===true);
    if(!explicit&&!priorZonal)delete g.arguments.by_zone;
  }
  const policy=local.goals.filter(g=>g.tool==='get_policy');
  if(policy.length===1&&plan.goals.filter(g=>g.tool==='get_policy').length===1)plan.goals.find(g=>g.tool==='get_policy').arguments.topic=policy[0].arguments.topic;
  let selection=plan.update==='followup'&&plan.goals.some(g=>spatialTools.has(g.tool))?conversation.selection:null;
  if(selection&&spatial.adjacent!==undefined)selection={...selection,constraints:{...selection.constraints,adjacent:spatial.adjacent}};
  let ambiguous=false;
  const prepared=plan.goals.map((g,index)=>{
    const spec=toolSpecs.get(g.tool)?.parameters;
    if(!spec)return g;
    const same=old.filter(p=>p.tool===g.tool),candidates=same.length?same:old.filter(p=>families[p.tool]&&families[p.tool]===families[g.tool]);
    const previous=candidates[0];if(plan.update==='followup'&&candidates.length>1)ambiguous=true;
    const inherit=plan.update==='followup'&&previous&&candidates.length===1;
    const inherited=inherit?Object.fromEntries(Object.entries(previous.arguments).filter(([k])=>Object.hasOwn(spec.properties,k))):{};
    const earlier=plan.goals.slice(0,index).some(p=>['find_machines','get_largest_adjacent_group','plan_budget'].includes(p.tool));
    if(earlier&&['quote_group','plan_budget'].includes(g.tool))for(const k of ['machine_ids','zone','excluded_zones','adjacent'])delete inherited[k];
    const args={...inherited,...g.arguments};
    if(selection&&spatialTools.has(g.tool)&&!earlier)for(const k of ['zone','excluded_zones'])if(Object.hasOwn(spec.properties,k)&&args[k]===undefined&&selection.constraints[k]!==undefined)args[k]=selection.constraints[k];
    if(inherit&&previous.arguments.excluded_zones&&g.arguments.excluded_zones)args.excluded_zones=[...new Set([...previous.arguments.excluded_zones,...g.arguments.excluded_zones])];
    if(selection?.constraints.excluded_zones&&args.excluded_zones)args.excluded_zones=[...new Set([...selection.constraints.excluded_zones,...args.excluded_zones])];
    if(spatialTools.has(g.tool)&&g.tool!=='get_largest_adjacent_group'){
      if(spatial.adjacent!==undefined)args.adjacent=spatial.adjacent;
      else if(inherit&&previous.arguments.adjacent===true||selection?.constraints.adjacent===true||inherit&&previous.tool==='get_largest_adjacent_group')args.adjacent=true;
    }
    if(g.tool==='get_finance'){
      if(g.arguments.last_n_days!==undefined){delete args.start_date;delete args.end_date;}
      else if(g.arguments.start_date!==undefined||g.arguments.end_date!==undefined)delete args.last_n_days;
    }
    return {...g,arguments:args,...(inherit&&!g.requestedScope&&previous.requestedScope?{requestedScope:previous.requestedScope}:{})};
  });
  const missing=ambiguous?['mục trước bạn muốn tiếp tục vì có nhiều mục cùng loại']:[];
  if(prepared.some(g=>spatialTools.has(g.tool))&&(spatial.issue||spatial.adjacent===false&&prepared.some(g=>g.tool==='get_largest_adjacent_group')))missing.push('bạn cần máy kề nhau, không bắt buộc kề nhau hay bắt buộc ngồi tách nhau');
  for(const [i,g] of prepared.entries()){
    const spec=toolSpecs.get(g.tool)?.parameters;if(!spec)continue;
    for(const key of spec.required)if(g.arguments[key]===undefined){
      if(key==='machine_ids'&&g.tool==='quote_group'&&(selection||prepared.slice(0,i).some(g=>spatialTools.has(g.tool))))continue;
      missing.push(labels[key]??key);
    }
    if(g.tool==='get_finance'&&g.arguments.last_n_days===undefined&&(!g.arguments.start_date||!g.arguments.end_date))missing.push('khoảng ngày cần xem');
  }
  const metrics={durationMs:0,providerRequests:requests,provider:usedProvider?(providerMetrics.provider??provider.kind):'DETERMINISTIC_MAIN',model:usedProvider?providerMetrics.model??null:null,providerError,inputTokens:providerMetrics.inputTokens??0,outputTokens:providerMetrics.outputTokens??0,...(providerMetrics.planDiagnostics?{planDiagnostics:providerMetrics.planDiagnostics}:{}),privacy:{version:filtered.version??'filtered-intent-v1',blocked:filtered.blocked,redactions:filtered.redactions}};
  if(providerMetrics.attempts)metrics.attempts=providerMetrics.attempts;
  if(intentCorrection)metrics.intentCorrection=intentCorrection;
  const reply={text:'',cards:[],actions:[],knowledge:[],mode:missing.length?'CLARIFICATION':usedProvider?'GROUNDED_AI':'GROUNDED_LOCAL',metrics};
  let task=prepared.length===1?prepared[0]:{goals:prepared};const trace=[];
  if(missing.length)reply.text='Bạn cho mình biết thêm: '+[...new Set(missing)].join(', ')+' nhé. Chưa có thao tác nghiệp vụ nào được thực hiện.';
  else{
    const execute=async read=>{
      const results=[];
      for(const g of prepared){
        // Reuse the read transaction for in-tool auth checks. Acquiring another
        // pooled connection here can starve the pool under concurrent requests.
        await assertActive(read?.authReader);
        if(socialTools.has(g.tool)){
          results.push({text:g.tool==='greeting'?'Chào bạn! Mình là VTuu. Mình có thể giúp bạn tra cứu máy, phiên, menu và hướng dẫn. Admin sẽ xử lý các yêu cầu nghiệp vụ.':g.tool==='identity'?'Mình là VTuu — NetControl AI. Một số câu hỏi có thể được xử lý qua dịch vụ AI bên ngoài sau khi lọc; dữ liệu nghiệp vụ được kiểm tra tại hệ thống.':g.tool==='unsupported'?'Mình chỉ đọc và hướng dẫn, không tự đặt đơn, chuyển máy, xác nhận tiền, tạo mã giảm giá, cộng giờ hoặc hoàn tiền. Hãy dùng màn nghiệp vụ hoặc liên hệ Admin.':'Bạn muốn tra cứu máy, thời gian phiên, menu, gói hay cần nhân viên hỗ trợ?',actions:g.tool==='unsupported'?[{section:'messages',label:'Trao đổi với Admin'}]:[]});continue;
        }
        let args={...g.arguments};
        if(selection&&(g.tool==='quote_group'||g.tool==='plan_budget'&&selection.origin!=='plan_budget')){
          if(selection.failed)throw new AccessError(409,'SELECTION_UNAVAILABLE','Nhóm máy trước chưa được xác minh. Hãy chọn lại hoặc hỏi Admin.');
          if(args.machine_ids&&JSON.stringify([...args.machine_ids].sort())!==JSON.stringify([...selection.ids].sort()))throw new AccessError(409,'QUOTE_CONSTRAINT_CONFLICT','Nhóm máy trong dự toán khác nhóm đã chọn. Hãy kiểm tra lại.');
          args={...selection.constraints,...args,machine_ids:selection.ids};
        }
        authorizeTool(principal,g);validateArguments(args,toolSpecs.get(g.tool).parameters);
        const output=await read.execute(principal,g.tool,args);g.arguments=args;trace.push({name:g.tool,args,code:output.code??null,source:output.source});results.push(output);
        if(spatialTools.has(g.tool)&&g.tool!=='quote_group')selection={origin:g.tool,failed:output.complete===false||output.data.found===false||output.data.matched===false||!output.data.machines?.length,ids:output.data.machines?.map(m=>m.machineId)??[],constraints:{...Object.fromEntries(['adjacent','zone','excluded_zones'].filter(k=>args[k]!==undefined).map(k=>[k,args[k]])),...(g.tool==='get_largest_adjacent_group'?{adjacent:true}:{})}};
      }
      return results;
    };
    const needsRead=prepared.some(g=>!socialTools.has(g.tool));
    if(needsRead)onProgress('retrieving');
    const results=needsRead?await adapter.snapshot(execute,{onProgress}):await execute(null);
    onProgress('preparing');
    reply.text=[...new Set(results.map(r=>r.text))].join('\n\n');reply.cards=results.flatMap(r=>r.cards??[]);
    reply.actions=[...new Map(results.flatMap(r=>r.actions??[]).map(a=>[a.section,a])).values()];reply.knowledge=results.flatMap(r=>r.knowledge??[]);
    reply.sources=results.map(r=>r.source).filter(Boolean);reply.limitations=results.filter(r=>r.complete===false).map(r=>r.code);
    if(reply.limitations.length)reply.mode='LIMITATION';
    if(prepared.every(g=>socialTools.has(g.tool)))task=null;
  }
  await assertActive();
  conversation.task=task;conversation.selection=selection;
  reply.metrics.durationMs=performance.now()-started;reply.tools=trace;
  return reply;
}
