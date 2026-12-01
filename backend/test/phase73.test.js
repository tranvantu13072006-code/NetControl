import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {io} from 'socket.io-client';
import {readConfig} from '../src/config.js';
import {createPool} from '../src/db/pool.js';
import {createNetControlServer} from '../src/server.js';
import {regressionAccounts} from './helpers/accounts.js';
import {createAuth} from '../src/auth.js';
import {qrFor} from '../src/vietqr.js';
import {dayRange} from '../src/orders.js';

test('Cash renewals never generate a bank QR, including LIVE mode',()=>{
 assert.equal(qrFor({paymentMode:'live',paymentMethod:'cash'}),null);
 assert.equal(qrFor({paymentMode:'demo',paymentMethod:'cash'}),null);
});
test('Phase 7.3 — renewal methods, privacy filters and full finance cohorts',{timeout:90000},async t=>{
 const config=readConfig(),pool=createPool(config),prefix='q73_'+randomBytes(5).toString('hex'),machines=[prefix+'-1',prefix+'-2'];
 let accounts,other,server,port,admin,admin2,a,b,productId,session,cash,failCommit=false,payment={mode:'demo',message:'QA DEMO — no real transaction'};
 const sockets=[];
 const observed={query:pool.query.bind(pool),execute:pool.execute.bind(pool),async getConnection(){const c=await pool.getConnection();return new Proxy(c,{get(target,key){if(key==='commit')return async()=>{if(failCommit){failCommit=false;throw Error('QA commit failure');}return target.commit();};return typeof target[key]==='function'?target[key].bind(target):target[key];}});}};
 async function request(path,token=accounts.adminToken){const r=await fetch(`http://127.0.0.1:${port}${path}`,{headers:token?{Authorization:`Bearer ${token}`}:{}});return{status:r.status,body:await r.json()};}
 async function open(auth){const s=io(`http://127.0.0.1:${port}`,{auth,autoConnect:false,forceNew:true,reconnectionDelay:100,reconnectionDelayMax:200});sockets.push(s);const ready=new Promise((resolve,reject)=>{s.once('connect',resolve);s.once('connect_error',reject);});s.connect();await ready;return s;}
 const emit=(s,event,payload)=>s.timeout(5000).emitWithAck(event,payload);
 const create=(method='cash',extra={})=>emit(a,'extension:create',{packageId:accounts.packages[30],requestId:randomUUID(),paymentMethod:method,...extra});
 const confirm=(row,s=admin,extra={})=>emit(s,'extension:confirm',{extensionId:row.extensionId,paymentChecked:true,...extra});
 const dbSession=async()=>(await pool.execute('SELECT * FROM sessions WHERE session_id=?',[session.sessionId]))[0][0];
 const read=async row=>(await request('/api/extensions/'+row.extensionId)).body.extension;
 async function restart(){await server.close();server=await createNetControlServer({pool:observed,config,paymentConfig:payment});await server.listen(port);for(let n=0;n<250&&!sockets.every(s=>s.connected);n++)await delay(20);assert(sockets.every(s=>s.connected));}
 try{
  accounts=await regressionAccounts(pool,2);other=await regressionAccounts(pool,0);
  for(const id of machines)await pool.execute('INSERT INTO machines (machine_id,display_name) VALUES (?,?)',[id,'Phase 7.3 QA']);
  const [product]=await pool.execute("INSERT INTO products (name,price_vnd,category) VALUES (?,10000,'food')",[prefix]);productId=String(product.insertId);
  server=await createNetControlServer({pool:observed,config,paymentConfig:payment});({port}=await server.listen(0));
  admin=await open({role:'admin',token:accounts.adminToken});admin2=await open({role:'admin',token:other.adminToken});a=await open({role:'client',machineId:machines[0],token:accounts.customerTokens[0]});b=await open({role:'client',machineId:machines[1],token:accounts.customerTokens[1]});
  session=(await emit(admin,'session:start',{machineId:machines[0],userId:accounts.customers[0].userId,packageId:accounts.packages[30]})).session;
  await t.test('Cash creates pending snapshot with Server price; invalid methods/extra amounts rejected',async()=>{
   const before=await dbSession();cash=(await create()).extension;assert(cash);assert.equal(cash.paymentMethod,'cash');assert.equal(cash.status,'pending');assert.equal(cash.amountVnd,3000);assert.equal(cash.qrUrl,null);assert.equal(cash.accountNumber,null);assert.equal((await dbSession()).expires_at,before.expires_at);
   assert.equal((await create('wallet')).code,'INVALID_PAYMENT_METHOD');assert.equal((await create('cash',{amountVnd:1})).code,'INVALID_PAYLOAD');
  });
  await t.test('Same UUID/method retries safely; method conflict cannot create a second renewal',async()=>{
   const payload={requestId:randomUUID(),paymentMethod:'cash'};const first=(await create('cash',payload)).extension;const second=(await create('cash',payload)).extension;assert.equal(first.extensionId,second.extensionId);
   assert.equal((await create('bank_transfer',{...payload,paymentMethod:'bank_transfer'})).code,'REQUEST_CONFLICT');
  });
  await t.test('Customer cannot confirm, unchecked Admin cannot confirm and B cannot view A renewal',async()=>{
   assert.equal((await confirm(cash,a)).code,'FORBIDDEN');assert.equal((await confirm(cash,admin,{paymentChecked:false})).code,'PAYMENT_UNCHECKED');assert.equal((await request('/api/extensions/'+cash.extensionId,accounts.customerTokens[1])).status,404);
  });
  await t.test('Concurrent cash confirmations add exactly once with stable ledger',async()=>{
   const before=await dbSession(),replies=await Promise.all([confirm(cash),confirm(cash,admin2)]);assert(replies.every(r=>r.ok));assert.equal(replies[0].extension.appliedAt,replies[1].extension.appliedAt);assert.equal((await dbSession()).expires_at,before.expires_at+1800000);assert.equal((await read(cash)).paymentMethod,'cash');
  });
  await t.test('Commit failure rolls back cash deadline and status, then retry succeeds',async()=>{
   const row=(await create()).extension,before=await dbSession();failCommit=true;assert.equal((await confirm(row)).ok,false);assert.equal((await read(row)).status,'pending');assert.equal((await dbSession()).expires_at,before.expires_at);assert.equal((await confirm(row)).ok,true);
  });
  await t.test('Old API omission remains bank transfer; legacy method remains unknown',async()=>{
   const payload={packageId:accounts.packages[30],requestId:randomUUID()},first=(await emit(a,'extension:create',payload)).extension;assert.equal(first.paymentMethod,'bank_transfer');await pool.execute('UPDATE session_extensions SET payment_method=NULL WHERE extension_id=?',[first.extensionId]);const retried=await emit(a,'extension:create',payload);assert(retried.ok);assert.equal(retried.extension.paymentMethod,null);
  });
  await t.test('Customer filter keeps ownership, rejects invalid IDs and works for Admin',async()=>{
   await emit(admin,'session:start',{machineId:machines[1],userId:accounts.customers[1].userId,packageId:accounts.packages[30]});
   const orderPayload=()=>({requestId:randomUUID(),paymentMethod:'cash',items:[{productId,quantity:1}]});assert((await emit(a,'order:create',orderPayload())).ok);assert((await emit(b,'order:create',orderPayload())).ok);
   const filtered=await request('/api/orders?customerId='+accounts.customers[1].userId);assert(filtered.body.orders.length);assert(filtered.body.orders.every(o=>o.customerId===accounts.customers[1].userId));assert.equal((await request('/api/orders?customerId='+accounts.customers[1].userId,accounts.customerTokens[0])).body.orders.length,0);assert.equal((await request('/api/orders?customerId=invalid')).status,400);
  });
  await t.test('Finance is Admin-only and validates date; empty cohort does not invent Session receipts',async()=>{
   assert.equal((await request('/api/admin/finance',null)).status,401);assert.equal((await request('/api/admin/finance',accounts.customerTokens[0])).status,403);assert.equal((await request('/api/admin/finance?date=2091-02-30')).status,400);
   const data=(await request('/api/admin/finance?date=2091-07-11')).body;assert.equal(data.sessions.confirmedVnd,null);assert.equal(data.sessionCollectionSupported,false);assert.equal(data.food.confirmedVnd,0);
  });
  await t.test('Finance aggregates over 50 records, separates charges/renewals/food and excludes cancelled debt',async()=>{
   const {start}=dayRange('2091-07-10'),stamp=start+3600000,adminId=(await(await createAuth(pool)).authenticate(accounts.adminToken)).userId;
   const [future]=await pool.execute("INSERT INTO sessions (machine_id,started_at,expires_at,status,ended_at,user_id,package_id,package_name,price_vnd) VALUES (?,?,?,'ended',?,?,?,?,?)",[machines[0],stamp,stamp+1800000,stamp+1000,accounts.customers[0].userId,accounts.packages[30],'QA historical package',9000]);
   for(let i=0;i<63;i++){const status=i===60||i===61?'cancelled':i===62?'delivered':'pending',paid=i<20||i===61,pending=i>=20&&i<40,total=i===61?20000:i===62?30000:10000,method=paid?'cash':pending?'bank_transfer':null;
    const [r]=await pool.execute('INSERT INTO orders (customer_user_id,session_id,machine_at_order,request_id,total_vnd,status,created_at,updated_at,cancellation_reason,payment_method,payment_status,paid_at,payment_confirmed_by,transfer_reported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[accounts.customers[0].userId,String(future.insertId),machines[0],randomUUID(),total,status,stamp,stamp,status==='cancelled'?'QA cancellation':null,method,paid?'paid':pending?'pending_confirmation':'unpaid',paid?stamp:null,paid?adminId:null,pending?stamp:null]);
    await pool.execute('INSERT INTO order_items (order_id,product_id,quantity,product_name,unit_price_vnd,line_total_vnd) VALUES (?,?,1,?,?,?)',[String(r.insertId),productId,'QA financial snapshot',total,total]);
   }
   for(const [status,amount] of [['pending',3000],['confirmed',5000],['cancelled',7000]])await pool.execute("INSERT INTO session_extensions (request_id,session_id,customer_user_id,package_id,package_name,duration_minutes,amount_vnd,transfer_reference,payment_mode,status,created_at,expires_at,confirmed_at,confirmed_by,applied_at,original_session_deadline,new_session_deadline,cancellation_reason) VALUES (?,?,?,?,?,30,?,?,'demo',?,?,?,?,?,?,?,?,?)",[randomUUID(),String(future.insertId),accounts.customers[0].userId,accounts.packages[30],'QA renewal',amount,'NCEXT'+randomBytes(10).toString('hex').toUpperCase(),status,stamp,stamp+900000,status==='confirmed'?stamp:null,status==='confirmed'?adminId:null,status==='confirmed'?stamp:null,status==='confirmed'?stamp+1800000:null,status==='confirmed'?stamp+3600000:null,status==='cancelled'?'QA cancelled':null]);
   const data=(await request('/api/admin/finance?date=2091-07-10')).body;assert.equal(data.sessions.recordedVnd,9000);assert.equal(data.sessions.confirmedVnd,null);assert.equal(data.food.count,63);assert.equal(data.food.recordedVnd,630000);assert.equal(data.food.confirmedVnd,220000);assert.equal(data.food.uncollectedVnd,430000);assert.equal(data.food.pendingCount,20);assert.equal(data.food.cancelledPaidVnd,20000);assert.equal(data.renewals.recordedVnd,8000);assert.equal(data.renewals.confirmedVnd,5000);assert.equal(data.renewals.pendingVnd,3000);assert.equal(data.renewals.demoConfirmedVnd,5000);assert.equal((await request('/api/orders?date=2091-07-10')).body.orders.length,50);
  });
  await t.test('Synthetic LIVE cash stores no bank recipient/QR; CHECK rejects recipient injection',async()=>{
   payment={mode:'live',bankBin:'970416',bankName:'TEST BANK',accountNumber:'TESTACCOUNT',accountName:'TEST RECEIVER'};await restart();const row=(await create('cash')).extension;assert.equal(row.paymentMode,'live');assert.equal(row.paymentMethod,'cash');assert.equal(row.accountNumber,null);assert.equal(row.qrUrl,null);await assert.rejects(pool.execute('UPDATE session_extensions SET account_number=? WHERE extension_id=?',['TESTACCOUNT',row.extensionId]));
  });
  await t.test('Restart/reconnect preserves cash ledger and deadline, one command listener',async()=>{
   const before=await dbSession(),saved=await read(cash);await restart();assert.equal((await dbSession()).expires_at,before.expires_at);assert.equal((await read(cash)).appliedAt,saved.appliedAt);assert.equal(server.io.sockets.sockets.size,sockets.length);assert([...server.io.sockets.sockets.values()].every(s=>s.listenerCount('extension:create')===1));
  });
 }finally{
  for(const s of sockets)s.disconnect();if(server)await server.close();
  if(accounts){const ids=accounts.customers.map(c=>c.userId),marks=ids.map(()=>'?').join(',');
   await pool.execute(`DELETE e FROM order_payment_events e JOIN orders o ON o.order_id=e.order_id WHERE o.customer_user_id IN (${marks})`,ids);
   await pool.execute(`DELETE i FROM order_items i JOIN orders o ON o.order_id=i.order_id WHERE o.customer_user_id IN (${marks})`,ids);
   await pool.execute(`DELETE FROM orders WHERE customer_user_id IN (${marks})`,ids);await pool.execute(`DELETE FROM session_extensions WHERE customer_user_id IN (${marks})`,ids);
   await pool.execute(`DELETE t FROM session_transfers t JOIN sessions s ON s.session_id=t.session_id WHERE s.user_id IN (${marks})`,ids);await pool.execute(`DELETE FROM sessions WHERE user_id IN (${marks})`,ids);
  }
  for(const id of machines)await pool.execute('DELETE FROM machines WHERE machine_id=?',[id]);if(productId)await pool.execute('DELETE FROM products WHERE product_id=?',[productId]);if(other)await other.cleanup();if(accounts)await accounts.cleanup();await pool.end();
 }
});
