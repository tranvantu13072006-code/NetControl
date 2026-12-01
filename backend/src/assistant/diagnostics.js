const allowedArgs=new Set(['count','adjacent','zone','excluded_zones','last_n_days','status','topic','people','hours','budget_vnd','food','drink','destination','mode']);
export function qaDiagnostic(reply,requestId,providerStatus){
  const m=reply?.metrics;return {requestId,observedAt:Date.now(),providerStatus,
    ...(m?{metrics:Object.fromEntries(['provider','model','providerRequests','providerError','inputTokens','outputTokens','durationMs'].map(key=>[key,m[key]??null])),tools:(reply.tools??[]).map(t=>({name:t.name,args:Object.fromEntries(Object.entries(t.args??{}).filter(([key])=>allowedArgs.has(key)))}))}:{}),
  };
}
