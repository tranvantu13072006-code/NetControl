import {useState} from 'react';
import {RoomPlanSvg} from '../components/RoomPlanSvg.jsx';
import {roomDesign} from '../../../shared/roomLayout.js';
import {designRoute} from '../../../shared/roomRouting.js';
import {missionStates} from './model.js';

export default function FloorPlanView({rows,matching,selection,onSelect}){
  const [facility,setFacility]=useState('restroom');
  const destination=roomDesign.facilities.find(f=>f.id===facility),machine=rows.find(r=>r.key===selection)?.machineId;
  const route=machine?designRoute('seat:'+machine,facility,{layoutVersion:roomDesign.version}):null;
  const card={destination,origin:route?.ok?{machineId:machine,...route.points[0]}:null,route:route?.ok?route.points:[]};
  return <div className="mc-stage mc-floorplan" aria-label="Sơ đồ phòng máy ảo 2D">
    <RoomPlanSvg card={card} matching={matching} selection={selection} colors={Object.fromEntries(rows.map(r=>[r.machineId,missionStates[r.status]?.color]))} onMachine={id=>onSelect('machine:'+id)} onFacility={setFacility}/>
    <div className="mc-floor-controls" role="group" aria-label="Điểm đến trong phòng 2D">{roomDesign.facilities.map(f=><button key={f.id} aria-pressed={facility===f.id} onClick={()=>setFacility(f.id)}>{f.name}</button>)}</div>
    <p>Phòng ảo · {roomDesign.version} · {machine?`Tuyến từ ${machine} đến ${destination.name}`:'Chọn máy để xem tuyến đi. Dùng Tab và Enter để chọn vị trí.'}</p>
  </div>;
}
