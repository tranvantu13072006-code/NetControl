import {roomDesign,designObstacles} from './roomLayout.js';

const id=(x,z)=>`lane:${x.toFixed(3)}:${z.toFixed(3)}`;
const key=x=>Number(x.toFixed(3));
const graph=new Map();
function node(id,x,z){if(!graph.has(id))graph.set(id,{id,x,z,edges:[]});return id;}
function edge(a,b){const p=graph.get(a),q=graph.get(b),distance=Math.hypot(p.x-q.x,p.z-q.z);p.edges.push({to:b,distance});q.edges.push({to:a,distance});}
const columns=[-11,-3.6,3.6,10.8];
for(const z of [-.85,3.85]){
  const row=z<0?1:2,xs=[...new Set([...columns,...roomDesign.seats.filter(s=>s.row===row).map(s=>s.x)].map(key))].sort((a,b)=>a-b);
  for(const x of xs)node(id(x,z),x,z);
  for(let i=1;i<xs.length;i++)edge(id(xs[i-1],z),id(xs[i],z));
  for(const s of roomDesign.seats.filter(s=>s.row===row)){const seat=node('seat:'+s.machineId,s.x,z);edge(seat,id(s.x,z));}
}
for(const x of columns)edge(id(x,-.85),id(x,3.85));
const front=[...columns,-6,4.8].sort((a,b)=>a-b);for(const x of front)node(id(x,4.8),x,4.8);for(let i=1;i<front.length;i++)edge(id(front[i-1],4.8),id(front[i],4.8));
for(const x of columns)edge(id(x,3.85),id(x,4.8));
for(const place of roomDesign.facilities){node(place.id,place.x,place.z);const to=place.id==='main_entrance'?id(-6,4.8):place.id==='staff_counter'?id(4.8,4.8):id(10.8,-.85);edge(place.id,to);}

export function segmentHitsRect(a,b,r){
  let lo=0,hi=1;for(const [origin,delta,min,max] of [[a.x,b.x-a.x,r.minX,r.maxX],[a.z,b.z-a.z,r.minZ,r.maxZ]]){
    if(Math.abs(delta)<1e-9){if(origin<min||origin>max)return false;continue;}
    let t1=(min-origin)/delta,t2=(max-origin)/delta;if(t1>t2)[t1,t2]=[t2,t1];lo=Math.max(lo,t1);hi=Math.min(hi,t2);if(lo>hi)return false;
  }return true;
}
export function validateDesignGraph(){
  const errors=[];
  if(roomDesign.seats.length!==30||new Set(roomDesign.seats.map(s=>s.machineId)).size!==30||new Set(roomDesign.seats.map(s=>[s.x,s.z].join(':'))).size!==30)errors.push('INVALID_SEAT_MAPPING');
  for(const point of graph.values()){
    const b=roomDesign.bounds;if(point.x<b.minX||point.x>b.maxX||point.z<b.minZ||point.z>b.maxZ)errors.push('NODE_OUTSIDE_ROOM');
    for(const link of point.edges){const other=graph.get(link.to);
    if(!other||!Number.isFinite(link.distance))errors.push('INVALID_EDGE');
    else if(designObstacles.some(rect=>segmentHitsRect(point,other,rect)))errors.push(point.id+' -> '+other.id+' crosses obstacle');
  }}return [...new Set(errors)];
}
export function designRoute(from,to,{allowUnverifiedDesign=false,layoutVersion=roomDesign.version}={}){
  void allowUnverifiedDesign;
  if(validateDesignGraph().length)return {ok:false,code:'LAYOUT_NOT_VERIFIED'};
  if(layoutVersion!==roomDesign.version)return {ok:false,code:'LAYOUT_VERSION_MISMATCH'};
  if(!graph.has(from)||!graph.has(to))return {ok:false,code:'UNKNOWN_LOCATION'};
  const dist=new Map([[from,0]]),prev=new Map(),unvisited=new Set(graph.keys());
  while(unvisited.size){let current=null,best=Infinity;for(const item of unvisited){const d=dist.get(item)??Infinity;if(d<best){best=d;current=item;}}
    if(current===null)break;unvisited.delete(current);if(current===to)break;
    for(const link of graph.get(current).edges){const next=best+link.distance;if(unvisited.has(link.to)&&next<(dist.get(link.to)??Infinity)){dist.set(link.to,next);prev.set(link.to,current);}}
  }
  if(!dist.has(to))return {ok:false,code:'UNREACHABLE'};
  const ids=[];for(let current=to;current!==undefined;current=prev.get(current))ids.push(current);ids.reverse();
  return {ok:true,verification:roomDesign.verification,layoutVersion:roomDesign.version,nodeIds:ids,points:ids.map(item=>({x:graph.get(item).x,z:graph.get(item).z}))};
}
