import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { regressionAccounts } from './helpers/accounts.js';
import { createUser, createAuth, tokenHash } from '../src/auth.js';
import { loadPaymentConfig, qrFor } from '../src/vietqr.js';

test('VietQR — đúng Quick Link chính thức, DEMO rõ ràng và cấu hình lỗi không tạo QR', async () => {
  const demo = await loadPaymentConfig({}); assert.equal(demo.mode, 'demo'); assert.equal(qrFor({ paymentMode: 'demo' }), null);
  // Synthetic test fixture, never used to fetch an image or transfer money.
  const env = { PAYMENT_MODE: 'live', VIETQR_BANK_BIN: '970416', VIETQR_ACCOUNT_NUMBER: 'TESTACCOUNT', VIETQR_ACCOUNT_NAME: 'TEST RECEIVER' };
  const catalog = async () => ({ code: '00', data: [{ bin: '970416', name: 'Test bank catalog', transferSupported: 1 }] });
  const live = await loadPaymentConfig(env, catalog); assert.equal(live.mode, 'live');
  const reference = 'NCEXT' + 'A'.repeat(20);
  const url = new URL(qrFor({ paymentMode: 'live', ...live, amountVnd: 10000, transferReference: reference }));
  assert.equal(url.origin, 'https://img.vietqr.io'); assert.equal(url.pathname, '/image/970416-TESTACCOUNT-compact2.svg');
  assert.equal(url.searchParams.get('amount'), '10000'); assert.equal(url.searchParams.get('addInfo'), reference); assert.equal(url.searchParams.get('accountName'), 'TEST RECEIVER');
  for (const change of [{ VIETQR_BANK_BIN: 'bad' }, { VIETQR_ACCOUNT_NUMBER: '' }, { VIETQR_ACCOUNT_NAME: 'Tên sai' }, { PAYMENT_MODE: 'bad' }]) assert.equal((await loadPaymentConfig({ ...env, ...change }, catalog)).mode, 'error');
  assert.equal((await loadPaymentConfig(env, async () => ({code:'00',data:[]}))).mode, 'error');
  assert.equal((await loadPaymentConfig(env, async () => { throw new Error('Offline'); })).mode, 'error');
  assert.throws(() => qrFor({ paymentMode: 'live', ...live, amountVnd: 1, transferReference: 'fake memo' }), /INVALID_QR_SNAPSHOT/);
});

async function eventually(check) {
  for (let n = 0; n < 300; n++) { if (await check()) return; await delay(20); }
  assert.fail('Realtime condition not reached');
}
test('Phase 5B — gia hạn thủ công exactly-once trên MariaDB thật', { timeout: 90000 }, async t => {
  const config = readConfig(), prefix = `qe_${randomBytes(5).toString('hex')}`, machines = [1,2,3].map(n => `${prefix}-${n}`);
  const sockets = [], states = new Map(), events = new Map();
  let pool = createPool(config), server, port, accounts, secondAdmin, secondToken, admin, admin2, a, a2, b, guest, dest, session, extension;
  let failLedger = false, failCommit = false, failSnapshot = false, slowSnapshot = false, slowLedger = false;
  let payment = { mode: 'demo', message: 'DEMO — không chuyển tiền thật.' };
  const observed = () => ({ execute: pool.execute.bind(pool), async query(sql, args) {
    if (sql.includes('current_session') && failSnapshot) { failSnapshot = false; throw new Error('Test-only post-commit read failure'); }
    if (sql.includes('current_session') && slowSnapshot) { slowSnapshot = false; await delay(300); }
    return pool.query(sql, args);
  }, async getConnection() {
    const connection = await pool.getConnection();
    return new Proxy(connection, { get(target, property) {
      if (property === 'execute') return async (sql, args) => {
        if (sql.startsWith("UPDATE session_extensions SET status = 'confirmed'") && failLedger) { failLedger = false; throw new Error('Test-only ledger failure'); }
        const result = await target.execute(sql, args);
        if (sql.startsWith("UPDATE session_extensions SET status = 'confirmed'") && slowLedger) { slowLedger = false; await delay(450); }
        return result;
      };
      if (property === 'commit') return async () => { if (failCommit) { failCommit = false; throw new Error('Test-only commit failure'); } return target.commit(); };
      return typeof target[property] === 'function' ? target[property].bind(target) : target[property];
    } });
  } });
  const emit = (socket, event, payload) => socket.timeout(5000).emitWithAck(event, payload);
  const create = (socket = a, extra = {}) => emit(socket, 'extension:create', { packageId: accounts.packages[60], requestId: randomUUID(), ...extra });
  const confirm = (row = extension, socket = admin, extra = {}) => emit(socket, 'extension:confirm', { extensionId: row.extensionId, paymentChecked: true, ...extra });
  const current = (socket, machine) => states.get(socket)?.sessions[machine];
  async function request(path, token) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: response.status, body: await response.json() };
  }
  const own = (index = 0, suffix = '') => request(`/api/extensions${suffix}`, accounts.customerTokens[index]);
  const one = (row = extension, token = accounts.customerTokens[0]) => request(`/api/extensions/${row.extensionId}`, token);
  async function saved() { const [[row]] = await pool.execute('SELECT * FROM sessions WHERE session_id = ?', [session.sessionId]); return row; }
  async function count() { const [[row]] = await pool.execute('SELECT COUNT(*) AS n FROM session_extensions WHERE customer_user_id = ?', [accounts.customers[0].userId]); return row.n; }
  async function open(auth) {
    const socket = io(`http://127.0.0.1:${port}`, { auth, forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionDelayMax: 200 });
    sockets.push(socket); events.set(socket, []);
    socket.on('sessions:state', state => states.set(socket, state)); socket.on('extension:changed', event => events.get(socket).push(event));
    const ready = new Promise((resolve,reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    socket.connect(); await ready; await eventually(() => states.has(socket)); return socket;
  }
  const client = (machineId, index) => open({ role: 'client', machineId, ...(index === undefined ? {} : { token: accounts.customerTokens[index] }) });
  async function restart() {
    await server.close(); server = null; await pool.end(); pool = createPool(config); states.clear();
    server = await createNetControlServer({ pool: observed(), config, paymentConfig: payment }); await server.listen(port);
    await eventually(() => sockets.filter(socket => socket.active).every(socket => socket.connected && states.has(socket)));
  }
  async function start(machine = machines[0], index = 0) {
    const result = await emit(admin, 'session:start', { machineId: machine, userId: accounts.customers[index].userId, packageId: accounts.packages[30] }); assert.equal(result.ok,true); return result.session;
  }
  try {
    accounts = await regressionAccounts(pool);
    const password = randomBytes(24).toString('base64url');
    secondAdmin = await createUser(pool, { username: `${prefix}_admin2`, password }, 'admin');
    secondToken = (await (await createAuth(pool)).login({ username: secondAdmin.username, password })).token;
    for (const machine of machines) await pool.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [machine, 'Phase 5B fixture']);
    server = await createNetControlServer({ pool: observed(), config, paymentConfig: payment }); ({port} = await server.listen(0));
    admin = await open({ role:'admin', token:accounts.adminToken }); admin2 = await open({ role:'admin', token:secondToken });
    a = await client(machines[0],0); a2 = await client(machines[0],0); b = await client(machines[1],1); guest = await client(machines[2]);
    await t.test('Guest/no active/Admin bị chặn; payload giá/Customer/Session/máy/thời lượng giả bị chặn', async () => {
      assert.equal((await create(guest)).code, 'UNAUTHENTICATED'); guest = await client(machines[2]);
      assert.equal((await create(b)).code,'SESSION_INACTIVE'); assert.equal((await create(admin)).code,'FORBIDDEN');
      for (const extra of [{ amountVnd:1 }, { durationMinutes:1 }, { userId:'1' }, { customerId:'1' }, { sessionId:'1' }, { machineId:machines[0] }, { expiresAt:Date.now()+1e9 }]) assert.equal((await create(a, extra)).code, 'INVALID_PAYLOAD');
      assert.equal((await request('/api/extensions')).status,401); assert.equal((await request('/api/extensions/config')).status,401); assert.equal(await count(),0);
    });
    session = await start();
    await t.test('Tạo pending: Session/User từ DB, giá/thời lượng snapshot; chưa cộng thời gian', async () => {
      const result = await create(); assert.equal(result.ok,true); extension = result.extension;
      assert.equal(extension.status,'pending'); assert.equal(extension.customerId,accounts.customers[0].userId); assert.equal(extension.sessionId,session.sessionId);
      assert.equal(extension.amountVnd,6000); assert.equal(extension.durationMinutes,60); assert.equal(extension.paymentMode,'demo'); assert.equal(extension.qrUrl,null);
      assert.match(extension.transferReference,/^NCEXT[A-F0-9]{20}$/); assert.ok(extension.expiresAt <= extension.createdAt + 900000);
      assert.equal((await saved()).expires_at,session.expiresAt); assert.equal(extension.appliedAt,null);
    });
    await t.test('Admin/A nhiều socket nhận riêng; B/guest không nhận dữ liệu A', async () => {
      await eventually(() => [admin,admin2,a,a2].every(socket => events.get(socket).some(row => row.extensionId === extension.extensionId)));
      assert.equal(events.get(b).length,0); assert.equal(events.get(guest).length,0); assert.deepEqual(Object.keys(events.get(a)[0]),['extensionId']);
      assert.equal((await one(extension,accounts.customerTokens[1])).status,404); assert.equal((await own(1)).body.extensions.length,0);
      assert.equal((await own(1,`?customerId=${extension.customerId}`)).body.extensions.length,0); assert.equal((await confirm(extension,b)).code,'FORBIDDEN');
      assert.equal((await emit(a,'extension:cancel',{extensionId:extension.extensionId,reason:'forged'})).code,'FORBIDDEN');
    });
    await t.test('Retry UUID đồng thời chỉ một yêu cầu; gói khác cùng UUID conflict; UUID/disabled pack kiểm tra', async () => {
      const requestId = randomUUID(), initial = await count();
      const results = await Promise.all([create(a,{requestId}),create(a2,{requestId:requestId.toUpperCase()})]);
      assert.ok(results.every(row => row.ok)); assert.equal(results[0].extension.extensionId,results[1].extension.extensionId); assert.equal(await count(),initial+1);
      assert.equal((await create(a,{requestId,packageId:accounts.packages[30]})).code,'REQUEST_CONFLICT');
      assert.equal((await create(a,{requestId:'bad'})).code,'INVALID_REQUEST');
      await pool.execute('UPDATE time_packages SET enabled=FALSE WHERE package_id=?',[accounts.packages[60]]);
      assert.equal((await create()).code,'INVALID_PACKAGE'); await pool.execute('UPDATE time_packages SET enabled=TRUE WHERE package_id=?',[accounts.packages[60]]);
    });
    await t.test('Admin cần chủ động paymentChecked; không nhận lệnh bypass/direct từ Customer', async () => {
      assert.equal((await confirm(extension,admin,{paymentChecked:false})).code,'PAYMENT_UNCHECKED');
      assert.equal((await confirm(extension,admin,{role:'admin'})).code,'INVALID_PAYLOAD');
      await assert.rejects(a.timeout(50).emitWithAck('session:extend',{sessionId:session.sessionId,durationMinutes:60}));
      assert.equal((await saved()).expires_at,session.expiresAt); assert.equal((await one()).body.extension.status,'pending');
    });
    await t.test('Xác nhận cộng đúng deadline hiện tại, giữ sessionId/user/start/gói/giá; Admin/Client realtime', async () => {
      const before = await saved(); const result = await confirm(); assert.equal(result.ok,true);
      const row = result.extension, after = await saved();
      assert.equal(after.expires_at,before.expires_at+3600000);
      for (const key of ['session_id','user_id','started_at','package_id','package_name','price_vnd']) assert.equal(after[key],before[key]);
      assert.equal(row.originalSessionDeadline,before.expires_at); assert.equal(row.newSessionDeadline,after.expires_at); assert.equal(row.status,'confirmed'); assert.ok(row.confirmedBy); assert.equal(row.confirmedAt,row.appliedAt);
      await eventually(() => current(a,machines[0])?.expiresAt === after.expires_at && current(admin,machines[0])?.expiresAt === after.expires_at);
      assert.equal(current(b,machines[1]),null); assert.equal((await one()).body.extension.status,'confirmed');
    });
    await t.test('Double-click và hai Admin khác nhau cùng xác nhận chỉ cộng một lần', async () => {
      const before = await saved(); const retries = await Promise.all([confirm(),confirm(extension,admin2)]); assert.ok(retries.every(row=>row.ok)); assert.equal((await saved()).expires_at,before.expires_at);
      const fresh = (await create()).extension;
      const results = await Promise.all([confirm(fresh,admin),confirm(fresh,admin2)]); assert.ok(results.every(row=>row.ok));
      assert.equal((await saved()).expires_at,before.expires_at+3600000); assert.equal(results[0].extension.confirmedBy,results[1].extension.confirmedBy);
    });
    await restart();
    await t.test('Hai request độc lập cộng tuần tự không ghi đè; thay giá DB không đổi snapshot đã tạo', async () => {
      const first = (await create()).extension, second = (await create()).extension, before = await saved();
      await pool.execute('UPDATE time_packages SET price_vnd=9900, duration_minutes=45 WHERE package_id=?',[accounts.packages[60]]);
      const results = await Promise.all([confirm(first),confirm(second,admin2)]); assert.ok(results.every(row=>row.ok));
      assert.equal((await saved()).expires_at,before.expires_at+7200000); assert.ok(results.every(row=>row.extension.amountVnd===6000 && row.extension.durationMinutes===60));
      const deadlines = results.map(row=>row.extension.originalSessionDeadline).sort(); assert.deepEqual(deadlines,[before.expires_at,before.expires_at+3600000]);
      await pool.execute('UPDATE time_packages SET price_vnd=6000, duration_minutes=60 WHERE package_id=?',[accounts.packages[60]]);
    });
    await t.test('Rollback lỗi ledger sau UPDATE Session, lỗi commit: không confirmed, không đổi giờ/realtime', async () => {
      const fresh = (await create()).extension, before = await saved(), received = events.get(admin).length;
      failLedger=true; assert.equal((await confirm(fresh)).code,'DATABASE_UNAVAILABLE'); assert.deepEqual(await saved(),before); assert.equal((await one(fresh)).body.extension.status,'pending'); assert.equal(events.get(admin).length,received);
      failCommit=true; assert.equal((await confirm(fresh)).code,'DATABASE_UNAVAILABLE'); assert.deepEqual(await saved(),before); assert.equal((await one(fresh)).body.extension.status,'pending');
      assert.equal((await confirm(fresh)).ok,true);
    });
    await t.test('Lỗi đọc snapshot sau commit: cache đúng, retry trả đã áp dụng và không cộng lần hai', async () => {
      const fresh = (await create()).extension, before = await saved(); failSnapshot=true;
      assert.equal((await confirm(fresh)).code,'DATABASE_UNAVAILABLE'); assert.equal((await saved()).expires_at,before.expires_at+3600000);
      await eventually(()=>current(a,machines[0])?.expiresAt===before.expires_at+3600000);
      assert.equal((await confirm(fresh)).extension.status,'confirmed'); assert.equal((await saved()).expires_at,before.expires_at+3600000);
    });
    await t.test('Phản hồi bị mất thật sau commit: timeout rồi retry cùng ID chỉ cộng một lần', async () => {
      const fresh = (await create()).extension, before = await saved(); slowSnapshot=true;
      await assert.rejects(admin.timeout(20).emitWithAck('extension:confirm',{extensionId:fresh.extensionId,paymentChecked:true}));
      await eventually(async()=> (await one(fresh)).body.extension.status==='confirmed');
      assert.equal((await confirm(fresh,admin2)).ok,true); assert.equal((await saved()).expires_at,before.expires_at+3600000);
    });
    await t.test('Handoff trước xác nhận: gia hạn Session trên máy mới, máy cũ mất phiên/không tạo mới', async () => {
      const fresh = (await create()).extension, before = await saved(); dest = await client(machines[2],0);
      assert.equal((await emit(admin,'session:transfer',{sessionId:session.sessionId,fromMachineId:machines[0],toMachineId:machines[2]})).ok,true);
      assert.equal((await confirm(fresh)).ok,true);
      await eventually(()=> current(dest,machines[2])?.expiresAt === before.expires_at+3600000 && current(a,machines[0])===null);
      assert.equal((await saved()).machine_id,machines[2]); assert.equal((await saved()).session_id,before.session_id); assert.equal((await one(fresh)).body.extension.currentMachineId,machines[2]);
      assert.equal((await create()).code,'WRONG_MACHINE'); assert.equal((await create(a,{requestId:fresh.requestId})).extension.extensionId,fresh.extensionId);
    });
    await t.test('Restart/reconnect giữ deadline, lịch sử; máy cũ không nhận lại phiên đã chuyển', async () => {
      const before = await saved(), history = (await own()).body;
      a.disconnect(); a.connect(); await eventually(()=>a.connected && current(a,machines[0])===null); await restart();
      assert.deepEqual(await saved(),before); assert.deepEqual((await own()).body,history);
      assert.equal(current(a,machines[0]),null); assert.equal(current(dest,machines[2]).expiresAt,before.expires_at); assert.equal(current(b,machines[1]),null);
    });
    await t.test('DB CHECK chặn confirmed thiếu ledger; UUID/reference unique là lớp bảo vệ cuối', async () => {
      const fresh = (await create(dest)).extension;
      await assert.rejects(pool.execute("UPDATE session_extensions SET status='confirmed' WHERE extension_id=?",[fresh.extensionId]),error=>error.errno===4025);
      await assert.rejects(pool.execute("UPDATE session_extensions SET status='confirmed', confirmed_at=?, confirmed_by=?, applied_at=?, original_session_deadline=?, new_session_deadline=NULL WHERE extension_id=?",[Date.now(),secondAdmin.userId,Date.now(),session.expiresAt,fresh.extensionId]),error=>error.errno===4025);
      await assert.rejects(pool.execute('UPDATE session_extensions SET request_id=? WHERE extension_id=?',[extension.requestId,fresh.extensionId]),error=>error.code==='ER_DUP_ENTRY');
      await assert.rejects(pool.execute('UPDATE session_extensions SET transfer_reference=? WHERE extension_id=?',[extension.transferReference,fresh.extensionId]),error=>error.code==='ER_DUP_ENTRY');
    });
    await t.test('Admin hủy với lý do; cancelled không được confirm, cancellation retry an toàn', async () => {
      const fresh=(await create(dest)).extension;
      assert.equal((await emit(admin,'extension:cancel',{extensionId:fresh.extensionId,reason:''})).code,'INVALID_REASON');
      const payload={extensionId:fresh.extensionId,reason:'Customer đổi ý'};
      assert.equal((await emit(admin,'extension:cancel',payload)).extension.status,'cancelled'); assert.equal((await emit(admin2,'extension:cancel',payload)).ok,true);
      assert.equal((await confirm(fresh)).code,'REQUEST_CLOSED'); assert.equal((await one(fresh)).body.extension.appliedAt,null);
    });
    await t.test('Hủy/xác nhận đồng thời đọc trạng thái mới sau khóa, không ghi đè hoặc cộng sai', async () => {
      const fresh=(await create(dest)).extension, before=await saved();
      const results=await Promise.all([confirm(fresh),emit(admin2,'extension:cancel',{extensionId:fresh.extensionId,reason:'Concurrent cancellation'})]);
      assert.equal(results.filter(row=>row.ok).length,1); assert.equal(results.filter(row=>row.code==='REQUEST_CLOSED').length,1);
      const row=(await one(fresh)).body.extension;
      assert.ok(['confirmed','cancelled'].includes(row.status)); assert.equal((await saved()).expires_at,before.expires_at+(row.status==='confirmed'?3600000:0));
    });
    await t.test('Yêu cầu expired được phục hồi/timer lưu bền vững, báo xử lý thủ công', async () => {
      const fresh=(await create(dest)).extension, before=await saved();
      await pool.execute('UPDATE session_extensions SET expires_at=? WHERE extension_id=?',[fresh.createdAt+80,fresh.extensionId]);
      await restart(); await delay(120);
      assert.equal((await one(fresh)).body.extension.status,'expired'); assert.equal((await confirm(fresh)).code,'REQUEST_CLOSED'); assert.deepEqual(await saved(),before);
    });
    await t.test('Timer tự hết hạn request và phát realtime, không cần HTTP/polling mỗi giây', async () => {
      const fresh=(await create(dest)).extension;
      const received=events.get(dest).filter(row=>row.extensionId===fresh.extensionId).length;
      await pool.execute('UPDATE session_extensions SET expires_at=? WHERE extension_id=?',[Date.now()+1800,fresh.extensionId]); await restart();
      await eventually(async()=> { const [[row]]=await pool.execute('SELECT status FROM session_extensions WHERE extension_id=?',[fresh.extensionId]); return row.status==='expired'; });
      await eventually(()=>events.get(dest).filter(row=>row.extensionId===fresh.extensionId).length>received);
      assert.equal((await one(fresh)).body.extension.appliedAt,null);
    });
    await t.test('Cấu hình QR lỗi chặn tạo mới; snapshot live đúng tham số và giữ nguyên khi đổi cấu hình', async () => {
      payment={mode:'error',message:'Cấu hình QR chưa hợp lệ'}; await restart();
      assert.equal((await create(dest)).code,'QR_CONFIGURATION'); assert.equal((await request('/api/extensions/config',accounts.customerTokens[0])).body.payment.mode,'error');
      payment={mode:'live',bankBin:'970416',bankName:'Test bank',accountNumber:'TESTACCOUNT',accountName:'TEST RECEIVER',message:'Synthetic test only'}; await restart();
      const fresh=(await create(dest)).extension, qr=new URL(fresh.qrUrl);
      assert.equal(qr.searchParams.get('amount'),String(fresh.amountVnd)); assert.equal(qr.searchParams.get('addInfo'),fresh.transferReference); assert.equal(qr.searchParams.get('accountName'),'TEST RECEIVER'); assert.equal(qr.pathname,'/image/970416-TESTACCOUNT-compact2.svg');
      payment={mode:'demo',message:'DEMO'}; await restart(); assert.equal((await one(fresh)).body.extension.qrUrl,fresh.qrUrl); assert.equal((await one(fresh)).body.extension.accountNumber,'TESTACCOUNT');
    });
    await t.test('History bounded 50/trang, cursor/status kiểm tra, Customer B không đọc A', async () => {
      for(let n=0;n<55;n++) await pool.execute("INSERT INTO session_extensions (request_id,session_id,customer_user_id,package_id,package_name,duration_minutes,amount_vnd,transfer_reference,payment_mode,status,created_at,expires_at) VALUES (?,?,?,?,?,60,6000,?,'demo','expired',?,?)",[randomUUID(),session.sessionId,accounts.customers[0].userId,accounts.packages[60],'History fixture',`NCEXT${randomBytes(10).toString('hex').toUpperCase()}`,Date.now()-2000,Date.now()-1000]);
      const first=(await own()).body, next=(await own(0,`?before=${first.nextBefore}`)).body;
      assert.equal(first.extensions.length,50); assert.ok(next.extensions.length>0); assert.equal(next.nextBefore,null); assert.equal(new Set([...first.extensions,...next.extensions].map(row=>row.extensionId)).size,first.extensions.length+next.extensions.length);
      assert.equal((await own(0,'?before=bad')).status,400); assert.equal((await own(0,'?status=paid')).status,400); assert.equal((await own(1)).body.extensions.length,0);
      assert.ok((await request('/api/extensions?status=pending',accounts.adminToken)).body.extensions.every(row=>row.status==='pending'));
    });
    await t.test('Hết hạn trong transaction rollback giờ/ledger; expired và ended không cộng', async () => {
      const fresh=(await create(dest)).extension;
      await pool.execute('UPDATE sessions SET expires_at=? WHERE session_id=?',[Date.now()+250,session.sessionId]); const before=await saved(); slowLedger=true;
      assert.equal((await confirm(fresh)).code,'EXTENSION_INELIGIBLE'); assert.equal((await saved()).expires_at,before.expires_at); assert.equal((await one(fresh)).body.extension.status,'pending');
      assert.equal((await create(dest)).code,'SESSION_INACTIVE'); assert.equal((await confirm(fresh)).code,'EXTENSION_INELIGIBLE');
      const startedB=await start(machines[1],1); const pendingB=(await create(b)).extension;
      assert.equal((await emit(admin,'session:end',{sessionId:startedB.sessionId})).ok,true); assert.equal((await confirm(pendingB)).code,'EXTENSION_INELIGIBLE');
      assert.equal((await create(b)).code,'SESSION_INACTIVE'); assert.equal((await one(pendingB,accounts.customerTokens[1])).body.extension.status,'pending');
    });
    await t.test('Token logout/hết hạn thu hồi dữ liệu riêng và quyền xác nhận', async () => {
      const restartedA=await start(machines[2],0), fresh=(await create(dest)).extension;
      const [[before]]=await pool.execute('SELECT expires_at FROM sessions WHERE session_id=?',[restartedA.sessionId]);
      await pool.execute('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?',[Date.now()+250,tokenHash(secondToken)]);
      slowLedger=true; assert.equal((await confirm(fresh,admin2)).code,'UNAUTHENTICATED');
      const [[after]]=await pool.execute('SELECT expires_at FROM sessions WHERE session_id=?',[restartedA.sessionId]); assert.equal(after.expires_at,before.expires_at); assert.equal((await one(fresh)).body.extension.status,'pending');
      await pool.execute('DELETE FROM auth_sessions WHERE token_hash=?',[tokenHash(accounts.customerTokens[0])]);
      assert.equal((await create(dest)).code,'UNAUTHENTICATED'); assert.equal((await own()).status,401);
      await pool.execute('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?',[Date.now()-1,tokenHash(secondToken)]);
      assert.equal((await request('/api/extensions',secondToken)).status,401); assert.equal(admin2.connected,false);
      const replacement=await client(machines[2],1); assert.equal((await own(1)).body.extensions.some(row=>row.customerId===accounts.customers[0].userId),false); assert.equal(current(replacement,machines[2]),null);
    });
  } finally {
    for(const socket of sockets) socket.disconnect(); if(server) await server.close();
    try {
      if(accounts) for(const customer of accounts.customers) await pool.execute('DELETE FROM session_extensions WHERE customer_user_id=?',[customer.userId]);
      for(const machine of machines) await pool.execute('DELETE FROM session_transfers WHERE from_machine_id=? OR to_machine_id=?',[machine,machine]);
      for(const machine of machines) await pool.execute('DELETE FROM sessions WHERE machine_id=?',[machine]);
      for(const machine of machines) await pool.execute('DELETE FROM machines WHERE machine_id=?',[machine]);
      if(secondAdmin) { await pool.execute('DELETE FROM auth_sessions WHERE user_id=?',[secondAdmin.userId]); await pool.execute('DELETE FROM users WHERE user_id=?',[secondAdmin.userId]); }
      if(accounts) await accounts.cleanup(pool);
    } finally { await pool.end(); }
  }
});
