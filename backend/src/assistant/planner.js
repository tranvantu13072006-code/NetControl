import { normalize } from './knowledge.js';
import { explicitAdjacency } from './spatial.js';
import {spatialIntent} from './roomSpatial.js';
const quantities={mot:1,hai:2,ba:3,bon:4,tu:4,nam:5,sau:6,bay:7,tam:8,chin:9,muoi:10};
const q='(\\d+(?:[.,]\\d+)?|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)';
const numeric=text=>quantities[text]??Number(text.replace(',','.'));
const amount=(text,unit)=>{const match=text.match(new RegExp(q+'\\s*(?:'+unit+')\\b'));return match?numeric(match[1]):undefined;};
const goal=(tool,args={},requestedScope)=>({tool,arguments:args,...(requestedScope?{requestedScope}:{})});
export function zoneConditions(text){
  const n=normalize(text),excluded=[];
  const mentions=[...n.matchAll(/\b(?:khu|cum)\s*([abc])\b/g)];
  const negative=/\b(?:ngoai|tru|ne|loai|khong muon|ko muon|khong thich|khong phai)\b/;
  let zone;
  for(const match of mentions){const before=n.slice(0,match.index),clause=before.split(/\b(?:nhung|con|chuyen sang|muon sang)\b/).at(-1);
    if(negative.test(clause))excluded.push(match[1].toUpperCase());else zone=match[1].toUpperCase();}
  // "loại khu A lẫn khu B" is captured by the repeated khu markers.
  if(/toan (?:he thong|phong|quan)|tat ca cac khu/.test(n))zone='all';
  return {...(zone?{zone}:{}),...(excluded.length?{excluded_zones:[...new Set(excluded)]}:{})};
}
export function localPlan(text,context,now=Date.now()){
  const location=spatialIntent(text,context);if(location)return location;
  const n=normalize(text).replace(/\bdanh thu\b/g,'doanh thu'),spatial=explicitAdjacency(text),zones=zoneConditions(text),goals=[];
  const people=amount(n,'nguoi|ban|dua'),count=amount(n,'may'),hours=amount(n,'gio|tieng');
  const budgetMatch=n.match(/(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|trieu)\b/);
  const budget=budgetMatch?Math.round(Number(budgetMatch[1].replace(',','.'))*(budgetMatch[2]==='trieu'?1000000:1000)):undefined;
  const prior=context?.goals??(context?[context]:[]),previous=prior[0];let carried=false;
  if(/ten (?:model|mo hinh)|dang (?:dung|sai|su dung).*?(?:model|mo hinh)|model gi|mo hinh gi/.test(n))return {update:'new',goals:[goal('identity')]};
  const hasFinance=/doanh thu|khoan thu|loi nhuan|tai chinh|thu tien|thu nhieu nhat/.test(n);
  const budgetIntent=budget!==undefined&&(/choi|nguoi|an uong|chi phi|ngan sach|du toan|tieng/.test(n))||/du toan|ngan sach/.test(n);
  if(hasFinance){
    const today=new Date(now+7*3600000).toISOString().slice(0,10),year=today.slice(0,4);
    const dates=[...text.matchAll(/\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?\b/g)].map(m=>`${m[3]??year}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`);
    const words=n.match(/ngay (\d{1,2}) thang (\d{1,2})(?: nam (\d{4}))?/);
    if(words)dates.push(`${words[3]??year}-${words[2].padStart(2,'0')}-${words[1].padStart(2,'0')}`);
    const days=amount(n,'ngay'),args=dates.length?{start_date:dates[0],end_date:dates.at(-1)}:/hom qua/.test(n)?{start_date:new Date(Date.parse(today)-86400000).toISOString().slice(0,10),end_date:new Date(Date.parse(today)-86400000).toISOString().slice(0,10)}:{last_n_days:days??(/cac du lieu|dang co/.test(n)?7:1)};
    if(/theo khu|khu.*(?:cao nhat|nhieu nhat)|khu vuc.*thu/.test(n))args.by_zone=true;
    goals.push(goal('get_finance',args,'system'));
  }
  if(/(?:menu|thuc don|mon an|do uong)/.test(n)&&!budgetIntent)goals.push(goal('get_menu'));
  if(/\b(?:goi|bang gia|gia may|gia choi)\b/.test(n)&&!/doi may|chuyen may/.test(n)&&!budgetIntent)goals.push(goal('get_packages'));
  if(/(?:con (?:may|bao nhieu|\d+) phut|gio con lai|con bao lau|thoi gian (?:con|cua)|phien cua (?:toi|minh)|con may gio)/.test(n))goals.push(goal('get_my_session',{},/nguoi khac|khach khac/.test(n)?'other':'own'));
  if(/doi may|doi cho|chuyen may|nang hang|bu them|phu thu|sang khu/.test(n))goals.push(goal('get_policy',{topic:'transfer'}));
  else if(/(?:may.*lag|may.*(?:loi|do)|mat mang|loi mang|bu gio|hoan tien|boi thuong)/.test(n))goals.push(goal('get_policy',{topic:'support'}));
  if(/realtime|real time|thoi gian thuc|khong cap nhat|cap nhat du lieu/.test(n))goals.push(goal('get_policy',{topic:'realtime'}));
  if(/(?:don hang|don cua|kiem tra don|don nao)/.test(n)&&!budgetIntent)goals.push(goal('get_orders',{},/nguoi khac|khach khac|tat ca|toan he thong/.test(n)?'other':'own'));
  if(/(?:user|khach|phien).*(?:dang dung|dang choi|dang hoat dong)|vi tri.*(?:chiem|dang dung)/.test(n)&&!/phien cua toi/.test(n))goals.push(goal('get_active_sessions',zones,'system'));
  // A comparison between sessions and occupied machines needs both reads;
  // neither number is substituted for the other.
  if(goals.some(g=>g.tool==='get_active_sessions')&&/phan biet|so sanh|doi chieu/.test(n)&&/so (?:luong )?may|may (?:dang dung|bi chiem)/.test(n))goals.push(goal('count_machines',{status:'busy',...zones}));
  if(/thong ke su co|su co dang mo/.test(n))goals.push(goal('get_incidents',{},'system'));
  if(/cau hinh.*(?:cao|manh)|may.*choi game.*(?:hop|tot)|de xuat.*may.*game/.test(n))goals.push(goal('rank_zones'));
  if(budgetIntent){
    const eating=/an uong|do an|mon an|an mi|\b(?:mi|com|banh|snack)\b/.test(n),drinking=/an uong|nuoc|do uong|tra|ca phe|bia/.test(n);
    goals.push(goal('plan_budget',{...zones,...(people!==undefined||count!==undefined?{people:people??count}:{}),...(hours!==undefined?{hours}:{}),...(budget!==undefined?{budget_vnd:budget}:{}),
      ...(/an|uong|nuoc|chi choi|khong mon|khong an|\b(?:mi|com|banh|snack|bia|tra)\b/.test(n)?{food:eating&&!/khong an/.test(n),drink:drinking&&!/khong uong/.test(n)}:{}),...(spatial.adjacent!==undefined?{adjacent:spatial.adjacent}:{})}));
  }else if(/(?:lon nhat|nhieu nhat|toi da)/.test(n)&&/ke nhau|sat nhau|lien nhau|canh nhau/.test(n))goals.push(goal('get_largest_adjacent_group',zones));
  else if(count!==undefined&&!goals.some(g=>['get_packages','get_policy','rank_zones'].includes(g.tool)))goals.push(goal('find_machines',{count,...zones,...(spatial.adjacent!==undefined?{adjacent:spatial.adjacent}:count===1?{adjacent:false}:{})}));
  else if(/(?:bao nhieu may|may.*bao nhieu|tong.*may|so (?:luong )?may)/.test(n)&&!goals.some(g=>g.tool==='get_active_sessions'))goals.push(goal('count_machines',{status:/trong|ranh|chua co phien/.test(n)?'available':/su co|loi/.test(n)?'incident':/dang dung|bi chiem/.test(n)?'busy':'all',...zones}));
  if(/tao.*(?:ma giam|coupon)|cap.*gio|xac nhan.*(?:thu|thanh toan)|(?:tu dong|hay) hoan tien/.test(n))return {update:'new',goals:[goal('unsupported')]};
  if(!goals.length&&previous&&(Object.keys(zones).length||hours!==undefined||budget!==undefined||spatial.adjacent!==undefined)){
    const args={...zones,...(hours!==undefined?{hours}:{}),...(budget!==undefined?{budget_vnd:budget}:{}),...(spatial.adjacent!==undefined?{adjacent:spatial.adjacent}:{})};
    if(previous.tool==='count_machines')delete args.adjacent;
    goals.push(goal(previous.tool,args));
    carried=true;
  }
  if(!goals.length)goals.push(goal(/^(?:chao|xin chao|hello|hi)(?: ban)?$/.test(n)?'greeting':'search_knowledge',/^(?:chao|xin chao|hello|hi)(?: ban)?$/.test(n)?{}:{query:text.slice(0,500)}));
  const compatible=goals.some(g=>prior.some(p=>p.tool===g.tool||['find_machines','get_largest_adjacent_group','plan_budget','quote_group'].includes(p.tool)&&['find_machines','get_largest_adjacent_group','plan_budget','quote_group'].includes(g.tool)));
  const followup=compatible&&!/yeu cau moi|tim moi|du toan moi|bo het dieu kien/.test(n)&&(carried||/^(?:the|con|rieng)|giu|(?:khong|ko) muon|loai|tang len|khong can|nhu (?:cu|the)|doi thanh/.test(n)||new RegExp('^'+q+'\\s*may$').test(n)||Object.keys(zones).length>0);
  return {update:followup?'followup':'new',goals:[...new Map(goals.map(g=>[g.tool, g])).values()].slice(0,4)};
}
