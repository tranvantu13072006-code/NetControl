import {roomDesign} from '../../../shared/roomLayout.js';
const xy=p=>`${p.x},${p.z}`;
export function RoomPlanSvg({card,onMachine,onFacility,matching,selection,colors={}}){
return     <svg viewBox="-13 -8.5 26 16" role={onMachine?'group':'img'} aria-label={'Sơ đồ đánh dấu '+card.destination.name}>
      <rect x="-12.1" y="-7.7" width="24.2" height="14.15" rx=".35" fill="#14243a" stroke="#738eac" strokeWidth=".12"/>
      {roomDesign.zones.map(z=><text key={z.id} x={z.x} y={-6} textAnchor="middle" fill={z.color} fontSize=".7">KHU {z.id}</text>)}
      {roomDesign.seats.map(s=><g key={s.machineId} role={onMachine?'button':undefined} tabIndex={onMachine?0:undefined} aria-label={onMachine?'Chọn '+s.machineId:undefined} opacity={matching&&!matching.has('machine:'+s.machineId)?.25:1} onClick={()=>onMachine?.(s.machineId)} onKeyDown={e=>{if(onMachine&&['Enter',' '].includes(e.key)){e.preventDefault();onMachine(s.machineId);}}}><rect x={s.x-.5} y={s.z-.45} width="1" height="1.65" rx=".12" fill={card.destination.id===s.machineId||selection==='machine:'+s.machineId?'#bda0ff':colors[s.machineId]??'#557087'}/><text x={s.x} y={s.z+.45} textAnchor="middle" fill="#fff" stroke="#14243a" strokeWidth=".07" paintOrder="stroke" fontSize=".32" fontWeight="700">{s.machineId.slice(-2)}</text></g>)}
      {roomDesign.facilities.map(f=><g key={f.id} onClick={()=>onFacility?.(f.id)}><rect x={f.display.x-(f.id==='staff_counter'?2.6:.65)} y={f.display.z-.65} width={f.id==='staff_counter'?5.2:1.3} height="1.3" rx=".16" fill={f.id===card.destination.id?'#a78bfa':'#4d617a'}/><text x={f.display.x} y={f.display.z+.13} textAnchor="middle" fill="#fff" stroke="#14243a" strokeWidth=".05" paintOrder="stroke" fontSize=".38">{f.id==='restroom'?'WC':f.id==='staff_counter'?'Quầy':'Vào/ra'}</text></g>)}
      {card.route?.length>1&&<polyline points={card.route.map(xy).join(' ')} fill="none" stroke="#70f2d6" strokeWidth=".18" strokeLinejoin="round"/>}
      {card.origin&&<circle cx={card.origin.x} cy={card.origin.z} r=".28" fill="#fff" stroke="#1f806d" strokeWidth=".12"/>}
      <circle cx={card.destination.x} cy={card.destination.z} r=".4" fill="#c4a7ff" stroke="#fff" strokeWidth=".12"/>
    </svg>;
}
