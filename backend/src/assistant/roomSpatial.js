import {roomDesign} from '../../../shared/roomLayout.js';
import {designRoute,validateDesignGraph} from '../../../shared/roomRouting.js';
import {normalize} from './knowledge.js';

export function spatialIntent(text,context){
  const n=normalize(text),previous=(context?.goals??[context]).find(g=>g?.tool==='get_room_location');
  let destination;
  if(/\b(?:wc|toilet)\b|(?:nha|phong|cho di|di) ve sinh|nha ve sinh/.test(n))destination='restroom';
  else if(/quay (?:le tan|nhan vien|thanh toan)|cho thanh toan/.test(n))destination='staff_counter';
  else if(/loi (?:vao|ra)|cua ra|cua chinh/.test(n))destination='main_entrance';
  const locative=/o dau|cho nao|vi tri|nam o|chi duong|duong di|muon den|ngoi o dau/.test(n);
  const pc=n.match(/\bpc[- ]?(\d{1,3})\b/),zone=n.match(/\bkhu\s*([abc])\b/);
  if(!destination&&locative&&pc)destination='PC-'+pc[1].padStart(2,'0');
  if(!destination&&zone&&(locative||previous&&/^(?:con|the)\b/.test(n)))destination='zone:'+zone[1].toUpperCase();
  if(!destination&&/toi dang ngoi|may cua toi.*(?:o dau|vi tri)|toi.*ngoi o dau/.test(n))destination='my_machine';
  if(!destination&&previous&&/chi duong|tu may (?:cua )?(?:toi|minh)|di tu day/.test(n))destination=previous.arguments.destination;
  if(!destination&&/o dau|cho nao|chi duong|muon den/.test(n)&&!/doanh thu|so (?:luong )?may|don hang/.test(n))destination=n.slice(0,80);
  if(!destination)return null;
  return {update:previous&&/^(?:con|the)|chi duong|tu may/.test(n)?'followup':'new',goals:[{tool:'get_room_location',arguments:{destination,mode:/khu nao.*gan|khu.*gan.*nhat/.test(n)?'nearest_zone':/chi duong|duong di|muon den|tu may|loi di/.test(n)?'route':'locate'}}]};
}

const length=points=>points.slice(1).reduce((s,p,i)=>s+Math.hypot(p.x-points[i].x,p.z-points[i].z),0);
export function locateVirtualRoom({destination,mode='locate'},{originMachine=null}={}){
  if(validateDesignGraph().length)throw Error('VIRTUAL_LAYOUT_INVALID');
  const own=roomDesign.seats.find(s=>s.machineId===originMachine);
  if(destination==='my_machine'&&!own)return {text:'Chưa có máy hiện tại được xác minh từ phiên của bạn. Hãy mở phiên hoặc hỏi Admin; mình không suy vị trí từ mã máy bạn tự nhập.',complete:false,code:'ORIGIN_UNAVAILABLE',data:{},cards:[]};
  const requested=destination==='my_machine'?originMachine:destination;
  let entity=roomDesign.facilities.find(f=>f.id===requested),seat=roomDesign.seats.find(s=>s.machineId===requested);
  const zone=roomDesign.zones.find(z=>'zone:'+z.id===requested);
  if(seat)entity={id:seat.machineId,name:seat.machineId,x:seat.x,z:seat.z,zone:seat.zone,row:seat.row,seat:seat.seat,description:`Ở khu ${seat.zone}, hàng ${seat.row}, ghế ${seat.seat}.`};
  if(zone)entity={id:'zone:'+zone.id,name:'Khu '+zone.id,x:zone.x,z:0,description:`Khu ${zone.id} gồm hai hàng, mỗi hàng năm vị trí. Trên sơ đồ nhìn từ cửa vào: A bên trái, B ở giữa, C bên phải.`};
  if(!entity)return {text:/^PC-/.test(requested)?`${requested} chưa được gán vị trí trong phòng ảo 30 ghế. Mình không tự đặt máy ngoài sơ đồ.`:'Chưa tìm thấy địa điểm đó trong sơ đồ phòng ảo. Bạn có thể hỏi nhà vệ sinh, quầy nhân viên, lối vào/ra, khu A–C hoặc vị trí máy.',complete:false,code:'UNKNOWN_LOCATION',data:{},cards:[]};
  if(mode==='nearest_zone'){
    const nearest=roomDesign.zones.map(z=>({zone:z.id,distance:Math.min(...roomDesign.seats.filter(s=>s.zone===z.id).map(s=>{const r=designRoute('seat:'+s.machineId,entity.id);return r.ok?length(r.points):Infinity;}))})).sort((a,b)=>a.distance-b.distance)[0];
    return {...locateVirtualRoom({destination:entity.id},{originMachine}),text:`Khu ${nearest.zone} gần ${entity.name.toLowerCase()} nhất theo lối đi của phòng ảo. ${entity.description}`};
  }
  const target=seat?'seat:'+seat.machineId:zone?'seat:'+roomDesign.seats.find(s=>s.zone===zone.id).machineId:entity.id;
  const route=own?designRoute('seat:'+own.machineId,target):null;
  const origin=own?{machineId:own.machineId,name:own.machineId,zone:own.zone,x:own.x,z:own.row===1?-.85:3.85}:null;
  const directions=own?`Từ lối đi sau ${own.machineId}, đi theo tuyến màu xanh đến ${entity.name.toLowerCase()}.`:'Chưa có phiên cá nhân xác minh máy xuất phát; bản đồ đang đánh dấu điểm đến, chưa vẽ tuyến riêng.';
  const spatial={kind:'spatial',title:entity.name,layoutVersion:roomDesign.version,space:'ACADEMIC_VIRTUAL_ROOM',destination:{id:entity.id,name:entity.name,x:entity.x,z:entity.z},origin,route:route?.ok?route.points:[],highlighted:[entity.id],directions};
  return {text:`${entity.name}: ${entity.description} ${directions} Đây là sơ đồ phòng máy mô phỏng của NetControl.`,data:{location:spatial.destination},cards:[spatial],complete:true};
}
