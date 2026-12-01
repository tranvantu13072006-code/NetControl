import test from 'node:test';
import assert from 'node:assert/strict';
import {readPublicCatalog} from '../src/publicCatalog.js';
import {publicCatalogPolicy} from '../src/publicCatalogPolicy.js';
test('anonymous catalog is closed until selection is approved',async()=>{const r=await readPublicCatalog({getConnection(){throw Error('No DB read needed');}},{approvedBy:null,packages:[],products:[]});assert.equal(r.available,false);});
test('public catalog selects exact approved records and returns only advertised fields, never all enabled or QA',async()=>{
  const sql=[];const db={query:async q=>sql.push(q),beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},execute:async(q,args)=>{sql.push(q);assert.deepEqual(args,['Gói 30 phút']);return [[{name:'Gói 30 phút',durationMinutes:30,priceVnd:5000,packageId:99,internalCost:400,notes:'SECRET'},{name:'qa_30',durationMinutes:30,priceVnd:1}]];}};
  const r=await readPublicCatalog({getConnection:async()=>db},{approvedBy:'fixture owner',approvedAt:'2026-11-30',packages:[{name:'Gói 30 phút',durationMinutes:30},{name:'qa_30',durationMinutes:30}],products:[]});assert.equal(r.packages.length,1);assert.deepEqual(r.packages[0],{name:'Gói 30 phút',durationMinutes:30,priceVnd:5000});assert.doesNotMatch(JSON.stringify(r),/packageId|internalCost|SECRET|qa_30/);assert(sql.includes('SET TRANSACTION READ ONLY'));
});
test('owner-approved board publishes only the three selected packages and water',async()=>{
  const queries=[];
  const db={query:async q=>queries.push(q),beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},execute:async(q,args)=>{
    if(q.includes('time_packages')){assert.deepEqual(args,['Gói 30 phút','Gói 60 phút','Gói 120 phút']);return [[{name:'Gói 30 phút',durationMinutes:30,priceVnd:5000},{name:'Gói 60 phút',durationMinutes:60,priceVnd:10000},{name:'Gói 120 phút',durationMinutes:120,priceVnd:20000},{name:'qa_30',durationMinutes:30,priceVnd:3000}]];}
    assert.deepEqual(args,['Nước suối']);return [[{name:'Nước suối',priceVnd:10000,category:'drink'},{name:'Sting',priceVnd:15000,category:'drink'}]];
  }};
  const result=await readPublicCatalog({getConnection:async()=>db},publicCatalogPolicy,()=>123);
  assert.equal(result.available,true);assert.deepEqual(result.packages.map(p=>p.name),['Gói 30 phút','Gói 60 phút','Gói 120 phút']);
  assert.deepEqual(result.products.map(p=>p.name),['Nước suối']);assert.doesNotMatch(JSON.stringify(result),/qa_30|Sting/);assert(queries.includes('SET TRANSACTION READ ONLY'));
});
