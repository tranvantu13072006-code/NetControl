import { AccessError } from './auth.js';
import { dayRange } from './orders.js';

const DAY=86400000, OFFSET=7*3600000;
const dateAt=time=>new Date(time+OFFSET).toISOString().slice(0,10);
const kinds=['sessions','renewals','food'];
export function analyticsRange(query={}, now=Date.now()) {
  const to=query.to ?? dateAt(now), from=query.from ?? dateAt(dayRange(to).end-7*DAY);
  const start=dayRange(from).start, end=dayRange(to).end, days=(end-start)/DAY;
  if(days<1||days>30)throw new AccessError(400,'INVALID_RANGE','Chọn khoảng từ 1 đến 30 ngày, ngày bắt đầu không sau ngày kết thúc.');
  return {from,to,start,end,days};
}
const empty=kind=>({count:0,recordedVnd:0,confirmedVnd:kind==='sessions'?null:0,demoConfirmedVnd:0,cancelledPaidVnd:0,unknownCount:0});
export function analyticsResponse(rows, range, generatedAt) {
  const days=Array.from({length:range.days},(_,i)=>({date:dateAt(range.start+i*DAY),...Object.fromEntries(kinds.map(kind=>[kind,empty(kind)]))}));
  for(const row of rows){
    const index=Number(row.dayNo)-Math.floor((range.start+OFFSET)/DAY);
    if(!kinds.includes(row.kind)||!days[index])throw new Error('Unexpected analytics aggregate');
    days[index][row.kind]=Object.fromEntries(Object.keys(empty(row.kind)).map(key=>[key,key==='confirmedVnd'&&row.kind==='sessions'?null:Number(row[key]??0)]));
  }
  const totals=Object.fromEntries(kinds.map(kind=>[kind,empty(kind)]));
  for(const day of days)for(const kind of kinds)for(const key of Object.keys(totals[kind]))if(totals[kind][key]!==null)totals[kind][key]+=day[kind][key];
  return {range:{from:range.from,to:range.to,days:range.days,timeZone:'Asia/Ho_Chi_Minh',scope:'cohort_creation_date'},generatedAt,
    definitions:{sessions:'Giá gói theo ngày bắt đầu; giá NULL được đếm riêng, chưa có ledger thu tiền.',renewals:'Theo ngày tạo: confirmed hoặc pending chưa hết hạn tại generatedAt; loại cancelled/expired.',food:'Theo ngày tạo: đơn không cancelled. Tiền đơn cancelled đã thu được báo riêng, không tự hoàn.',confirmed:'Admin xác nhận thủ công theo cohort ngày tạo, bao gồm DEMO; không phải dòng tiền theo ngày nhận.'},
    capabilities:{sessionCollection:false,operatingExpenses:false,bankVerification:'manual_only'},days,totals};
}
export async function loadAnalytics(pool,query={},now=Date.now()) {
  const range=analyticsRange(query,now), {start,end}=range;
  // One bounded, read-only statement. WHERE predicates retain existing timestamp indexes.
  const [rows]=await pool.execute(`
    SELECT 'sessions' AS kind, FLOOR((started_at+25200000)/86400000) AS dayNo,
      COUNT(*) AS count, COALESCE(SUM(price_vnd),0) AS recordedVnd,
      NULL AS confirmedVnd, 0 AS demoConfirmedVnd, 0 AS cancelledPaidVnd,
      COALESCE(SUM(price_vnd IS NULL),0) AS unknownCount
    FROM sessions WHERE started_at>=? AND started_at<? GROUP BY dayNo
    UNION ALL
    SELECT 'renewals', FLOOR((created_at+25200000)/86400000), COUNT(*),
      COALESCE(SUM(CASE WHEN status='confirmed' OR (status='pending' AND expires_at>?) THEN amount_vnd ELSE 0 END),0),
      COALESCE(SUM(CASE WHEN status='confirmed' THEN amount_vnd ELSE 0 END),0),
      COALESCE(SUM(CASE WHEN status='confirmed' AND payment_mode='demo' THEN amount_vnd ELSE 0 END),0),
      0, COALESCE(SUM(payment_method IS NULL),0)
    FROM session_extensions WHERE created_at>=? AND created_at<? GROUP BY FLOOR((created_at+25200000)/86400000)
    UNION ALL
    SELECT 'food', FLOOR((created_at+25200000)/86400000), COUNT(*),
      COALESCE(SUM(CASE WHEN status<>'cancelled' THEN total_vnd ELSE 0 END),0),
      COALESCE(SUM(CASE WHEN payment_status='paid' THEN total_vnd ELSE 0 END),0),
      COALESCE(SUM(CASE WHEN payment_status='paid' AND payment_mode='demo' THEN total_vnd ELSE 0 END),0),
      COALESCE(SUM(CASE WHEN status='cancelled' AND payment_status='paid' THEN total_vnd ELSE 0 END),0),
      COALESCE(SUM(payment_method IS NULL),0)
    FROM orders WHERE created_at>=? AND created_at<? GROUP BY FLOOR((created_at+25200000)/86400000)`,[start,end,now,start,end,start,end]);
  return analyticsResponse(rows,range,now);
}
export function registerAnalytics(app,pool,auth) {
  app.get('/api/admin/analytics',auth.middleware('admin'),async(request,response)=>{
    response.json(await loadAnalytics(pool,request.query));
  });
}
