import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {stat} from 'node:fs/promises';
import {io} from 'socket.io-client';
import {readConfig} from '../src/config.js';
import {createPool} from '../src/db/pool.js';
import {createNetControlServer} from '../src/server.js';
import {regressionAccounts} from './helpers/accounts.js';
import {createAuth,tokenHash} from '../src/auth.js';
import {orderQrFor} from '../src/vietqr.js';
import {dayRange} from '../src/orders.js';

async function eventually(check){for(let i=0;i<250;i++){if(await check())return;await delay(20);}assert.fail('Condition not reached');}
test('Orders QR uses a separate reference and DEMO never creates a bank image',()=>{
 assert.equal(orderQrFor({paymentMode:'demo'}),null);
 const data={paymentMode:'live',bankBin:'970416',accountNumber:'TESTACCOUNT',accountName:'TEST RECEIVER',totalVnd:45000,paymentReference:'NCORD'+'B'.repeat(20)};
 const url=new URL(orderQrFor(data));assert.equal(url.searchParams.get('amount'),'45000');assert.equal(url.searchParams.get('addInfo'),data.paymentReference);assert.equal(url.pathname,'/image/970416-TESTACCOUNT-compact2.svg');
 assert.throws(()=>orderQrFor({...data,paymentReference:'NCEXT'+'B'.repeat(20)}));assert.throws(()=>orderQrFor({...data,totalVnd:0}));
 assert.throws(()=>dayRange('2090-02-30'));assert.equal(dayRange('2090-02-10').end-dayRange('2090-02-10').start,86400000);
});

test('Phase 7.1 — manual order payments, audit and aggregates on MariaDB', {timeout:90000},async t=>{
 const config=readConfig(),pool=createPool(config),prefix='qp_'+randomBytes(5).toString('hex');
 const machines=[1,2,3].map(i=>prefix+'-'+i),sockets=[],events=new Map(),products=[];
 let accounts,other,adminId,server,port,admin,admin2,a,a2,b,guest,destination,session,cash,bank,legacy;
 let failEvent=false,failCommit=false,slowEvent=false,payment={mode:'demo',message:'DEMO test — no real transfer'};
 const observed={query:pool.query.bind(pool),execute:pool.execute.bind(pool),async getConnection(){const c=await pool.getConnection();return new Proxy(c,{get(target,property){
  if(property==='execute')return async(sql,args)=>{if(failEvent&&sql.startsWith('INSERT INTO order_payment_events')){failEvent=false;throw Error('Test-only audit failure');}const result=await target.execute(sql,args);if(slowEvent&&sql.startsWith('INSERT INTO order_payment_events')){slowEvent=false;await delay(350);}return result;};
  if(property==='commit')return async()=>{if(failCommit){failCommit=false;throw Error('Test-only commit failure');}return target.commit();};
  return typeof target[property]==='function'?target[property].bind(target):target[property];
 }});}};
 async function request(path,token=accounts.adminToken){const r=await fetch(`http://127.0.0.1:${port}${path}`,{headers:token?{Authorization:`Bearer ${token}`}:{}});return{status:r.status,body:await r.json()};}
 async function open(auth){const s=io(`http://127.0.0.1:${port}`,{auth,autoConnect:false,forceNew:true,reconnectionDelay:100,reconnectionDelayMax:200});sockets.push(s);events.set(s,[]);s.on('order:changed',e=>events.get(s).push(e));const ready=new Promise((resolve,reject)=>{s.once('connect',resolve);s.once('connect_error',reject);});s.connect();await ready;return s;}
 const emit=(socket,event,payload)=>socket.timeout(5000).emitWithAck(event,payload);
 const client=(machineId,index)=>open({role:'client',machineId,...(index===undefined?{}:{token:accounts.customerTokens[index]})});
 const make=(method='cash',socket=a,extra={})=>emit(socket,'order:create',{requestId:randomUUID(),items:[{productId:products[0],quantity:2},{productId:products[1],quantity:1}],paymentMethod:method,...extra});
 const confirm=(order,socket=admin,extra={})=>emit(socket,'order:confirm-payment',{orderId:order.orderId,paymentMethod:order.paymentMethod||'cash',paymentChecked:true,...extra});
 const report=(order,socket=a)=>emit(socket,'order:report-transfer',{orderId:order.orderId});
 const update=(order,status,socket=admin)=>emit(socket,'order:update',{orderId:order.orderId,expectedStatus:order.status,status,...(status==='cancelled'?{reason:'QA cancellation, no refund'}:{})});
 const read=async (order,token=accounts.adminToken)=>(await request('/api/orders/'+order.orderId,token)).body.order;
 const auditCount=async order=>{const [[r]]=await pool.execute("SELECT COUNT(*) AS n FROM order_payment_events WHERE order_id=? AND event_type='payment_confirmed'",[order.orderId]);return r.n;};
 async function restart(){if(server)await server.close();server=await createNetControlServer({pool:observed,config,paymentConfig:payment});await server.listen(port||0);port=server.httpServer.address().port;await eventually(()=>sockets.filter(s=>s.active).every(s=>s.connected));}
 async function insert(total,status='pending',paymentStatus='unpaid',method=null,date=Date.now()){
  const [r]=await pool.execute('INSERT INTO orders (customer_user_id,session_id,machine_at_order,request_id,total_vnd,status,created_at,updated_at,cancellation_reason,payment_method,payment_status,paid_at,payment_confirmed_by,transfer_reported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[accounts.customers[0].userId,session.sessionId,machines[0],randomUUID(),total,status,date,date,status==='cancelled'?'QA cancelled':null,method,paymentStatus,paymentStatus==='paid'?date:null,paymentStatus==='paid'?adminId:null,paymentStatus==='pending_confirmation'?date:null]);
  await pool.execute('INSERT INTO order_items (order_id,product_id,quantity,product_name,unit_price_vnd,line_total_vnd) VALUES (?,?,1,?,?,?)',[String(r.insertId),products[0],'QA snapshot',total,total]);
  return {orderId:String(r.insertId),paymentMethod:method,status};
 }
 try{
  accounts=await regressionAccounts(pool);other=await regressionAccounts(pool,0);adminId=(await(await createAuth(pool)).authenticate(accounts.adminToken)).userId;
  for(const id of machines)await pool.execute('INSERT INTO machines (machine_id,display_name) VALUES (?,?)',[id,'Phase 7.1 QA']);
  for(const [i,category] of [[0,'food'],[1,'drink']]){const [r]=await pool.execute('INSERT INTO products (name,price_vnd,category,image_path,display_order) VALUES (?,?,?,?,?)',[prefix+'_'+i,i?15000:10000,category,null,i+1]);products.push(String(r.insertId));}
  server=await createNetControlServer({pool:observed,config,paymentConfig:payment});({port}=await server.listen(0));
  admin=await open({role:'admin',token:accounts.adminToken});admin2=await open({role:'admin',token:other.adminToken});a=await client(machines[0],0);a2=await client(machines[0],0);b=await client(machines[1],1);guest=await client(machines[2]);
  session=(await emit(admin,'session:start',{machineId:machines[0],userId:accounts.customers[0].userId,packageId:accounts.packages[30]})).session;
  await t.test('Menu metadata/local assets/search/category; old endpoint remains compatible',async()=>{
   const menu=await request('/api/products?view=menu&includeUnavailable=true');assert.equal(menu.status,200);assert(menu.body.products.length>=13);
   for(const p of menu.body.products.filter(p=>p.imagePath)){assert.match(p.imagePath,/^\/menu\/[a-z-]+\.svg$/);assert((await stat(new URL('../../frontend/public'+p.imagePath,import.meta.url))).size<5000);}
   const filtered=(await request('/api/products?view=menu&category=food&q='+prefix)).body.products;assert.equal(filtered.length,1);assert.equal(filtered[0].productId,products[0]);
   await pool.execute('UPDATE products SET enabled=FALSE WHERE product_id=?',[products[0]]);
   assert(!(await request('/api/products')).body.products.some(p=>p.productId===products[0]));
   assert((await request('/api/products?view=menu&includeUnavailable=true&q='+prefix)).body.products.some(p=>p.productId===products[0]&&!p.enabled));
   await pool.execute('UPDATE products SET enabled=TRUE WHERE product_id=?',[products[0]]);
   assert.equal((await request('/api/products?view=menu&cursor=bad')).status,400);
  });
  await t.test('Cash create is unpaid and preserves session deadline/package',async()=>{
   const r=await make();assert(r.ok);cash=r.order;assert.equal(cash.paymentMethod,'cash');assert.equal(cash.paymentStatus,'unpaid');assert.equal(cash.paidAt,null);assert.equal(cash.totalVnd,35000);assert.equal(cash.paymentEvents.length,0);
   const [[s]]=await pool.execute('SELECT expires_at,price_vnd FROM sessions WHERE session_id=?',[session.sessionId]);assert.equal(s.expires_at,session.expiresAt);assert.equal(s.price_vnd,session.priceVnd);
  });
  await t.test('Delivered does not imply paid',async()=>{cash=(await update(cash,'accepted')).order;cash=(await update(cash,'delivered')).order;assert.equal(cash.status,'delivered');assert.equal(cash.paymentStatus,'unpaid');});
  await t.test('Customer/guest cannot confirm; B cannot report/read A',async()=>{
   assert.equal((await confirm(cash,a)).code,'FORBIDDEN');assert.equal((await confirm(cash,guest)).code,'UNAUTHENTICATED');
   assert.equal((await report(cash,b)).code,'ORDER_NOT_FOUND');assert.equal((await request('/api/orders/'+cash.orderId,accounts.customerTokens[1])).status,404);
   assert.equal((await request('/api/admin/orders/summary',accounts.customerTokens[1])).status,403);
   assert.equal((await confirm(cash,admin,{paymentChecked:false})).code,'PAYMENT_UNCHECKED');assert.equal((await confirm(cash,admin,{paymentMethod:'bank_transfer'})).code,'PAYMENT_METHOD_CHANGED');
  });
  await t.test('Cash manual confirmation records one ledger, actor and timestamp',async()=>{
   cash=(await confirm(cash)).order;assert.equal(cash.paymentStatus,'paid');assert.equal(cash.status,'delivered');assert(cash.paidAt);assert.equal(cash.paymentConfirmedBy,adminId);assert.equal(await auditCount(cash),1);
   await eventually(()=>events.get(a).some(e=>e.orderId===cash.orderId));assert(!events.get(b).some(e=>e.orderId===cash.orderId));
  });
  await t.test('Concurrent/repeated confirmation does not collect twice or alter paidAt',async()=>{
   const results=await Promise.all([confirm(cash),confirm(cash,admin2)]);assert(results.every(r=>r.ok));assert(results.every(r=>r.order.paidAt===cash.paidAt));assert.equal(await auditCount(cash),1);
  });
  await t.test('Bank DEMO unpaid has distinct order memo and no bank image',async()=>{
   bank=(await make('bank_transfer')).order;assert.equal(bank.paymentStatus,'unpaid');assert.equal(bank.paymentMode,'demo');assert.equal(bank.qrUrl,null);assert.match(bank.paymentReference,/^NCORD[A-F0-9]{20}$/);assert.equal(bank.accountNumber,null);
  });
  await t.test('Customer report is pending only, idempotent under two sockets',async()=>{
   const r=await Promise.all([report(bank),report(bank,a2)]);assert(r.every(x=>x.ok));bank=r[0].order;assert.equal(bank.paymentStatus,'pending_confirmation');assert.equal(bank.paidAt,null);assert.equal(bank.paymentEvents.length,1);
  });
  await t.test('Two distinct Admins confirm bank transfer safely',async()=>{
   const r=await Promise.all([confirm(bank),confirm(bank,admin2)]);assert(r.every(x=>x.ok));bank=r[0].order;assert.equal(bank.paymentStatus,'paid');assert.equal(await auditCount(bank),1);assert.equal(bank.paymentEvents.length,2);
  });
  await t.test('Cancelled unpaid cannot collect; paid cancellation retains collection without refund',async()=>{
   const one=(await make()).order;const cancelled=(await update(one,'cancelled')).order;assert.equal((await confirm(cancelled)).code,'ORDER_CANCELLED');assert.equal(cancelled.paymentStatus,'unpaid');
   const two=(await make()).order;const results=await Promise.all([confirm(two),update(two,'cancelled')]);const saved=await read(two);assert.equal(saved.status,'cancelled');assert(['paid','unpaid'].includes(saved.paymentStatus));assert.equal(await auditCount(two),saved.paymentStatus==='paid'?1:0);assert(results.some(r=>r.ok));
  });
  await t.test('Audit INSERT/commit failure rolls back payment and emits nothing',async()=>{
   const row=(await make()).order;const before=events.get(a).length;failEvent=true;assert.equal((await confirm(row)).code,'DATABASE_UNAVAILABLE');assert.equal((await read(row)).paymentStatus,'unpaid');assert.equal(await auditCount(row),0);assert.equal(events.get(a).length,before);
   failCommit=true;assert.equal((await confirm(row)).code,'DATABASE_UNAVAILABLE');assert.equal((await read(row)).paidAt,null);assert.equal(await auditCount(row),0);
   assert.equal((await confirm(row)).ok,true);
  });
  await t.test('Lost response after commit: retry same order keeps one collection',async()=>{
   const row=(await make()).order;admin.emit('order:confirm-payment',{orderId:row.orderId,paymentMethod:'cash',paymentChecked:true},()=>{});
   await eventually(async()=>((await read(row)).paymentStatus==='paid'));const saved=await read(row);assert.equal((await confirm(row)).order.paidAt,saved.paidAt);assert.equal(await auditCount(row),1);
  });
  await t.test('Legacy rows remain unknown/unpaid until an explicit Admin choice',async()=>{
   legacy=await insert(14500);const row=await read(legacy);assert.equal(row.paymentMethod,null);assert.equal(row.paymentStatus,'unpaid');assert.equal(row.items[0].unitPriceVnd,14500);
   assert.equal((await confirm(legacy,admin,{paymentMethod:''})).code,'PAYMENT_UNCHECKED');const paid=(await confirm(legacy)).order;assert.equal(paid.paymentMethod,'cash');assert.equal(paid.totalVnd,14500);
  });
  await t.test('Aggregates span more than 50 rows, exclude cancelled debt, preserve cancelled received money',async()=>{
   const start=dayRange('2090-02-10').start+3600000;
   for(let i=0;i<61;i++)await insert(10000,i===31?'delivered':'pending',i<30?'paid':i<50?'unpaid':i<60?'pending_confirmation':'unpaid',i<50?'cash':i<60?'bank_transfer':null,start+i);
   await insert(50000,'cancelled','unpaid','cash',start+80);await insert(20000,'cancelled','paid','cash',start+81);
   const summary=(await request('/api/admin/orders/summary?date=2090-02-10')).body;assert.equal(summary.orderCount,63);assert.equal(summary.validVnd,610000);assert.equal(summary.receivedVnd,320000);assert.equal(summary.outstandingVnd,310000);assert.equal(summary.pendingTransfers,10);assert.equal(summary.cancelledPaidVnd,20000);
   const page=(await request('/api/orders?date=2090-02-10')).body;assert.equal(page.orders.length,50);assert(page.nextBefore);
   assert.equal((await request('/api/admin/orders/summary?date=2090-02-30')).status,400);
  });
  await t.test('Server filters retain ownership and distinguish delivered/unpaid/method',async()=>{
   const rows=(await request('/api/orders?date=2090-02-10&status=delivered&paymentStatus=unpaid&paymentMethod=cash')).body.orders;assert.equal(rows.length,1);
   assert.equal((await request('/api/orders?date=2090-02-10&paymentMethod=unknown')).body.orders.length,1);
   assert.equal((await request('/api/orders?date=2090-02-10',accounts.customerTokens[1])).body.orders.length,0);
   assert.equal((await request('/api/orders?paymentStatus=invalid')).status,400);
  });
  await t.test('DB CHECK/unique prevents malformed paid state and repeated audit entries',async()=>{
   await assert.rejects(pool.execute("UPDATE orders SET payment_status='unpaid' WHERE order_id=?",[cash.orderId]),e=>e.errno===4025);
   await assert.rejects(pool.execute("INSERT INTO order_payment_events (order_id,actor_user_id,event_type,payment_method,amount_vnd,occurred_at) VALUES (?,?,'payment_confirmed','cash',35000,?)",[cash.orderId,adminId,Date.now()]),e=>e.code==='ER_DUP_ENTRY');
  });
  await t.test('Handoff changes current machine, never order owner/payment/snapshot',async()=>{
   destination=await client(machines[2],0);const before=await read(bank);const moved=await emit(admin,'session:transfer',{sessionId:session.sessionId,fromMachineId:machines[0],toMachineId:machines[2]});assert(moved.ok);assert.equal(moved.session.expiresAt,session.expiresAt);const saved=await read(bank);assert.equal(saved.machineAtOrder,machines[0]);assert.equal(saved.currentMachineId,machines[2]);for(const key of ['customerId','totalVnd','paidAt','paymentStatus','paymentReference'])assert.equal(saved[key],before[key]);
  });
  await t.test('Restart/reconnect retains payment history, no duplicated order listener',async()=>{
   const before=await read(bank);await restart();assert.deepEqual(await read(bank),before);const received=events.get(admin).length;const row=(await make('cash',destination)).order;await eventually(()=>events.get(admin).length===received+1);assert(row);
  });
  await t.test('Synthetic LIVE order QR has fixed recipient/amount/memo snapshot, never calls provider',async()=>{
   payment={mode:'live',bankBin:'970416',bankName:'Synthetic bank',accountNumber:'TESTACCOUNT',accountName:'TEST RECEIVER'};await restart();
   const row=(await make('bank_transfer',destination)).order;const url=new URL(row.qrUrl);assert.equal(url.searchParams.get('amount'),'35000');assert.equal(url.searchParams.get('addInfo'),row.paymentReference);assert.equal(row.accountNumber,'TESTACCOUNT');
   payment={mode:'demo'};await restart();assert.equal((await read(row)).qrUrl,row.qrUrl);assert.equal((await read(row)).accountNumber,'TESTACCOUNT');
  });
  await t.test('Admin token expiry during transaction rolls back collection',async()=>{
   const row=(await make('cash',destination)).order;await pool.execute('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?',[Date.now()+200,tokenHash(accounts.adminToken)]);slowEvent=true;
   assert.equal((await confirm(row)).code,'UNAUTHENTICATED');const saved=await read(row,other.adminToken);assert.equal(saved.paymentStatus,'unpaid');assert.equal(await auditCount(row),0);
  });
 }finally{
  for(const s of sockets)s.disconnect();if(server)await server.close();
  if(accounts){for(const user of accounts.customers){await pool.execute('DELETE e FROM order_payment_events e JOIN orders o ON o.order_id=e.order_id WHERE o.customer_user_id=?',[user.userId]);await pool.execute('DELETE i FROM order_items i JOIN orders o ON o.order_id=i.order_id WHERE o.customer_user_id=?',[user.userId]);await pool.execute('DELETE FROM orders WHERE customer_user_id=?',[user.userId]);}}
  for(const id of machines)await pool.execute('DELETE FROM session_transfers WHERE from_machine_id=? OR to_machine_id=?',[id,id]);
  for(const id of machines)await pool.execute('DELETE FROM sessions WHERE machine_id=?',[id]);
  for(const id of machines)await pool.execute('DELETE FROM machines WHERE machine_id=?',[id]);
  for(const id of products)await pool.execute('DELETE FROM products WHERE product_id=?',[id]);
  if(accounts)await accounts.cleanup(pool);if(other)await other.cleanup(pool);await pool.end();
 }
});
