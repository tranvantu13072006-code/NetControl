import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { tokenHash } from '../src/auth.js';
import { regressionAccounts } from './helpers/accounts.js';

async function eventually(check) {
  for (let i = 0; i < 250; i++) { if (await check()) return; await delay(20); }
  assert.fail('Realtime condition not reached');
}
test('Phase 4B — chat riêng và thông báo đúng phạm vi trên MariaDB thật', { timeout: 90000 }, async t => {
  const config = readConfig(), prefix = `qb_${randomBytes(5).toString('hex')}`;
  const ids = [1, 2, 3, 4].map(index => `${prefix}-${index}`), sockets = [], inbox = new Map(), extraUsers = [];
  let pool = createPool(config), server, port, accounts, adminId, admin, a, a2, b, c, guest, destination;
  let failInsert = false, failAudit = false, failDirect = false, failDirectRead = false;
  const intercept = target => (sql, args) => {
    if ((failInsert && sql.startsWith('INSERT INTO announcements')) || (failAudit && sql.startsWith('UPDATE announcements')) ||
      (failDirect && sql.startsWith('INSERT INTO direct_messages')) || (failDirectRead && sql.includes('WHERE d.sender_user_id'))) {
      failInsert = false; failAudit = false; failDirect = false; failDirectRead = false;
      return Promise.reject(new Error('Test-only storage failure'));
    }
    return target.execute(sql, args);
  };
  const observed = () => ({ query: pool.query.bind(pool), execute: intercept(pool), async getConnection() {
    const connection = await pool.getConnection();
    return { execute: intercept(connection), beginTransaction: connection.beginTransaction.bind(connection),
      commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release: connection.release.bind(connection) };
  } });
  async function request(path, token, method = 'GET') {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: response.status, body: await response.json() };
  }
  async function open(auth) {
    const socket = io(`http://127.0.0.1:${port}`, { auth, forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionDelayMax: 200 });
    sockets.push(socket); inbox.set(socket, { direct: [], announcements: [] });
    socket.on('direct:new', message => inbox.get(socket).direct.push(message));
    socket.on('announcement:new', value => inbox.get(socket).announcements.push(value));
    const ready = new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    socket.connect(); await ready; return socket;
  }
  const client = (machineId, index) => open({ role: 'client', machineId, ...(index === undefined ? {} : { token: accounts.customerTokens[index] }) });
  const emit = (socket, event, payload) => socket.timeout(5000).emitWithAck(event, payload);
  const dm = (socket = a, peerId = accounts.customers[1].userId, text = 'Tin riêng thử nghiệm', extra = {}) => emit(socket, 'direct:send', { peerId, text, requestId: randomUUID(), ...extra });
  const announce = (scope = 'selected', machineIds = [ids[0], ids[2]], extra = {}, socket = admin) => emit(socket, 'announcement:send', { scope, text: 'Thông báo chung thử nghiệm', requestId: randomUUID(), ...(scope === 'selected' ? { machineIds } : {}), ...extra });
  const history = (index = 0, peerIndex = 1, suffix = '') => request(`/api/direct/messages?peerId=${accounts.customers[peerIndex].userId}${suffix}`, accounts.customerTokens[index]);
  const annLog = () => request('/api/admin/announcements', accounts.adminToken);
  const count = async table => { const [[row]] = await pool.execute(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table === 'announcements' ? 'admin_user_id' : 'sender_user_id'} = ?`, [table === 'announcements' ? adminId : accounts.customers[0].userId]); return row.n; };
  try {
    accounts = await regressionAccounts(pool);
    for (const id of ids) await pool.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [id, 'Phase 4B fixture']);
    server = await createNetControlServer({ pool: observed(), config }); ({ port } = await server.listen(0));
    adminId = (await request('/api/auth/me', accounts.adminToken)).body.user.userId;
    admin = await open({ role: 'admin', token: accounts.adminToken });
    a = await client(ids[0], 0); a2 = await client(ids[0], 0); b = await client(ids[1], 1); c = await client(ids[2], 2); guest = await client(ids[2]);

    await t.test('Danh sách người nhận tối thiểu, không Admin/self/token/mật khẩu', async () => {
      const value = (await request('/api/direct/peers', accounts.customerTokens[0])).body;
      const peers = [...value.peers]; let page = value;
      while (page.nextAfter !== null) {
        const previous = page.nextAfter;
        page = (await request(`/api/direct/peers?after=${previous}`, accounts.customerTokens[0])).body;
        assert(page.nextAfter === null || BigInt(page.nextAfter) > BigInt(previous)); peers.push(...page.peers);
      }
      assert.equal(new Set(peers.map(user => user.userId)).size, peers.length);
      assert.ok(peers.some(user => user.userId === accounts.customers[1].userId));
      assert.ok(peers.every(user => Object.keys(user).sort().join(',') === 'userId,username' && user.userId !== adminId && user.userId !== accounts.customers[0].userId));
      assert.equal((await request('/api/direct/peers')).status, 401);
      assert.equal((await request('/api/direct/peers', accounts.adminToken)).status, 403);
    });
    await t.test('A gửi B lưu trước ack; cả hai socket A và B nhận, C/Admin/guest không nhận', async () => {
      const result = await dm(); assert.equal(result.ok, true); assert.equal(await count('direct_messages'), 1);
      await eventually(() => inbox.get(b).direct.length === 1 && inbox.get(a2).direct.length === 1);
      assert.equal(result.message.senderId, accounts.customers[0].userId); assert.deepEqual(inbox.get(b).direct[0], result.message);
      assert.equal(inbox.get(c).direct.length, 0); assert.equal(inbox.get(admin).direct.length, 0); assert.equal(inbox.get(guest).direct.length, 0);
    });
    await t.test('B trả lời A; lịch sử chung và danh sách hội thoại chỉ đúng thành viên', async () => {
      assert.equal((await dm(b, accounts.customers[0].userId, 'B trả lời A')).ok, true);
      await eventually(() => inbox.get(a).direct.length === 2);
      assert.deepEqual((await history()).body, (await history(1, 0)).body);
      const conversations = (await request('/api/direct/conversations', accounts.customerTokens[0])).body.conversations;
      assert.equal(conversations[0].userId, accounts.customers[1].userId);
      assert.equal((await request('/api/direct/conversations', accounts.customerTokens[2])).body.conversations.length, 0);
    });
    await t.test('C không đọc A–B dù giả sender/customer/user ID; guest không đọc/gửi', async () => {
      assert.equal((await history(2, 1, `&senderId=${accounts.customers[0].userId}&userId=${accounts.customers[0].userId}`)).body.messages.length, 0);
      assert.equal((await request(`/api/direct/messages?peerId=${accounts.customers[1].userId}`)).status, 401);
      assert.equal((await dm(guest)).code, 'UNAUTHENTICATED');
      guest = await client(ids[2]);
    });
    await t.test('Giả senderId/role bị chặn; self/Admin/disabled/không tồn tại không được nhận', async () => {
      for (const extra of [{ senderId: adminId }, { role: 'admin' }]) assert.equal((await dm(a, accounts.customers[1].userId, 'Giả', extra)).code, 'INVALID_PAYLOAD');
      assert.equal((await dm(a, accounts.customers[0].userId)).code, 'SELF_MESSAGE');
      assert.equal((await dm(a, adminId)).code, 'INVALID_RECIPIENT');
      assert.equal((await dm(a, '4294967295')).ok, false); assert.equal((await dm(admin)).code, 'FORBIDDEN');
      await pool.execute('UPDATE users SET enabled = FALSE WHERE user_id = ?', [accounts.customers[2].userId]);
      assert.equal((await dm(a, accounts.customers[2].userId)).code, 'INVALID_RECIPIENT');
      await pool.execute('UPDATE users SET enabled = TRUE WHERE user_id = ?', [accounts.customers[2].userId]);
    });
    await t.test('Rỗng/quá dài/UUID sai bị chặn; HTML là text', async () => {
      for (const text of [' \n ', 'a'.repeat(2001)]) assert.equal((await dm(a, accounts.customers[1].userId, text)).code, 'INVALID_TEXT');
      assert.equal((await dm(a, accounts.customers[1].userId, 'Tin', { requestId: 'bad' })).code, 'INVALID_REQUEST');
      assert.equal((await dm(a, accounts.customers[1].userId, '<b>Văn bản thuần</b>')).message.text, '<b>Văn bản thuần</b>');
    });
    await t.test('Retry đồng thời cùng requestId: một bản ghi/ID; payload khác bị conflict', async () => {
      const requestId = randomUUID(), initial = await count('direct_messages');
      const results = await Promise.all([dm(a, accounts.customers[1].userId, 'Retry', { requestId }), dm(a2, accounts.customers[1].userId, 'Retry', { requestId: requestId.toUpperCase() })]);
      assert.ok(results.every(result => result.ok)); assert.equal(results[0].message.messageId, results[1].message.messageId);
      assert.equal(await count('direct_messages'), initial + 1);
      assert.equal((await dm(a, accounts.customers[1].userId, 'Đổi', { requestId })).code, 'REQUEST_CONFLICT');
    });
    await t.test('Lỗi direct INSERT không event; lỗi đọc sau lưu retry không trùng và phát lại an toàn', async () => {
      const initial = await count('direct_messages'), received = inbox.get(b).direct.length;
      failDirect = true; assert.equal((await dm()).code, 'DATABASE_UNAVAILABLE'); assert.equal(await count('direct_messages'), initial); assert.equal(inbox.get(b).direct.length, received);
      const requestId = randomUUID(); failDirectRead = true;
      assert.equal((await dm(a, accounts.customers[1].userId, 'Lưu thiếu ack', { requestId })).code, 'DATABASE_UNAVAILABLE');
      const [[{ enabled }]] = await pool.query("SELECT COUNT(*)=2 AS enabled FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('notifications','notification_reads')");
      assert.equal(await count('direct_messages'), enabled ? initial : initial + 1);
      const result = await dm(a, accounts.customers[1].userId, 'Lưu thiếu ack', { requestId }); assert.equal(result.ok, true);
      assert.equal(await count('direct_messages'), initial + 1); await eventually(() => inbox.get(b).direct.some(message => message.messageId === result.message.messageId));
    });
    await t.test('Handoff giữ hội thoại và deadline; tài khoản trên máy mới nhận cùng tin', async () => {
      destination = await client(ids[2], 0);
      const started = await emit(admin, 'session:start', { machineId: ids[0], userId: accounts.customers[0].userId, packageId: accounts.packages[30] }); assert.equal(started.ok, true);
      const before = (await history()).body;
      const moved = await emit(admin, 'session:transfer', { sessionId: started.session.sessionId, fromMachineId: ids[0], toMachineId: ids[2] });
      assert.equal(moved.ok, true); assert.equal(moved.session.expiresAt, started.session.expiresAt); assert.deepEqual((await history()).body, before);
      const result = await dm(b, accounts.customers[0].userId, 'Sau handoff');
      await eventually(() => inbox.get(destination).direct.some(message => message.messageId === result.message.messageId));
    });
    await t.test('Reconnect/restart giữ lịch sử; một lệnh mới không nhân listener', async () => {
      const before = (await history()).body;
      a.disconnect(); a.connect(); await eventually(() => a.connected); assert.deepEqual((await history()).body, before);
      await server.close(); server = null; await pool.end(); pool = createPool(config);
      server = await createNetControlServer({ pool: observed(), config }); await server.listen(port);
      await eventually(() => [admin, a, a2, b, c, guest, destination].every(socket => socket.connected));
      assert.deepEqual((await history()).body, before);
      const received = inbox.get(a).direct.length; assert.equal((await dm(b, accounts.customers[0].userId, 'Sau restart')).ok, true);
      await eventually(() => inbox.get(a).direct.length === received + 1);
    });
    await t.test('History/peers/conversations phân trang, không tự tải toàn bộ hoặc lọt C', async () => {
      const pair = accounts.customers.slice(0, 2).map(user => user.userId).sort((x, y) => Number(x) - Number(y));
      for (let index = 0; index < 55; index++) {
        await pool.execute('INSERT INTO direct_messages (user_low, user_high, sender_user_id, request_id, content, sent_at) VALUES (?, ?, ?, ?, ?, ?)', [...pair, accounts.customers[0].userId, randomUUID(), `Pagination ${index}`, Date.now()]);
        const [user] = await pool.execute("INSERT INTO users (username, password_hash, role) SELECT ?, password_hash, 'customer' FROM users WHERE user_id = ?", [`${prefix.replaceAll('-', '_')}_peer_${index}`, accounts.customers[0].userId]);
        extraUsers.push(String(user.insertId));
        await pool.execute('INSERT INTO direct_messages (user_low, user_high, sender_user_id, request_id, content, sent_at) VALUES (?, ?, ?, ?, ?, ?)', [accounts.customers[0].userId, String(user.insertId), accounts.customers[0].userId, randomUUID(), 'Conversation fixture', Date.now()]);
      }
      const first = (await history()).body, next = (await history(0, 1, `&before=${first.nextBefore}`)).body;
      assert.equal(first.messages.length, 50); assert.equal(next.nextBefore, null); assert.ok(next.messages.length > 0);
      assert.equal(new Set([...first.messages, ...next.messages].map(message => message.messageId)).size, first.messages.length + next.messages.length);
      for (const [path, list, cursor, query] of [['peers', 'peers', 'nextAfter', 'after'], ['conversations', 'conversations', 'nextBefore', 'before']]) {
        const page = (await request(`/api/direct/${path}`, accounts.customerTokens[0])).body;
        assert.equal(page[list].length, 50); assert.ok(page[cursor]);
        // The preserved QA schema can contain more than 100 customers. Walk
        // the actual cursor chain instead of assuming page two is the last.
        const seenCursors = new Set(), seenUsers = new Set(page[list].map(row => row.userId));
        let nextCursor = page[cursor];
        while (nextCursor !== null) {
          assert(!seenCursors.has(nextCursor), 'Pagination cursor must advance'); seenCursors.add(nextCursor);
          const older = (await request(`/api/direct/${path}?${query}=${nextCursor}`, accounts.customerTokens[0])).body;
          assert(older[list].length > 0 && older[list].length <= 50);
          for (const row of older[list]) { assert(!seenUsers.has(row.userId), 'No duplicate recipients across pages'); seenUsers.add(row.userId); }
          nextCursor = older[cursor];
        }
        assert(extraUsers.every(id => seenUsers.has(id)), 'Every fixture recipient remains reachable');
      }
      assert.equal((await history(2, 1)).body.messages.length, 0); assert.equal((await history(0, 1, '&before=bad')).status, 400);
    });
    await t.test('Selected 01+03 chỉ đúng máy, nhiều tab cùng máy nhận nhất quán; Admin không nhận', async () => {
      const result = await announce(); assert.equal(result.ok, true);
      assert.deepEqual(result.announcement.targets, [ids[0], ids[2]].sort()); assert.deepEqual(result.announcement.emitted, [ids[0], ids[2]].sort());
      const key = result.announcement.announcementId;
      await eventually(() => inbox.get(a).announcements.some(item => item.announcementId === key) && inbox.get(a2).announcements.some(item => item.announcementId === key) && inbox.get(guest).announcements.some(item => item.announcementId === key));
      assert.equal(inbox.get(b).announcements.length, 0); assert.equal(inbox.get(admin).announcements.length, 0);
      assert.deepEqual((await annLog()).body.announcements[0], result.announcement);
    });
    await t.test('Máy không tồn tại/danh sách rỗng/Customer giả Admin được xử lý an toàn', async () => {
      const initial = await count('announcements');
      assert.equal((await announce('selected', ['UNKNOWN'])).code, 'INVALID_MACHINES');
      assert.equal((await announce('selected', [])).code, 'INVALID_MACHINES');
      assert.equal((await announce('selected', [ids[0]], { senderId: adminId })).code, 'INVALID_PAYLOAD');
      assert.equal((await announce('selected', [ids[0]], {}, a)).code, 'FORBIDDEN');
      assert.equal(await count('announcements'), initial); assert.equal((await request('/api/admin/announcements', accounts.customerTokens[0])).status, 403);
      assert.equal((await request('/api/admin/announcements')).status, 401);
    });
    await t.test('Selected chứa máy Offline: audit mục tiêu đúng, không ghi là đã phát/nhận', async () => {
      const result = await announce('selected', [ids[0], ids[3]]); assert.equal(result.ok, true);
      assert.deepEqual(result.announcement.targets, [ids[0], ids[3]].sort()); assert.deepEqual(result.announcement.emitted, [ids[0]]);
      const offline = await client(ids[3]); await delay(80); assert.equal(inbox.get(offline).announcements.length, 0); offline.disconnect();
      await eventually(() => ![...server.io.sockets.sockets.values()].some(socket => socket.data.machineId === ids[3]));
    });
    await t.test('Broadcast chốt tất cả máy Online, guest nhận, Offline/Admin không được tính', async () => {
      const result = await announce('broadcast'); assert.equal(result.ok, true);
      assert.deepEqual(result.announcement.targets, ids.slice(0, 3).sort()); assert.deepEqual(result.announcement.emitted, ids.slice(0, 3).sort());
      const key = result.announcement.announcementId;
      await eventually(() => [a, a2, b, c, guest].every(socket => inbox.get(socket).announcements.some(item => item.announcementId === key)));
      assert.equal(inbox.get(admin).announcements.length, 0);
      assert.equal((await announce('broadcast', undefined, {}, b)).code, 'FORBIDDEN');
      assert.equal((await announce('broadcast', undefined, { machineIds: [ids[3]] })).code, 'INVALID_SCOPE');
    });
    await t.test('Retry thông báo cùng mã không phát lần hai; reconnect không tự replay', async () => {
      const requestId = randomUUID(), initial = await count('announcements');
      const received = inbox.get(a).announcements.length;
      const results = await Promise.all([announce('selected', [ids[0]], { requestId }), announce('selected', [ids[0], ids[0]], { requestId })]);
      assert.ok(results.every(result => result.ok)); assert.equal(results[0].announcement.announcementId, results[1].announcement.announcementId);
      assert.equal(await count('announcements'), initial + 1); await eventually(() => inbox.get(a).announcements.length > received); assert.equal(inbox.get(a).announcements.length, received + 1);
      assert.equal((await announce('selected', [ids[0]], { requestId, text: 'Khác' })).code, 'REQUEST_CONFLICT');
      a.disconnect(); a.connect(); await eventually(() => a.connected); await delay(80); assert.equal(inbox.get(a).announcements.length, received + 1);
    });
    await t.test('Lỗi lưu không event; lỗi audit sau phát ghi trạng thái chưa rõ, retry không replay', async () => {
      const initial = await count('announcements'), received = inbox.get(b).announcements.length;
      failInsert = true; assert.equal((await announce('selected', [ids[1]])).code, 'DATABASE_UNAVAILABLE'); assert.equal(await count('announcements'), initial); assert.equal(inbox.get(b).announcements.length, received);
      failAudit = true; const requestId = randomUUID(), result = await announce('selected', [ids[1]], { requestId });
      assert.equal(result.ok, true); assert.equal(result.announcement.emitted, null); assert.equal(result.announcement.dispatchedAt, null);
      await eventually(() => inbox.get(b).announcements.length === received + 1);
      const retried = await announce('selected', [ids[1]], { requestId }); assert.equal(retried.announcement.emitted, null); assert.equal(inbox.get(b).announcements.length, received + 1);
    });
    await t.test('Nhật ký thông báo qua restart, 50/trang và giữ scope/targets', async () => {
      for (let index = 0; index < 55; index++) await pool.execute("INSERT INTO announcements (admin_user_id, request_id, scope, content, sent_at, target_machine_ids) VALUES (?, ?, 'selected', ?, ?, ?)", [adminId, randomUUID(), `Audit fixture ${index}`, Date.now(), JSON.stringify([ids[3]])]);
      const first = (await annLog()).body; assert.equal(first.announcements.length, 50); assert.ok(first.nextBefore);
      const next = (await request(`/api/admin/announcements?before=${first.nextBefore}`, accounts.adminToken)).body;
      assert.ok(next.announcements.length > 0); assert.equal(next.nextBefore, null); assert.deepEqual(first.announcements[0].targets, [ids[3]]);
      await server.close(); server = null; await pool.end(); pool = createPool(config); server = await createNetControlServer({ pool: observed(), config }); await server.listen(port);
      await eventually(() => [admin, a, a2, b, c, guest, destination].every(socket => socket.connected)); assert.deepEqual((await annLog()).body, first);
    });
    await t.test('Logout A/login C cùng máy: socket A bị thu hồi, C không nhận/đọc tin A', async () => {
      assert.equal((await request('/api/auth/logout', accounts.customerTokens[0], 'POST')).status, 200);
      await eventually(() => !a.connected && !a2.connected && !destination.connected);
      const replacement = await client(ids[0], 2), received = inbox.get(a).direct.length;
      const result = await dm(b, accounts.customers[0].userId, 'A offline'); assert.equal(result.ok, true);
      await delay(80); assert.equal(inbox.get(replacement).direct.length, 0); assert.equal(inbox.get(a).direct.length, received);
      assert.equal((await history()).status, 401); assert.equal((await history(2, 1)).body.messages.length, 0);
    });
    await t.test('Token bị thu hồi/hết hạn không gửi private/broadcast; limiter dùng chung Phase 4A/4B', async () => {
      await pool.execute('UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?', [Date.now() - 1, tokenHash(accounts.customerTokens[2])]);
      assert.equal((await dm(c)).code, 'UNAUTHENTICATED');
      const results = [];
      for (let index = 0; index < 31; index++) results.push(index % 2 ? await emit(admin, 'message:send', { customerId: accounts.customers[1].userId, text: ' ', requestId: randomUUID() }) : await announce('selected', [ids[1]], { text: ' ' }));
      assert.equal(results.at(-1).code, 'RATE_LIMIT');
      await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [tokenHash(accounts.adminToken)]);
      assert.equal((await announce('broadcast')).code, 'UNAUTHENTICATED');
    });
  } finally {
    for (const socket of sockets) socket.disconnect(); if (server) await server.close();
    try {
      if (adminId) await pool.execute('DELETE FROM announcements WHERE admin_user_id = ?', [adminId]);
      if (accounts) for (const user of [...accounts.customers.map(value => value.userId), ...extraUsers]) await pool.execute('DELETE FROM direct_messages WHERE user_low = ? OR user_high = ?', [user, user]);
      for (const id of ids) await pool.execute('DELETE FROM session_transfers WHERE from_machine_id = ? OR to_machine_id = ?', [id, id]);
      for (const id of ids) await pool.execute('DELETE FROM sessions WHERE machine_id = ?', [id]);
      for (const id of ids) await pool.execute('DELETE FROM machines WHERE machine_id = ?', [id]);
      for (const user of extraUsers) await pool.execute('DELETE FROM users WHERE user_id = ?', [user]);
      if (accounts) await accounts.cleanup(pool);
    } finally { await pool.end(); }
  }
});
