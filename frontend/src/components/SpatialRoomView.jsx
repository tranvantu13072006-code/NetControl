import {useEffect,useRef,useState} from 'react';
import {createTwinRenderer} from '../mission-control/twinRenderer.js';
import {roomDesign} from '../../../shared/roomLayout.js';
import {machineKey} from '../mission-control/model.js';
import '../mission-control/twin.css';

// Public geometry only. Never embeds Admin Mission Control or fetches its APIs.
export default function SpatialRoomView({card}){
  const host=useRef(null),canvas=useRef(null),labels=useRef(null),engine=useRef(null);const [failed,setFailed]=useState(false);
  useEffect(()=>{
    if(card.layoutVersion!==roomDesign.version){setFailed(true);return;}
    try{
      const renderer=createTwinRenderer({host:host.current,canvas:canvas.current,labels:labels.current,onSelect:key=>renderer.focus(key.replace('machine:','')),onFacility:id=>renderer.focusFacility(id),onUnavailable:()=>setFailed(true)});engine.current=renderer;
      const rows=roomDesign.seats.map(s=>({key:machineKey(s.machineId),machineId:s.machineId,status:'unregistered',state:{presence:'unknown',usage:'unknown'}}));
      renderer.update(rows,new Set(rows.map(r=>r.key)),null);renderer.showSpatial(card);
    }catch{setFailed(true);}
    return()=>{engine.current?.dispose();engine.current=null;};
  },[card]);
  return <><div ref={host} className="mc-stage mc-twin spatial-room" aria-label="Phòng ảo 3D công khai"><canvas ref={canvas}/><div ref={labels} className="mc-twin-labels" aria-hidden="true">{roomDesign.zones.map(z=><span key={z.id} data-zone-label={z.id} className="mc-twin-zone">Khu {z.id}</span>)}{roomDesign.facilities.map(f=><span key={f.id} data-facility-label={f.id} className="mc-twin-facility" data-destination={card.destination.id===f.id}>{f.name}</span>)}{roomDesign.seats.map(s=><span key={s.machineId} data-seat-label={s.machineId} className="mc-twin-seat">{s.machineId}</span>)}</div>{failed&&<p className="spatial-unavailable" role="status">Chưa mở được WebGL. Bạn vẫn có thể dùng sơ đồ 2D trong câu trả lời.</p>}</div><div className="spatial-controls"><button onClick={()=>engine.current?.focusPoint(card.destination.x,card.destination.z)}>Tập trung điểm đến</button><button onClick={()=>engine.current?.reset()}>Toàn phòng</button><button onClick={()=>engine.current?.zoom(1.25)} aria-label="Phóng to bản đồ">＋</button><button onClick={()=>engine.current?.zoom(.8)} aria-label="Thu nhỏ bản đồ">−</button><span>Kéo để xoay · Cuộn để thu phóng</span></div></>;
}
