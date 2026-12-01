import test from 'node:test';
import assert from 'node:assert/strict';
import {createMainAdapter} from '../src/assistant/mainAdapter.js';
import {assistantPrincipal} from '../src/assistant/principal.js';
const user=assistantPrincipal({userId:'1',role:'customer'});
function setup(withMap=true){
  const calls=[],ids=['PC-01','PC-02','PC-03','PC-04','PC-05'];
  const map={verified:true,version:'counterfactual-qa-v1',source:'Synthetic test only; never Main topology',machines:{
    'PC-01':{zone:'A',row:1,seat:1,segment:'first',left:null,right:'PC-03'},
    'PC-03':{zone:'A',row:1,seat:2,segment:'first',left:'PC-01',right:'PC-05'},
    'PC-05':{zone:'A',row:1,seat:3,segment:'first',left:'PC-03',right:null},
    'PC-02':{zone:'B',row:2,seat:1,segment:'other',left:null,right:'PC-04'},
    'PC-04':{zone:'B',row:2,seat:2,segment:'other',left:'PC-02',right:null}}};
  const query=async(sql,args)=>{calls.push(sql);assert(!/^\s*(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i.test(sql));
    if(sql.includes('FROM machines'))return [ids.map(machineId=>({machineId}))];
    if(sql.includes('FROM sessions'))return [[]];if(sql.includes('machine_support_incidents'))return [[]];
    if(sql.includes('FROM time_packages'))return [[{id:'1',name:'Synthetic 60m',minutes:60,priceVnd:7000}]];
    if(sql.includes('FROM products'))return [[{id:'1',name:'Synthetic water',priceVnd:10000,category:'drink'}]];
    return [[]];};
  const db={query,execute:query,beginTransaction:async()=>calls.push('BEGIN'),commit:async()=>calls.push('COMMIT'),rollback:async()=>calls.push('ROLLBACK'),release(){}};
  return {calls,adapter:createMainAdapter({pool:{getConnection:async()=>db},machines:{publicSnapshot:()=>ids.map(machineId=>({machineId,status:'online'}))},catalog:ids.map(machineId=>({machineId})),supportReady:true,seatMap:withMap?map:null,paymentMode:'demo',clock:()=>180000})};
}
test('counterfactual physical map, not consecutive IDs, determines the largest and exact adjacent group',async()=>{
  const {adapter,calls}=setup();
  const large=await adapter.snapshot(read=>read.execute(user,'get_largest_adjacent_group',{}));
  assert.deepEqual(large.data.machines.map(m=>m.machineId),['PC-01','PC-03','PC-05']);
  const cross=await adapter.snapshot(read=>read.execute(user,'quote_group',{machine_ids:['PC-01','PC-02'],hours:1,items:[],adjacent:true}));
  assert.equal(cross.code,'NOT_PHYSICALLY_ADJACENT');assert(calls.includes('SET TRANSACTION READ ONLY'));
});
test('unknown topology returns an explicit gap, never a numerically convenient group',async()=>{
  const {adapter}=setup(false);const r=await adapter.snapshot(read=>read.execute(user,'find_machines',{count:2,adjacent:true}));
  assert.equal(r.code,'TOPOLOGY_UNVERIFIED');assert.deepEqual(r.cards,[]);
});
test('exact quote preserves prices, package and item quantities; insufficient budget does not remove water',async()=>{
  const {adapter}=setup();const r=await adapter.snapshot(read=>read.execute(user,'plan_budget',{people:2,hours:1,budget_vnd:20000,food:false,drink:true,adjacent:true}));
  assert.equal(r.data.totalVnd,34000);assert.equal(r.data.matched,false);assert.equal(r.data.items[0].quantity,2);assert.equal(r.data.items[0].id,'1');assert.equal(r.data.packageId,'1');
});
test('read-tool adapter itself denies unauthorized finance and unknown argument fields',async()=>{
  const {adapter}=setup();await assert.rejects(adapter.snapshot(read=>read.execute(user,'get_finance',{last_n_days:1})),{code:'ASSISTANT_FORBIDDEN'});
  await assert.rejects(adapter.snapshot(read=>read.execute(user,'get_my_session',{userId:'2'})),{code:'INVALID_ARGUMENTS'});
});
test('outside-domain generic words do not retrieve unrelated static knowledge',async()=>{
  const {adapter}=setup();const r=await adapter.snapshot(read=>read.execute(user,'search_knowledge',{query:'Thời tiết hôm nay'}));assert.equal(r.code,'KNOWLEDGE_NOT_FOUND');assert.deepEqual(r.cards,[]);
});

test('named menu items resolve to backend IDs and an unknown name cannot silently become a cheaper drink',async()=>{
  const {adapter}=setup();
  const r=await adapter.snapshot(read=>read.execute(user,'plan_budget',{people:2,hours:1,budget_vnd:50000,food:false,drink:true,requested_items:[{name:'Synthetic water',quantity:2}],adjacent:false}));
  assert.equal(r.data.totalVnd,34000);assert.equal(r.data.items[0].id,'1');assert.equal(r.data.items[0].quantity,2);
  await assert.rejects(adapter.snapshot(read=>read.execute(user,'plan_budget',{people:2,hours:1,budget_vnd:50000,food:false,drink:true,requested_items:[{name:'Unlisted water',quantity:2}],adjacent:false})),{code:'PRODUCT_NAME_UNVERIFIED'});
});
