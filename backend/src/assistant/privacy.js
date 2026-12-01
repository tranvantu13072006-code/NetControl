import {toolSpecs,validateArguments} from './tools.js';
export const privacyVersion='filtered-intent-v1';
const safeSlots=new Set(['count','adjacent','zone','excluded_zones','people','hours','budget_vnd','food','drink','status','last_n_days','start_date','end_date']);

// Minimize before the network boundary. This is a conservative pattern filter,
// not a claim to recognize every possible piece of personal information.
export function filterCloudQuestion(raw,task){
  const reasons=[];let text=raw.normalize('NFKC');
  if(/gsk_[A-Za-z0-9_-]+|sk-(?:proj-)?[A-Za-z0-9_-]{15,}|Bearer\s+\S+|-----BEGIN.*PRIVATE KEY|\beyJ[A-Za-z0-9_-]{15,}\./i.test(text)||
    /(?:api[_ -]?key|password|mat khau|mật khẩu|secret|token)\s*[:=]\s*\S+/i.test(text))return {blocked:true,code:'CLOUD_SENSITIVE_INPUT_BLOCKED',text:null,context:[],redactions:['credential']};
  const redact=(pattern,label)=>{text=text.replace(pattern,()=>{reasons.push(label);return '['+label.toUpperCase()+']';});};
  redact(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,'email');
  redact(/https?:\/\/[^\s]+|\b(?:\d{1,3}\.){3}\d{1,3}\b/gi,'network_address');
  redact(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,'identifier');
  redact(/\bPC[-_ ]?\d{1,5}\b/gi,'machine_reference');
  redact(/(?:\+84|\b0)(?:[ .-]?\d){8,10}\b/g,'phone');
  redact(/(?:\b(?:stk|iban|cccd|cmnd|session[_ -]?id|user[_ -]?id|order[_ -]?id)|(?:số tài khoản|số thẻ|mã phiên|mã đơn|tài khoản tên))\s*[:=#]?\s*[\w.-]{2,64}/gi,'private_reference');
  redact(/(?:họ tên|tên tôi|khách hàng tên|customer name)\s*[:=]?\s*[^,;\n.!?]{2,80}/gi,'person');
  redact(/\b(?:Nguyễn|Trần|Phạm|Huỳnh|Hoàng|Phan|Đặng|Đỗ|Bùi|Võ)\s+(?:[A-ZÀ-ỸĐ][a-zà-ỹđ]+\s*){1,3}/gu,'person');
  redact(/\b\d{12,20}\b/g,'long_identifier');
  const previous=task?.goals??(task?[task]:[]),context=[];
  for(const goal of previous.slice(0,4)){
    const spec=toolSpecs.get(goal.tool)?.parameters;if(!spec)continue;const args={};
    for(const [key,value] of Object.entries(goal.arguments??{}))if(safeSlots.has(key)&&spec.properties[key]){
      try{validateArguments(value,spec.properties[key]);args[key]=value;}catch{/* Omit invalid or non-allowlisted memory. */}
    }
    context.push({tool:goal.tool,arguments:args});
  }
  return {blocked:false,text:text.slice(0,1200),context,redactions:[...new Set(reasons)],version:privacyVersion};
}
