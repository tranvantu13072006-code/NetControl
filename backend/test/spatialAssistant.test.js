import test from 'node:test';
import assert from 'node:assert/strict';
import {roomDesign,virtualSeatMap,designObstacles} from '../../shared/roomLayout.js';
import {designRoute,segmentHitsRect,validateDesignGraph} from '../../shared/roomRouting.js';
import {spatialIntent,locateVirtualRoom} from '../src/assistant/roomSpatial.js';
import {createMainAdapter,validateSeatMap} from '../src/assistant/mainAdapter.js';
import {runAssistant} from '../src/assistant/orchestrator.js';
import {assistantPrincipal} from '../src/assistant/principal.js';
import {validateArguments,toolSpecs} from '../src/assistant/tools.js';

test('virtual layout maps every seat explicitly and 900 machine routes respect furniture, restricted areas and bounds',()=>{
  assert.deepEqual(validateDesignGraph(),[]);assert.equal(validateSeatMap(virtualSeatMap),virtualSeatMap);
  for(const a of roomDesign.seats)for(const b of roomDesign.seats){const r=designRoute('seat:'+a.machineId,'seat:'+b.machineId);assert(r.ok);assert.equal(r.layoutVersion,roomDesign.version);
    for(let i=1;i<r.points.length;i++)assert(!designObstacles.some(rect=>segmentHitsRect(r.points[i-1],r.points[i],rect)));}
  assert.equal(designRoute('seat:PC-99','restroom').code,'UNKNOWN_LOCATION');assert.equal(designRoute('seat:PC-01','restroom',{layoutVersion:'old'}).code,'LAYOUT_VERSION_MISMATCH');
});
test('Vietnamese facility aliases and spelling variations resolve entities rather than one exact question',()=>{
  for(const text of ['Nhà vệ sinh ở đâu?','WC nằm chỗ nào?','Toilet ở đâu vậy?','Nhà về sinh ở đâu?','Tôi muốn đi vệ sinh.','Chỉ đường từ máy của tôi đến nhà vệ sinh.'])assert.equal(spatialIntent(text).goals[0].arguments.destination,'restroom');
  assert.equal(spatialIntent('Quầy nhân viên ở đâu?').goals[0].arguments.destination,'staff_counter');assert.equal(spatialIntent('Tôi muốn đến chỗ thanh toán').goals[0].arguments.destination,'staff_counter');assert.equal(spatialIntent('Lối ra ở đâu?').goals[0].arguments.destination,'main_entrance');
  assert.equal(spatialIntent('PC-25 nằm ở vị trí nào?').goals[0].arguments.destination,'PC-25');assert.equal(spatialIntent('Khu C ở đâu?').goals[0].arguments.destination,'zone:C');
  const ctx=spatialIntent('WC ở đâu?').goals[0];assert.equal(spatialIntent('còn quầy lễ tân?',ctx).goals[0].arguments.destination,'staff_counter');
});
test('location cards have public geometry, accurate destination and no fabricated origin or distance',()=>{
  const noOrigin=locateVirtualRoom({destination:'restroom'});assert.equal(noOrigin.cards[0].origin,null);assert.equal(noOrigin.cards[0].route.length,0);
  const own=locateVirtualRoom({destination:'restroom'},{originMachine:'PC-06'});assert.equal(own.cards[0].origin.machineId,'PC-06');assert(own.cards[0].route.length>1);assert.equal(own.cards[0].destination.id,'restroom');
  assert.equal(locateVirtualRoom({destination:'PC-99'}).code,'UNKNOWN_LOCATION');assert.equal(locateVirtualRoom({destination:'my_machine'}).code,'ORIGIN_UNAVAILABLE');
  assert.match(locateVirtualRoom({destination:'restroom',mode:'nearest_zone'}).text,/Khu C/);assert.doesNotMatch(JSON.stringify(own),/userId|username|sessionId|ipAddress|walkingTime/);
});
test('customer origin is read only by authenticated user, spatial fallback needs no cloud call',async()=>{
  const user=assistantPrincipal({role:'customer',userId:'7'}),calls=[];
  const query=async(sql,args)=>{calls.push({sql,args});if(sql.includes('FROM sessions'))return [[{machineId:'PC-06'}]];return [[]];};
  const db={query,execute:query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){}};
  const adapter=createMainAdapter({pool:{getConnection:async()=>db},machines:{publicSnapshot:()=>[]},catalog:[],supportReady:true,virtualRoom:true});
  let cloud=0;const reply=await runAssistant({principal:user},'Nhà vệ sinh ở đâu?',{adapter,assertActive:async()=>{},provider:{complete(){cloud++;throw Error('QUOTA');}}});
  assert.equal(cloud,0);assert.equal(reply.cards[0].origin.machineId,'PC-06');assert(calls.some(c=>c.sql.includes('user_id=?')&&c.args[0]==='7'));assert(!calls.some(c=>/^\s*(INSERT|UPDATE|DELETE)/i.test(c.sql)));
  const retrieved=await adapter.snapshot(read=>read.execute(user,'search_knowledge',{query:'WC ở đâu?'}));
  assert.equal(retrieved.cards[0].destination.id,'restroom');assert.equal(retrieved.cards[0].origin.machineId,'PC-06');
  assert.throws(()=>validateArguments({destination:'restroom',mode:'route',originMachine:'PC-25'},toolSpecs.get('get_room_location').parameters),{code:'INVALID_ARGUMENTS'});
});
