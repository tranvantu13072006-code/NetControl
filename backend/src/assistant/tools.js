import { AccessError } from '../auth.js';
const str={type:'string',minLength:1,maxLength:120};
const bool={type:'boolean'},integer=(min=1,max=30)=>({type:'integer',minimum:min,maximum:max});
const zone={type:'string',enum:['all','A','B','C']};
const exclusions={type:'array',maxItems:3,items:{type:'string',enum:['A','B','C']}};
const machineIds={type:'array',minItems:1,maxItems:30,items:{...str,maxLength:32,pattern:'^[\\w-]{1,32}$'}};
const id={type:'string',pattern:'^[1-9]\\d{0,19}$'};
const items={type:'array',maxItems:20,items:{type:'object',properties:{id,quantity:integer(1,99)},required:['id','quantity'],additionalProperties:false}};
const requestedItems={type:'array',maxItems:10,items:{type:'object',properties:{name:{...str,maxLength:80},quantity:integer(1,99)},required:['name','quantity'],additionalProperties:false}};
const hours={type:'number',minimum:.1,maximum:24};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const search={count:integer(),adjacent:bool,zone,excluded_zones:exclusions};
export const toolCatalog=[
  ['get_room_location','Public validated virtual-room facilities, machine/zone location and route from own verified session. No user-supplied origin or identity.',schema({destination:{...str,maxLength:80},mode:{type:'string',enum:['locate','route','nearest_zone']}},['destination','mode'])],
  ['count_machines','Count registered/idle/busy/held machines; never find one group.',schema({status:{type:'string',enum:['all','available','busy','incident']},zone},['status'])],
  ['find_machines','Find a group of available connected machines with explicit spatial constraints.',schema(search,['count','adjacent'])],
  ['get_largest_adjacent_group','Largest physically adjacent group; unavailable without verified seat map.',schema({zone,excluded_zones:exclusions})],
  ['get_my_session','Own authenticated customer session; never accept another user ID.',schema({})],
  ['get_active_sessions','ADMIN active sessions; differs from account-online status.',schema({zone}),'admin'],
  ['get_menu','Current enabled product listing. Enabled is not physical stock.',schema({})],
  ['get_packages','Current enabled packages and exact duration/price; not hourly tariff.',schema({})],
  ['get_orders','Own authenticated customer orders, never finance or another owner.',schema({})],
  ['rank_zones','Published machine configuration, with honest benchmark limitations.',schema({})],
  ['get_finance','ADMIN Main creation-date cohorts; no session collection ledger or profit.',schema({last_n_days:integer(1,30),start_date:{...str,pattern:'^\\d{4}-\\d{2}-\\d{2}$'},end_date:{...str,pattern:'^\\d{4}-\\d{2}-\\d{2}$'},by_zone:bool}),'admin'],
  ['get_incidents','ADMIN current open incidents, no customer narrative.',schema({}),'admin'],
  ['get_policy','Manual Admin handling; transfer/refund/compensation/realtime guidance.',schema({topic:{type:'string',enum:['transfer','support','realtime'],description:'transfer = changing machine/tier and surcharge; support = lag, equipment/network fault, compensation or refund; realtime = whether chatbot data are current. A lagging PC is support, not realtime.'}},['topic'])],
  ['search_knowledge','Authorized relevant source snippets only, not dynamic facts.',schema({query:{...str,maxLength:500}},['query'])],
  ['plan_budget','Exact enabled package/items estimate. Never infer hourly tariff or relax conditions.',schema({people:integer(),hours,budget_vnd:integer(0,10000000),food:bool,drink:bool,requested_items:requestedItems,items,package_id:id,adjacent:bool,zone,excluded_zones:exclusions,machine_ids:machineIds},['people','hours','budget_vnd','food','drink'])],
  ['quote_group','Quote the verified selected machines and exact items from Main catalog.',schema({machine_ids:machineIds,hours,items,package_id:id,adjacent:bool,zone,excluded_zones:exclusions},['machine_ids','hours','items'])],
].map(([name,description,parameters,role])=>({name,description,parameters,role:role??'authenticated'}));
export const toolSpecs=new Map(toolCatalog.map(t=>[t.name,t]));
export const socialTools=new Set(['greeting','clarify','unsupported','identity']);
export function validateArguments(value,spec,{partial=false}={}){
  const bad=()=>{throw new AccessError(400,'INVALID_ARGUMENTS','Tham số công cụ không hợp lệ.');};
  if(spec.type==='object'){
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!Object.hasOwn(spec.properties,k))||!partial&&spec.required.some(k=>value[k]===undefined))bad();
    for(const [key,item] of Object.entries(value))validateArguments(item,spec.properties[key]);
  }else if(spec.type==='array'){
    if(!Array.isArray(value)||value.length<(spec.minItems??0)||value.length>spec.maxItems)bad();
    for(const item of value)validateArguments(item,spec.items);
  }else if(spec.type==='string'){
    if(typeof value!=='string'||value.length<(spec.minLength??0)||value.length>(spec.maxLength??100)||spec.enum&&!spec.enum.includes(value)||spec.pattern&&!new RegExp(spec.pattern).test(value))bad();
  }else if(spec.type==='boolean'){if(typeof value!=='boolean')bad();}
  else if(!Number.isFinite(value)||spec.type==='integer'&&!Number.isSafeInteger(value)||value<spec.minimum||value>spec.maximum)bad();
}
export function authorizeTool(user,goal){
  const spec=toolSpecs.get(goal.tool);
  if(!spec||spec.role==='admin'&&user.role!=='admin'||user.role==='customer'&&['get_orders','get_my_session'].includes(goal.tool)&&['other','system'].includes(goal.requestedScope))
    throw new AccessError(403,'ASSISTANT_FORBIDDEN','Tài khoản này chưa có quyền xem dữ liệu được yêu cầu. Bot không đổi sang dữ liệu khác để thay thế.');
}
