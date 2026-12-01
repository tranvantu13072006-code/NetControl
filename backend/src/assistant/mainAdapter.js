import { AccessError } from '../auth.js';
import { analyticsRange, loadAnalytics } from '../analytics.js';
import { plannedMachine } from '../../../shared/roomPlan.js';
import { retrieveKnowledge } from './knowledge.js';
import { authorizeTool, toolSpecs, validateArguments } from './tools.js';
import {virtualSeatMap} from '../../../shared/roomLayout.js';
import {validateDesignGraph} from '../../../shared/roomRouting.js';
import {locateVirtualRoom,spatialIntent} from './roomSpatial.js';

const money=value=>Number(value).toLocaleString('vi-VN')+' đ';
const number=value=>Number(value);
const adminAction={section:'messages',label:'Trao đổi trực tiếp với Admin'};
const result=(text,data={},cards=[],extra={})=>({text,data,cards,actions:[],...extra});
const card=(title,columns,rows)=>({title,columns,rows});
const gap=(code,text)=>result(text,{},[],{code,complete:false,actions:[adminAction]});
const idsEqual=(left,right)=>JSON.stringify([...left].sort())===JSON.stringify([...right].sort());
function adjacent(group,map){
  const ordered=[...group].sort((a,b)=>map[a.machineId].seat-map[b.machineId].seat);
  return ordered.every((m,i)=>{const p=map[m.machineId],first=map[ordered[0].machineId],previous=i&&ordered[i-1];
    return p.zone===first.zone&&p.row===first.row&&p.segment===first.segment&&(!i||map[previous.machineId].right===m.machineId&&p.left===previous.machineId);});
}
export function validateSeatMap(input){
  if(!input)return null;
  if(input.verified!==true||typeof input.version!=='string'||!input.version||typeof input.source!=='string'||!input.source||!input.machines||Array.isArray(input.machines))throw Error('INVALID_SEAT_MAP');
  const seats=new Set();
  for(const [id,p] of Object.entries(input.machines)){
    if(!/^[\w-]{1,32}$/.test(id)||!['A','B','C'].includes(p.zone)||!Number.isSafeInteger(p.row)||p.row<1||!Number.isSafeInteger(p.seat)||p.seat<1||typeof p.segment!=='string')throw Error('INVALID_SEAT_MAP');
    const position=JSON.stringify([p.zone,p.row,p.segment,p.seat]);if(seats.has(position))throw Error('INVALID_SEAT_MAP');seats.add(position);
    for(const [edge,reverse] of [['left','right'],['right','left']])if(p[edge]){
      if(typeof p[edge]!=='string'||!Object.hasOwn(input.machines,p[edge]))throw Error('INVALID_SEAT_MAP');
      const neighbor=input.machines[p[edge]];
      if(!neighbor||neighbor[reverse]!==id||neighbor.zone!==p.zone||neighbor.row!==p.row||neighbor.segment!==p.segment||neighbor.seat!==p.seat+(edge==='left'?-1:1))throw Error('INVALID_SEAT_MAP');
    }
  }
  return input;
}

// No fixture import, unrestricted SQL, business writer or Cloud call. Queries
// read current persisted state; machine presence is the existing socket service.
export function createMainAdapter({pool,machines,catalog,supportReady,clock=Date.now,paymentMode='unknown',seatMap:inputMap,virtualRoom=false}){
  if(virtualRoom&&validateDesignGraph().length)throw Error('VIRTUAL_LAYOUT_INVALID');
  const seatMap=validateSeatMap(inputMap??(virtualRoom?virtualSeatMap:null));
  const byId=new Map(catalog.map(row=>[row.machineId,row]));
  return {
    metadata:{authority:'Main authenticated read services',paymentMode,physicalTopologyVerified:Boolean(seatMap&&!seatMap.virtual),virtualTopologyVerified:Boolean(seatMap?.virtual),seatMapVersion:seatMap?.version??null},
    async snapshot(operation,{onProgress=()=>{}}={}){
      const db=await pool.getConnection();
      try{
        await db.query('SET TRANSACTION READ ONLY');await db.beginTransaction();
        const asOf=clock(),memo={};
        const once=(key,load)=>memo[key]??=(load());
        const state=()=>once('state',async()=>{
          const [registered]=await db.query('SELECT machine_id AS machineId,display_name AS displayName FROM machines ORDER BY machine_id');
          const [busy]=await db.execute("SELECT machine_id AS machineId FROM sessions WHERE status='active' AND expires_at>?",[asOf]);
          const [holds]=supportReady?await db.query('SELECT open_machine_id AS machineId FROM machine_support_incidents WHERE open_machine_id IS NOT NULL'):[null];
          const presence=new Map(machines.publicSnapshot().map(row=>[row.machineId,row.status]));
          const occupied=new Set(busy.map(row=>row.machineId)),held=new Set(holds?.map(row=>row.machineId));
          return registered.map(row=>{const place=seatMap?.machines[row.machineId]??plannedMachine(row.machineId);
            const active=occupied.has(row.machineId),hold=holds?held.has(row.machineId):null,connection=presence.get(row.machineId)??'offline';
            return {...row,zone:place?.zone??null,active,hold,connection,idle:!active&&hold===false,ready:!active&&hold===false&&connection!=='offline'};});
        });
        const menu=()=>once('menu',async()=>{const [rows]=await db.query('SELECT CAST(product_id AS CHAR) AS id,name,price_vnd AS priceVnd,category FROM products WHERE enabled=TRUE ORDER BY display_order,product_id LIMIT 201');
          return rows.map(row=>({...row,priceVnd:number(row.priceVnd)}));});
        const packs=()=>once('packages',async()=>{const [rows]=await db.query('SELECT CAST(package_id AS CHAR) AS id,name,duration_minutes AS minutes,price_vnd AS priceVnd FROM time_packages WHERE enabled=TRUE ORDER BY duration_minutes,price_vnd,package_id LIMIT 101');
          return rows.map(row=>({...row,minutes:number(row.minutes),priceVnd:number(row.priceVnd)}));});
        const scope=(rows,args)=>rows.filter(m=>(!args.zone||args.zone==='all'||m.zone===args.zone)&&!(args.excluded_zones??[]).includes(m.zone));
        const group=async(args,count,largest=false)=>{
          if((args.adjacent||largest)&&!seatMap)return {gap:gap('TOPOLOGY_UNVERIFIED','Chưa có sơ đồ ghế vật lý được xác minh trong Main để kết luận máy kề nhau. Vị trí logic và số PC liền nhau chưa đủ; hãy nhờ Admin kiểm tra chỗ ngồi.')};
          const rows=scope(await state(),args).filter(m=>m.ready&&(!(args.adjacent||largest)||seatMap.machines[m.machineId]));
          if(!args.adjacent&&!largest)return {machines:rows.slice(0,count)};
          let best=[],run=[];
          const ordered=rows.sort((a,b)=>{const x=seatMap.machines[a.machineId],y=seatMap.machines[b.machineId];return x.zone.localeCompare(y.zone)||x.row-y.row||x.seat-y.seat;});
          for(const row of ordered){if(run.length&&!adjacent([run.at(-1),row],seatMap.machines))run=[];run.push(row);if(run.length>best.length)best=[...run];if(!largest&&run.length===count)return {machines:run};}
          return {machines:largest?best:[]};
        };
        const machineCard=rows=>card('Máy tại thời điểm tra cứu',[['machineId','Máy'],['zone','Khu logic'],['connection','Kết nối Client']],rows.map(({machineId,zone,connection})=>({machineId,zone:zone??'Chưa khai báo',connection:connection==='offline'?'Offline':'Đã kết nối'})));
        const source={authority:'MAIN_DATABASE',asOf,freshness:'fresh',paymentMode,seatMapVersion:seatMap?.version??null};
        async function execute(principal,name,args){
          authorizeTool(principal,{tool:name,arguments:args});
          validateArguments(args,toolSpecs.get(name).parameters);
          let output;
          const knowledgePlace=virtualRoom&&name==='search_knowledge'?spatialIntent(args.query)?.goals?.[0]?.arguments:null;
          if(name==='get_room_location'||knowledgePlace){
            if(!virtualRoom)output=gap('VIRTUAL_LAYOUT_DISABLED','Phòng ảo chưa được bật trong cấu hình này.');
            else{
              let originMachine=null;
              if(principal.role==='customer'){
                const [[own]]=await db.execute("SELECT machine_id AS machineId FROM sessions WHERE user_id=? AND status='active' AND expires_at>? ORDER BY session_id DESC LIMIT 1",[principal.userId,asOf]);
                originMachine=own?.machineId??null;
              }
              output=locateVirtualRoom(knowledgePlace??args,{originMachine});
            }
          }else if(name==='count_machines'){
            const rows=scope(await state(),args),zones=[...new Set(rows.map(m=>m.zone??'Chưa khai báo'))].sort();
            const areas=zones.map(zone=>{const ms=rows.filter(m=>(m.zone??'Chưa khai báo')===zone);return {zone,total:ms.length,idle:ms.filter(m=>m.idle).length,busy:ms.filter(m=>m.active).length,held:ms.filter(m=>m.hold).length,ready:ms.filter(m=>m.ready).length,offline:ms.filter(m=>m.connection==='offline').length};});
            const count=rows.filter(m=>args.status==='all'||args.status==='available'&&m.idle||args.status==='busy'&&m.active||args.status==='incident'&&m.hold).length;
            const label={all:'máy đã đăng ký',available:'máy chưa có phiên và không bị giữ kiểm tra',busy:'máy có phiên còn thời gian',incident:'máy đang bị giữ kiểm tra'}[args.status];
            output=!supportReady&&['available','incident'].includes(args.status)?gap('READINESS_UNVERIFIED','Chưa xác minh được trạng thái giữ máy kiểm tra, nên chưa thể kết luận số máy sẵn sàng. Admin có thể kiểm tra trạng thái hỗ trợ.'):result(`${args.zone&&args.zone!=='all'?'Khu '+args.zone:'Toàn hệ thống'} có ${count} ${label}. Có ${rows.filter(m=>m.ready).length} máy trống có Client kết nối; đây chưa phải xác nhận giữ chỗ.`,{count,status:args.status,areas},[card('Số máy trong Main',[['zone','Khu logic'],['total','Tổng'],['idle','Trống về phiên'],['busy','Đang dùng'],['held','Chờ kiểm tra'],['ready','Trống có Client'],['offline','Offline']],areas)]);
          }else if(name==='find_machines'||name==='get_largest_adjacent_group'){
            const found=await group(args,args.count,name==='get_largest_adjacent_group');
            output=found.gap??result(found.machines.length?`Tìm được ${found.machines.length} máy ${name==='get_largest_adjacent_group'?'trong nhóm kề nhau lớn nhất':args.adjacent?'kề nhau':''}: ${found.machines.map(m=>m.machineId).join(', ')}. Đây là hiện trạng, chưa giữ ghế hoặc chuyển phiên.`:'Chưa có nhóm máy trống có Client kết nối thỏa toàn bộ điều kiện. Không tự bỏ khu loại trừ hay điều kiện kề nhau.',{found:found.machines.length>0,machines:found.machines.map(({machineId,zone})=>({machineId,zone})),constraints:args},found.machines.length?[machineCard(found.machines)]:[],{actions:[adminAction]});
          }else if(name==='get_my_session'){
            if(principal.role!=='customer')output=gap('CUSTOMER_CONTEXT_REQUIRED','Tài khoản Admin không có phiên chơi cá nhân. Có thể xem các phiên đang hoạt động.');
            else{const [[row]]=await db.execute("SELECT CAST(session_id AS CHAR) AS sessionId,machine_id AS machineId,expires_at AS expiresAt,package_name AS packageName,price_vnd AS priceVnd FROM sessions WHERE user_id=? AND status='active' AND expires_at>? ORDER BY session_id DESC LIMIT 1",[principal.userId,asOf]);
              const session=row?{...row,expiresAt:number(row.expiresAt),serverNow:asOf,remainingSeconds:Math.max(0,Math.ceil((row.expiresAt-asOf)/1000))}:null;
              output=result(session?`Phiên của bạn tại ${session.machineId} còn ${Math.ceil(session.remainingSeconds/60)} phút tại thời điểm tra cứu. Đồng hồ dựa trên hạn do server lưu.`:'Bạn chưa có phiên đang chạy còn thời gian. Đăng xuất hoặc đóng giao diện không tự tạm dừng đồng hồ.',{session},session?[{kind:'session',title:'Phiên của bạn',session}]:[],{actions:[{section:'extensions',label:'Xem gia hạn'},adminAction]});}
          }else if(name==='get_active_sessions'){
            const [rows]=await db.execute("SELECT CAST(session_id AS CHAR) AS sessionId,machine_id AS machineId,expires_at AS expiresAt FROM sessions WHERE status='active' AND expires_at>? ORDER BY session_id LIMIT 101",[asOf]);
            const visible=scope(rows.map(r=>({...r,zone:plannedMachine(r.machineId)?.zone??null})),args).slice(0,100);
            output=result(`Có ${visible.length}${rows.length>100?' phiên trong tối đa 100 kết quả hiển thị':' phiên đang hoạt động'}${args.zone&&args.zone!=='all'?' tại khu '+args.zone:''}. Đây là phiên còn hạn, khác số tài khoản online.`,{sessions:visible},[card('Phiên đang hoạt động',[['sessionId','Phiên'],['machineId','Máy'],['zone','Khu logic']],visible)],{actions:[{section:'sessions',label:'Mở phiên và chuyển máy'}]});
          }else if(name==='get_menu'){
            const all=await menu(),items=all.slice(0,200);output=result(items.length?'Menu đang được niêm yết trong Main. Giá bên dưới lấy từ danh mục hiện tại; enabled chưa chứng minh còn tồn kho.':'Hiện chưa có món được niêm yết.',{items,truncated:all.length>200},[card('Menu niêm yết',[['id','Mã'],['name','Món'],['category','Nhóm'],['price','Đơn giá']],items.map(i=>({...i,category:i.category==='food'?'Đồ ăn':'Đồ uống',price:money(i.priceVnd)})))],{actions:[{section:'orders',label:'Mở Dịch vụ / đơn hàng'}]});
          }else if(name==='get_packages'){
            const items=(await packs()).slice(0,100);output=result('Các gói đang bật trong danh mục Main. Đây là giá gói; không tự quy đổi thành biểu giá theo giờ hoặc phụ thu đổi hạng.',{packages:items},[card('Gói thời gian',[['id','Mã'],['name','Tên gói'],['minutes','Phút'],['price','Giá gói']],items.map(p=>({...p,price:money(p.priceVnd)})))]);
          }else if(name==='get_orders'){
            {const [rows]=await db.execute('SELECT CAST(order_id AS CHAR) AS orderId,status,payment_status AS paymentStatus,payment_mode AS paymentMode,total_vnd AS totalVnd,created_at AS createdAt FROM orders '+(principal.role==='customer'?'WHERE customer_user_id=? ':'')+'ORDER BY order_id DESC LIMIT 11',principal.role==='customer'?[principal.userId]:[]);
              const orders=rows.slice(0,10).map(row=>({...row,totalVnd:number(row.totalVnd)}));
              output=result(`Hiển thị ${orders.length} đơn ${principal.role==='customer'?'của bạn':'trong hệ thống'} mới nhất${rows.length>10?' (còn kết quả khác)':''}. Xác nhận thanh toán và đổi/hủy đơn cần đi qua màn nghiệp vụ.`,{orders,truncated:rows.length>10},[card(principal.role==='customer'?'Đơn của bạn':'Đơn hệ thống mới nhất',[['orderId','Mã đơn'],['status','Trạng thái'],['paymentStatus','Thanh toán'],['paymentMode','Chế độ'],['total','Tổng snapshot']],orders.map(o=>({...o,total:money(o.totalVnd)})))],{actions:[{section:'orders',label:principal.role==='customer'?'Xem đơn của mình':'Mở quản lý đơn'}]});}
          }else if(name==='rank_zones'){
            const prices=await packs(),rows=[...new Set(catalog.map(m=>m.workstation?.zone).filter(Boolean))].map(zone=>{const ws=catalog.find(m=>m.workstation?.zone===zone).workstation;
              const pack=prices.find(p=>p.id===ws.suggestedPackage?.packageId);return {zone,configuration:ws.configuration??'Chưa khai báo',package:pack?`${pack.name}: ${money(pack.priceVnd)} / ${pack.minutes} phút`:'Chưa có gói tham chiếu đang bật',basis:ws.kind==='logical'?'Khai báo logic':'Khai báo'};});
            output=result('Đây là cấu hình được khai báo trong Main, không phải benchmark. Chưa đủ dữ liệu chuẩn hóa về CPU/GPU/FPS để bảo đảm khu nào tốt nhất cho mọi game; hãy cho biết game, ngân sách và nhờ Admin xác minh máy.',{zones:rows,measuredBenchmark:null},rows.length?[card('Cấu hình khai báo',[['zone','Khu'],['configuration','Cấu hình'],['package','Gói tham chiếu'],['basis','Nguồn']],rows)]:[]);
          }else if(name==='get_finance'){
            if(args.by_zone)return {...gap('METRIC_UNAVAILABLE','Báo cáo hiện được nhóm theo ngày tạo. Chưa có đủ dữ liệu xác nhận tiền thu phiên và tiền thu theo khu để xếp hạng doanh thu. Hãy mở báo cáo và nhờ Admin đối chiếu; không suy khu thu nhiều nhất từ giá máy.'),source:{...source,tool:name}};
            let range;
            if(args.last_n_days!==undefined){const to=new Date(asOf+7*3600000).toISOString().slice(0,10);range={to,from:new Date(Date.parse(to+'T00:00:00Z')-(args.last_n_days-1)*86400000).toISOString().slice(0,10)};}
            else range={from:args.start_date,to:args.end_date};
            analyticsRange(range,asOf);const finance=await loadAnalytics(db,range,asOf);
            const rows=finance.days.map(d=>({date:d.date,sessionCharge:money(d.sessions.recordedVnd),sessionCollected:'Chưa xác minh',renewals:money(d.renewals.confirmedVnd),food:money(d.food.confirmedVnd),demo:money(d.renewals.demoConfirmedVnd+d.food.demoConfirmedVnd)}));
            output=result(`Báo cáo ${finance.range.from} đến ${finance.range.to} theo ngày tạo/bắt đầu, múi giờ Việt Nam. Giá phiên ghi nhận ${money(finance.totals.sessions.recordedVnd)}; tiền gia hạn Admin xác nhận ${money(finance.totals.renewals.confirmedVnd)}; tiền món Admin xác nhận ${money(finance.totals.food.confirmedVnd)}. Các khoản xác nhận có thể gồm DEMO. Chưa đủ dữ liệu xác nhận tiền thu phiên và chi phí để kết luận tổng tiền thực thu hay lợi nhuận.`,finance,[card('Tài chính theo ngày tạo',[['date','Ngày'],['sessionCharge','Giá phiên ghi nhận'],['sessionCollected','Thu phiên'],['renewals','Gia hạn xác nhận'],['food','Món xác nhận'],['demo','DEMO đã xác nhận']],rows)],{actions:[{section:'finance',label:'Mở Chi phí & thu tiền'}]});
          }else if(name==='get_incidents'){
            if(!supportReady)output=gap('SUPPORT_UNAVAILABLE','Chưa xác minh được dịch vụ sự cố. Admin kiểm tra ở màn hỗ trợ.');
            else{const [rows]=await db.query('SELECT CAST(incident_id AS CHAR) AS id,machine_id AS machineId,category,state,reported_at AS reportedAt FROM machine_support_incidents WHERE open_machine_id IS NOT NULL ORDER BY reported_at DESC LIMIT 100');
              output=result(`Có ${rows.length} sự cố mở được hiển thị; việc xác minh, sửa máy và bù giờ do Admin xử lý.`,{incidents:rows},[card('Sự cố mở',[['id','Mã'],['machineId','Máy'],['category','Loại'],['state','Trạng thái']],rows)],{actions:[adminAction]});}
          }else if(name==='get_policy'){
            const text=args.topic==='transfer'?'Bạn có thể đề nghị đổi máy tại Hỗ trợ → Đổi máy hoặc nhắn Admin. Admin kiểm tra phiên, máy đích và xác nhận; bot không tự chuyển. Chuyển thành công giữ mã phiên, giá gói và thời điểm hết hạn đã lưu. Phụ thu nâng hạng, bù thời gian chờ và hoàn tiền cần Admin xác minh, xử lý thủ công. Chưa có bảng quy đổi được duyệt để tính phụ thu; không hiểu là mọi lần đổi đều miễn phí.':args.topic==='realtime'?'Mỗi lượt tra cứu đọc hệ thống tại thời điểm hỏi. Đồng hồ dùng thời điểm hết hạn và giờ máy chủ. Kết quả không phải đặt/giữ chỗ; mất kết nối hoặc nguồn lỗi sẽ báo chưa xác minh.':'Bot chỉ hỗ trợ đọc thông tin và hướng dẫn. Với lag/mất mạng/lỗi thiết bị, hãy lưu công việc nếu có thể, dùng Thao tác nhanh để báo lỗi hoặc nhắn Admin. Báo lỗi không tự tạm dừng giờ. Phụ thu, bù giờ, hoàn tiền và quyết định xử lý do Admin xác minh thủ công; bot không khẳng định đã thực hiện.';
            output=result(text,{manualOnly:true,feeStatus:'unverified',actualWrite:false},[],{actions:[adminAction],knowledge:[{id:'approved-readonly-manual-scope',source:{file:'docs/assistant-mvp/APPROVAL.json'}}]});
          }else if(name==='search_knowledge'){
            if(/\b(nha ve sinh|nha ve sinh|toilet|restroom)\b/.test(args.query.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d').toLowerCase()))output=gap('FACILITY_UNVERIFIED','Chưa có vị trí nhà vệ sinh được xác minh trong Main. Bạn hãy hỏi nhân viên; mình không tự chỉ một vị trí.');
            else{const normalized=args.query.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase();
              // Domain gating prevents a rare generic word (e.g. tiết in weather)
              // from retrieving unrelated máy/cấu-hình FAQ just through BM25.
              const inDomain=/\b(?:may|phien|goi|don|mon|menu|gia han|nhan vien|doi may|mang|internet|wifi|game|gia|thanh toan|bao loi|chuot|ban phim|tai nghe|dang nhap|tai khoan|mat khau|thoi gian|ho tro|dich vu)\b/.test(normalized);
              const hits=inDomain?retrieveKnowledge(principal,args.query):[];output=hits.length?result(hits.map(h=>h.content).join('\n\n'),{},[],{knowledge:hits.map(({id,title,source})=>({id,title,source})),actions:[adminAction]}):gap('KNOWLEDGE_NOT_FOUND','Mình chưa tìm thấy hướng dẫn có nguồn phù hợp. Bot hỗ trợ nghiệp vụ NetControl; bạn có thể nói rõ hơn hoặc trao đổi với Admin.');}
          }else if(name==='plan_budget'||name==='quote_group'){
            if(args.adjacent&&!seatMap)output=gap('TOPOLOGY_UNVERIFIED','Mình chưa xác minh được ghế kề nhau trong Main nên chưa thể xác nhận toàn bộ phương án. Admin cần kiểm tra chỗ; không lấy số PC liền nhau làm bằng chứng.');
            else if(args.zone&&args.zone!=='all'||args.excluded_zones?.length)output=gap('QUOTE_UNAVAILABLE','Chưa có mapping giá gói/hạng theo khu được duyệt để bảo đảm dự toán này. Admin sẽ xác minh gói và máy phù hợp; bot không tự lấy rate QA hoặc coi phụ thu là 0.');
            else{
              const packages=await packs(),products=await menu();
              const requestedMinutes=args.hours*60;
              const pack=args.package_id?packages.find(p=>p.id===args.package_id):packages.filter(p=>p.minutes===requestedMinutes).sort((a,b)=>a.priceVnd-b.priceVnd)[0];
              if(!pack||pack.minutes<requestedMinutes)output=gap('QUOTE_UNAVAILABLE','Chưa có gói đang bật đáp ứng đúng thời lượng yêu cầu. Hãy chọn gói hoặc hỏi Admin; bot không tự chia giá gói thành rate, ghép gói hoặc rút thời lượng.');
              else{
                const people=name==='quote_group'?args.machine_ids.length:args.people;
                const found=args.machine_ids?{machines:scope(await state(),args).filter(m=>m.ready&&args.machine_ids.includes(m.machineId))}:await group(args,people);
                if(found.gap)output=found.gap;
                else if(found.machines.length!==people||args.machine_ids&&!idsEqual(found.machines.map(m=>m.machineId),args.machine_ids))output=gap('SELECTION_UNAVAILABLE','Máy đã chọn chưa đủ điều kiện ở lần tra cứu mới nhất. Hãy chọn lại hoặc nhờ Admin; không tự đổi sang nhóm khác để tính giá.');
                else if(args.adjacent&&!adjacent(found.machines,seatMap.machines))output=gap('NOT_PHYSICALLY_ADJACENT','Nhóm máy đã chọn không thỏa liên kết ghế kề nhau đã xác minh.');
                else{
                  let items=args.items;
                  if(!items&&args.requested_items?.length){
                    const normalizeName=value=>value.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/\s+/g,' ').trim().replace(/^(?:chai|ly|lon|phan|bat|dia|hop)\s+/,'');
                    items=args.requested_items.map(item=>{const matches=products.filter(p=>normalizeName(p.name)===normalizeName(item.name));
                      if(matches.length!==1)throw new AccessError(409,'PRODUCT_NAME_UNVERIFIED','Tên món chưa khớp duy nhất với menu đang bật. Hãy kiểm tra menu hoặc hỏi Admin; bot không tự chọn món khác.');
                      return {id:matches[0].id,quantity:item.quantity};});
                    for(const [flag,category] of [['food','food'],['drink','drink']])if(args[flag]){
                      const covered=items.reduce((sum,item)=>sum+(products.find(p=>p.id===item.id).category===category?item.quantity:0),0);
                      if(covered<people){const item=products.filter(p=>p.category===category).sort((a,b)=>a.priceVnd-b.priceVnd)[0];if(!item)throw new AccessError(409,'MENU_CATEGORY_UNAVAILABLE','Danh mục chưa có món phù hợp; hỏi Admin.');
                        const old=items.find(line=>line.id===item.id);if(old)old.quantity+=people-covered;else items.push({id:item.id,quantity:people-covered});}
                    }
                  }
                  if(!items){items=[];for(const [flag,category] of [['food','food'],['drink','drink']])if(args[flag]){const item=products.filter(p=>p.category===category).sort((a,b)=>a.priceVnd-b.priceVnd)[0];if(!item)throw new AccessError(409,'MENU_CATEGORY_UNAVAILABLE','Danh mục chưa có món phù hợp; hỏi Admin.');items.push({id:item.id,quantity:people});}}
                  onProgress('calculating');
                  const lines=items.map(item=>{const p=products.find(p=>p.id===item.id);if(!p)throw new AccessError(409,'PRODUCT_UNAVAILABLE','Món không còn được niêm yết. Hãy kiểm tra lại menu.');return {id:p.id,name:p.name,quantity:item.quantity,amount:p.priceVnd*item.quantity};});
                  if(new Set(lines.map(i=>i.id)).size!==lines.length)throw new AccessError(400,'INVALID_ARGUMENTS','Món bị lặp.');
                  const total=pack.priceVnd*people+lines.reduce((s,l)=>s+l.amount,0),matched=args.budget_vnd===undefined||total<=args.budget_vnd;
                  output=result(`${matched?'Dự toán':'Ngân sách chưa đủ'}: ${people} gói ${pack.name} (${pack.minutes} phút/gói) hết ${money(pack.priceVnd*people)}${lines.length?'; '+lines.map(l=>`${l.quantity} ${l.name}: ${money(l.amount)}`).join('; '):''}. Tổng ${money(total)}${args.budget_vnd!==undefined?`, ${matched?'còn':'thiếu'} ${money(Math.abs(args.budget_vnd-total))}`:''}. ${!args.items?'Giả định mỗi người một món thuộc nhóm đã yêu cầu, chọn giá niêm yết thấp nhất. ':''}Chỉ là dự toán từ gói/món hiện có, chưa giữ ghế, đặt đơn hay thu tiền; tồn kho và điều kiện phục vụ cần nhân viên xác nhận.`,{matched,totalVnd:total,packageId:pack.id,minutes:pack.minutes,people,items:lines,machines:found.machines.map(({machineId,zone})=>({machineId,zone})),constraints:args},[card('Các dòng dự toán',[['name','Khoản'],['quantity','Số lượng'],['price','Thành tiền']],[{name:pack.name,quantity:people,price:money(pack.priceVnd*people)},...lines.map(l=>({...l,price:money(l.amount)}))])],{actions:[{section:'orders',label:'Xem Dịch vụ'},adminAction]});
                }
              }
            }
          }else throw new AccessError(400,'UNKNOWN_TOOL','Công cụ chưa được hỗ trợ.');
          return {...output,source:{...source,tool:name},complete:output.complete??true};
        }
        const value=await operation({execute,asOf,authReader:db});await db.commit();return value;
      }catch(error){await db.rollback().catch(()=>{});throw error;}finally{db.release();}
    },
  };
}
