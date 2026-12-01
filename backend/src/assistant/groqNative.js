// GPT-OSS uses Groq's native tool interface. Normalize it to the same internal
// plan; the existing orchestrator still validates schemas/roles before reads.
export function nativeMessages(messages,context={}){
  const question=[...messages].reverse().find(m=>m.role==='user')?.content??'';
  return [{role:'system',content:`Select the provided READ ONLY native tools for a Vietnamese NetControl question, never prose or invented facts. Today=${context.today}, Asia/Ho_Chi_Minh. Prior user intent slots=${JSON.stringify(context.prior??[])}. _followup=true only for continuing a compatible prior task; a new topic clears old filters. _scope=other/system for other users' private data or system finance; backend enforces roles. Counts=count_machines, own remaining time=get_my_session, menu=get_menu. Total group budget=plan_budget ALONE; it internally reads prices/packages/menu/machines. Keep people,hours,budget,food,drink,adjacency and zone exclusions. Mentioned drinks without food mean food=false. Named products go in requested_items with names/quantities, never IDs/prices. Lag/fault/refunds use get_policy topic=support; changing PC/tier uses topic=transfer; realtime only asks if data are current. Unknown/outside-domain information uses search_knowledge; unsupported only executes forbidden actions. Omit unknown arguments; never output null or another tool's arguments. No write functions exist.`},{role:'user',content:question}];
}
export function normalizeNative(message,definitions){
  const calls=message?.tool_calls,allowed=new Set(definitions.map(t=>t.function.name));
  if(!Array.isArray(calls)||!calls.length||calls.length>4)throw Error('PROVIDER_INVALID_OUTPUT');
  let followup=false;
  const goals=calls.map(c=>{
    if(c.type!=='function'||!allowed.has(c.function?.name)||typeof c.function.arguments!=='string'||c.function.arguments.length>6000)throw Error('PROVIDER_INVALID_OUTPUT');
    const args=JSON.parse(c.function.arguments);if(!args||Array.isArray(args)||typeof args!=='object'||args._followup!==undefined&&typeof args._followup!=='boolean'||args._scope!==undefined&&!['own','system','other'].includes(args._scope))throw Error('PROVIDER_INVALID_OUTPUT');
    followup ||= args._followup===true;const requestedScope=args._scope;delete args._followup;delete args._scope;
    return {tool:c.function.name,arguments:args,...(requestedScope?{requestedScope}:{})};
  });
  return {content:null,tool_calls:[{type:'function',function:{name:'support_plan',arguments:JSON.stringify({update:followup?'followup':'new',goals})}}]};
}
