import test from 'node:test';
import assert from 'node:assert/strict';
import {roomDesign,designObstacles} from '../../shared/roomLayout.js';
import {standardMachineIds} from '../../shared/roomPlan.js';
import {designRoute,segmentHitsRect,validateDesignGraph} from '../../shared/roomRouting.js';
import {vtuuState,vtuuStageState} from '../src/components/vtuuState.js';
import {catalogImageFor} from '../src/components/productImages.js';
import {financeSeries,machineKpis} from '../src/components/vtuuCards.js';

test('one validated virtual layout preserves all 30 planned seats without claiming a physical survey',()=>{
  assert.deepEqual(roomDesign.seats.map(s=>s.machineId),standardMachineIds);assert.equal(roomDesign.verification,'VALIDATED_VIRTUAL_LAYOUT');
  assert.equal(new Set(roomDesign.seats.map(s=>`${s.x}:${s.z}`)).size,30);assert(roomDesign.facilities.every(f=>f.visibility==='public'));
});
test('every virtual seat has obstacle-free routes to facilities with consistent layout version',()=>{
  assert.deepEqual(validateDesignGraph(),[]);
  for(const seat of roomDesign.seats)for(const destination of roomDesign.facilities){
    assert.equal(designRoute('seat:'+seat.machineId,destination.id).ok,true);
    const route=designRoute('seat:'+seat.machineId,destination.id,{allowUnverifiedDesign:true});assert.equal(route.ok,true);
    for(let i=1;i<route.points.length;i++)assert(!designObstacles.some(rect=>segmentHitsRect(route.points[i-1],route.points[i],rect)));
  }
  assert.equal(designRoute('seat:PC-99','restroom',{allowUnverifiedDesign:true}).code,'UNKNOWN_LOCATION');
  assert.equal(designRoute('seat:PC-01','restroom',{allowUnverifiedDesign:true,layoutVersion:'old'}).code,'LAYOUT_VERSION_MISMATCH');
});
test('operational VTuu state outranks typing and decorative pointer states',()=>{
  assert.equal(vtuuState('RETRIEVING',true,'HOVER'),'RETRIEVING');assert.equal(vtuuState('ERROR',true,'CURIOUS'),'ERROR');
  assert.equal(vtuuState(null,true,'SLEEPING'),'USER_TYPING');assert.equal(vtuuState(null,false,'SLEEPING'),'SLEEPING');
  assert.equal(vtuuStageState.retrieving,'RETRIEVING');assert.equal(vtuuStageState.calculating,'CALCULATING');
});
test('catalog illustrations use exact known names and never trust an arbitrary path',()=>{
  assert.equal(catalogImageFor('Mì ly'),'/menu1/mi-ly.webp');assert.equal(catalogImageFor('../../private'),'/menu/placeholder.svg');
});
test('visual summaries require complete verified values and preserve real zeros',()=>{
  assert.equal(financeSeries([{date:'1',sessionCharge:'Chưa xác minh'},{date:'2',sessionCharge:'0 đ'}]),null);
  assert.deepEqual(financeSeries([{date:'1',sessionCharge:'0 đ'},{date:'2',sessionCharge:'12.000 đ'}]).map(x=>x.value),[0,12000]);
  assert.equal(machineKpis([{total:4,ready:null,busy:1,held:0}]),null);assert.deepEqual(machineKpis([{total:4,ready:1,busy:2,held:0}]),[4,1,2,0]);
});
