// Isolated reporting tests. Fake pool only; no netcontrol_db import or writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { analyticsRange,analyticsResponse,loadAnalytics,registerAnalytics } from '../src/analytics.js';
import { createAuth,AccessError,tokenHash } from '../src/auth.js';
const DAY=86400000,OFFSET=25200000,now=Date.parse('2026-11-08T10:00:00Z');

test('Analytics defaults to seven Vietnamese dates and a half-open UTC+7 boundary',()=>{
  const range=analyticsRange({},now);assert.equal(range.from,'2026-11-02');assert.equal(range.to,'2026-11-08');assert.equal(range.days,7);
  assert.equal(range.start,Date.parse('2026-11-01T17:00:00Z'));assert.equal(range.end,Date.parse('2026-11-08T17:00:00Z'));
  assert.equal(analyticsRange({from:'2026-10-10',to:'2026-11-08'},now).days,30);
});
test('Analytics rejects reversed/overlong/invalid dates and query injection before querying',()=>{
  for(const query of [{from:'2026-11-09',to:'2026-11-08'},{from:'2026-10-09',to:'2026-11-08'},{to:'2026-02-30'},{from:"2026-11-01' OR 1=1 --"},{to:['2026-11-08']}])assert.throws(()=>analyticsRange(query,now),AccessError);
});
test('Missing days are genuine zero cohorts; unsupported session collections remain null',()=>{
  const range=analyticsRange({from:'2026-11-07',to:'2026-11-08'},now),result=analyticsResponse([],range,now);
  assert.equal(result.days.length,2);assert.equal(result.days[0].date,'2026-11-07');assert.equal(result.totals.sessions.count,0);assert.equal(result.totals.sessions.confirmedVnd,null);
  assert.equal(result.capabilities.operatingExpenses,false);assert.equal(result.capabilities.bankVerification,'manual_only');
});
test('Daily and total aggregates preserve recorded, confirmed DEMO, legacy and cancelled-paid distinctions',()=>{
  const range=analyticsRange({from:'2026-11-07',to:'2026-11-08'},now),dayNo=Math.floor((range.start+OFFSET)/DAY);
  const result=analyticsResponse([{kind:'sessions',dayNo,count:'2',recordedVnd:'5000',confirmedVnd:null,unknownCount:'1'},{kind:'renewals',dayNo,count:2,recordedVnd:15000,confirmedVnd:10000,demoConfirmedVnd:10000,unknownCount:1},{kind:'food',dayNo:dayNo+1,count:3,recordedVnd:12000,confirmedVnd:18000,cancelledPaidVnd:6000,demoConfirmedVnd:18000,unknownCount:1}],range,now);
  assert.equal(result.days[1].date,'2026-11-08');assert.equal(result.totals.sessions.unknownCount,1);assert.equal(result.totals.sessions.confirmedVnd,null);
  assert.equal(result.totals.renewals.demoConfirmedVnd,10000);assert.equal(result.totals.food.recordedVnd,12000);assert.equal(result.totals.food.confirmedVnd,18000);assert.equal(result.totals.food.cancelledPaidVnd,6000);
  assert.match(result.definitions.confirmed,/không phải dòng tiền/);
});
test('Reporting performs one bounded SELECT, groups UTC+7 and retains Finance cohort SQL predicates',async()=>{
  let calls=0;
  const pool={execute:async(sql,args)=>{calls++;assert.match(sql,/^\s*SELECT/);assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|ALTER|CREATE)\b/i);assert.match(sql,/FLOOR\(\(started_at\+25200000\)\/86400000\)/);assert.match(sql,/status='pending' AND expires_at>\?/);assert.match(sql,/status<>'cancelled'/);assert.match(sql,/status='cancelled' AND payment_status='paid'/);assert.match(sql,/price_vnd IS NULL/);assert.equal(args.length,7);assert.equal(args[2],now);return [[]];}};
  const data=await loadAnalytics(pool,{from:'2026-11-02',to:'2026-11-08'},now);assert.equal(calls,1);assert.equal(data.days.length,7);
  await assert.rejects(loadAnalytics(pool,{from:'2026-01-01',to:'2026-11-08'},now));assert.equal(calls,1);
});
test('Reporting authorization uses the real auth middleware; only Admin reaches the read-only aggregate',async()=>{
  const tokens={admin:'a'.repeat(43),customer:'c'.repeat(43)};let queries=0,fail=false;
  const pool={execute:async(sql,args)=>{
    if(sql.includes('FROM auth_sessions')){const role=Object.keys(tokens).find(key=>tokenHash(tokens[key])===args[0]);return [role?[{userId:'fixture',username:'fixture',role,expiresAt:Date.now()+DAY}]:[]];}
    queries++;if(fail)throw new Error('injected DB failure');return [[]];
  }};
  const auth=await createAuth(pool),app=express();registerAnalytics(app,pool,auth);
  app.use((error,_req,res,_next)=>res.status(error instanceof AccessError?error.status:503).json({code:error.code||'REQUEST_FAILED'}));
  const server=createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const url=`http://127.0.0.1:${server.address().port}/api/admin/analytics`;
    const get=token=>fetch(url,{headers:token?{authorization:`Bearer ${token}`}:{}});
    assert.equal((await get()).status,401);assert.equal((await get(tokens.customer)).status,403);assert.equal(queries,0);
    const admin=await get(tokens.admin);assert.equal(admin.status,200);assert.equal((await admin.json()).range.days,7);assert.equal(queries,1);
    const invalid=await fetch(url+'?from=2026-01-01&to=2026-11-08',{headers:{authorization:`Bearer ${tokens.admin}`}});assert.equal(invalid.status,400);assert.equal(queries,1);
    fail=true;const error=await get(tokens.admin);assert.equal(error.status,503);assert.equal((await error.json()).code,'REQUEST_FAILED');
  }finally{await new Promise(resolve=>server.close(resolve));}
});
