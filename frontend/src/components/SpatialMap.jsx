import {Component,lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {roomDesign} from '../../../shared/roomLayout.js';
import './spatial-map.css';
class RoomBoundary extends Component{
  state={failed:false};static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<div role="alert" className="spatial-load-error"><p>Chưa tải được phòng 3D. Sơ đồ 2D và cuộc trò chuyện vẫn được giữ.</p><button onClick={this.props.onRetry}>Thử tải 3D</button></div>:this.props.children;}
}
import {RoomPlanSvg} from './RoomPlanSvg.jsx';
export function SpatialMap({card,onExpand}){
  if(card.layoutVersion!==roomDesign.version)return <p role="status">Sơ đồ đã thay đổi. Hãy hỏi lại để lấy phiên bản hiện tại.</p>;
  return <section className="vtuu-spatial-card" aria-label={'Bản đồ '+card.destination.name}>
    <div className="spatial-card-heading"><span>PHÒNG MÁY ẢO · {card.layoutVersion}</span><strong>{card.destination.name}</strong></div>
    <RoomPlanSvg card={card}/>
    <p>{card.directions}</p><div className="spatial-legend"><span>● Điểm đến</span><span>{card.origin?'○ '+card.origin.machineId:'Chưa xác minh máy xuất phát'}</span></div>
    <button type="button" onClick={()=>onExpand(card)}>Xem bản đồ 3D ↗</button>
  </section>;
}
export function SpatialDialog({card,onClose}){
  const dialog=useRef(null);
  const [attempt,setAttempt]=useState(0),Room=useMemo(()=>lazy(()=>import('./SpatialRoomView.jsx')),[attempt]);
  useEffect(()=>{const previous=document.activeElement;dialog.current.showModal();return()=>previous?.focus();},[]);
  return <dialog ref={dialog} className="spatial-dialog" onCancel={onClose} aria-labelledby="spatial-dialog-title"><header><div><small>KHÔNG GIAN MÔ PHỎNG NETCONTROL</small><h2 id="spatial-dialog-title">{card.destination.name}</h2></div><button type="button" onClick={onClose} aria-label="Đóng bản đồ 3D">Đóng ✕</button></header><RoomBoundary key={attempt} onRetry={()=>setAttempt(n=>n+1)}><Suspense fallback={<p role="status">Đang tải phòng 3D…</p>}><Room card={card}/></Suspense></RoomBoundary><p>{card.directions}</p></dialog>;
}
