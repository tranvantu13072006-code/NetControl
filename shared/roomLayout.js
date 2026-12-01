import {plannedMachine,seatsPerZone,standardMachineIds} from './roomPlan.js';

// Authoritative academic virtual room. This is not a surveyed physical café.
// Geometry, navigation and assistant maps share these coordinates and version.
export const roomDesign=Object.freeze({
  id:'netcontrol-virtual-room',version:'1.1.0',verification:'VALIDATED_VIRTUAL_LAYOUT',units:'scene_units',
  bounds:{minX:-12.1,maxX:12.1,minZ:-7.7,maxZ:6.45},
  zones:[{id:'A',x:-7.2,color:'#83ddbf',carpet:'#41645d'},{id:'B',x:0,color:'#a0c7ff',carpet:'#485e75'},{id:'C',x:7.2,color:'#e2bd88',carpet:'#6e6050'}],
  seats:standardMachineIds.map(machineId=>{const {index,zone,slot}=plannedMachine(machineId),seat=index%seatsPerZone;
    return {machineId,zone,slot,row:seat<5?1:2,seat:seat%5+1,segment:zone+':'+(seat<5?1:2),x:(Math.floor(index/seatsPerZone)-1)*7.2+(seat%5-2)*1.15,z:seat<5?-2.65:2.05};}),
  facilities:[
    {id:'main_entrance',name:'Lối vào / ra chính',x:-6,z:6.2,display:{x:-6,y:2.1,z:6.15},visibility:'public',description:'Ở phía trước phòng, bên trái quầy nhân viên; dùng chung cho lối vào và lối ra.'},
    {id:'staff_counter',name:'Quầy nhân viên / Thanh toán',x:4.8,z:4.8,display:{x:4.8,y:1.6,z:5.6},visibility:'public',description:'Ở phía trước phòng, bên phải lối vào. Tiếp cận từ phía khách; khu sau quầy dành cho nhân viên.'},
    {id:'restroom',name:'Nhà vệ sinh',x:10.8,z:-4.55,display:{x:11.1,y:2.5,z:-5.15},visibility:'public',description:'Ở góc cuối phòng, bên phải khu C. Đi theo lối bên phải khu C tới cửa nhà vệ sinh.'}
  ],
  restrictedAreas:[{id:'staff_only',minX:2,maxX:7.6,minZ:5.15,maxZ:6.25},{id:'restroom_interior',minX:10.25,maxX:12.05,minZ:-7.25,maxZ:-4.85}],
  plants:[{x:-11,z:-6.6},{x:-11.3,z:5.6},{x:9.9,z:-6.6},{x:8.4,z:5.8}]
});

export const designObstacles=Object.freeze([
  ...roomDesign.seats.map(s=>({id:'desk:'+s.machineId,minX:s.x-.55,maxX:s.x+.55,minZ:s.z-.5,maxZ:s.z+1.6})),
  ...roomDesign.restrictedAreas,
  ...roomDesign.plants.map((p,i)=>({id:'plant:'+i,minX:p.x-.45,maxX:p.x+.45,minZ:p.z-.45,maxZ:p.z+.45}))
]);

export const virtualSeatMap=Object.freeze({verified:true,virtual:true,version:roomDesign.version,source:'shared/roomLayout.js — academic virtual room',machines:Object.fromEntries(roomDesign.seats.map(s=>[s.machineId,{zone:s.zone,row:s.row,seat:s.seat,segment:s.segment,
  left:roomDesign.seats.find(p=>p.segment===s.segment&&p.seat===s.seat-1)?.machineId??null,
  right:roomDesign.seats.find(p=>p.segment===s.segment&&p.seat===s.seat+1)?.machineId??null}]))});
