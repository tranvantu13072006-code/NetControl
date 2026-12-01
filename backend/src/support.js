import { createHash } from 'node:crypto';
import { AccessError } from './auth.js';
import { SessionError } from './db/sessions.js';
import { isHandoffId } from './db/handoffOperations.js';
import { notification } from './notifications.js';
import { rankSupportCandidates, routeSupportText, supportActions } from './supportPolicy.js';

const tables = ['support_cases', 'machine_support_incidents', 'support_transfers', 'support_faq', 'support_events'];
const incidentColumns = `CAST(incident_id AS CHAR) AS id,machine_id AS machineId, CAST(session_id AS CHAR) AS sessionId,
  CAST(reporter_id AS CHAR) AS customerId,CAST(admin_id AS CHAR) AS adminId,state,category,description,
  reported_at AS reportedAt,updated_at AS updatedAt,resolved_at AS resolvedAt,resolution`;
const transferColumns = `request_id AS id,CAST(customer_user_id AS CHAR) AS customerId,CAST(session_id AS CHAR) AS sessionId,
  source_id AS sourceId,target_id AS targetId,state,created_at AS createdAt,updated_at AS updatedAt,result_code AS resultCode`;
const caseColumns = `CAST(customer_user_id AS CHAR) AS customerId,CAST(assigned_admin_id AS CHAR) AS adminId,state,category,
  machine_id AS machineId,CAST(session_id AS CHAR) AS sessionId,waiting_since AS waitingSince,updated_at AS updatedAt`;
const faqColumns = 'faq_id AS id,topic,question,answer,enabled,version,updated_at AS updatedAt';
const fail = (code, message, status = 409) => { throw new AccessError(status, code, message); };
const validId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n;
const validCustomer = value => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value);
const validMachine = value => typeof value === 'string' && /^[\w-]{1,32}$/.test(value);
const faqId = value => typeof value === 'string' && /^[a-z0-9-]{1,48}$/.test(value);
const response = (reason, extra = {}) => ({ reason, ...extra });
const parse = data => typeof data === 'string' ? JSON.parse(data) : data;
const reports = new Map([['REPORT_MACHINE_LAG',['LAG','Máy giật hoặc lag']],
  ['REPORT_INTERNET_ISSUE',['INTERNET','Mạng chậm hoặc mất kết nối']],
  ['REPORT_PERIPHERAL_ISSUE',['PERIPHERAL','Chuột, bàn phím hoặc tai nghe có vấn đề']]]);
const orderLabels = { pending:'chờ tiếp nhận', accepted:'đang chuẩn bị', delivered:'đã giao', cancelled:'đã hủy' };
const paymentLabels = { paid:'đã xác nhận', unpaid:'chưa thanh toán', pending_confirmation:'chờ đối chiếu' };

function field(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail('INVALID_SUPPORT_INPUT','Nội dung không hợp lệ.',400);
  return value.trim();
}

async function transaction(pool, operation) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally { connection.release(); }
}

export async function supportTablesReady(pool) {
  const [rows] = await pool.execute(`SELECT TABLE_NAME AS name FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${tables.map(() => '?').join(',')})`, tables);
  if (rows.length && !tables.every(table => rows.some(row => row.name === table))) throw new Error('PILOT_SUPPORT_MIGRATION_INCOMPLETE');
  return tables.every(table => rows?.some(row => row.name === table));
}

export async function assertSupportDestination(connection, machineId) {
  const [[hold]] = await connection.execute('SELECT incident_id FROM machine_support_incidents WHERE open_machine_id=? FOR UPDATE', [machineId]);
  if (hold) throw new SessionError('MACHINE_INSPECTION_HOLD','Máy đang chờ kiểm tra. Vui lòng chọn vị trí khác.');
}

export function registerSupport(app, { pool, auth, sessions, machines, notifications, catalog, handoffAvailable, enabled, unavailableCode = 'SUPPORT_UNAVAILABLE', assertSource }) {
  const byId = new Map(catalog.map(machine => [machine.machineId, machine]));
  const attempts = new Map();
  const administrator = auth.middleware('admin');
  const customerAuth = auth.middleware('customer');
  const signedIn = auth.middleware();
  let projection = Promise.resolve();
  function refreshMachines() {
    const next = projection.catch(() => {}).then(async () => {
      const [rows] = await pool.query(`SELECT CAST(incident_id AS CHAR) AS id, machine_id AS machineId,state,category,
        reported_at AS reportedAt,CAST(admin_id AS CHAR) AS adminId,description
        FROM machine_support_incidents WHERE open_machine_id IS NOT NULL`);
      machines.updateOperations(rows);
    });
    projection = next;
    return next;
  }
  function limit(id) {
    const now = Date.now();
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    const item = attempts.get(id) ?? { count:0, until:now + 60_000 };
    attempts.set(id,item);
    if (++item.count > 30) fail('SUPPORT_RATE_LIMIT','Bạn đã gửi nhiều yêu cầu. Vui lòng đợi một phút.',429);
  }
  function ready(_req, _res, next) {
    if (!enabled) return next(new AccessError(503,unavailableCode,'Tự động hỗ trợ chưa khả dụng. Bạn vẫn có thể nhắn nhân viên.'));
    next();
  }
  async function changed(customerId, admin = true) {
    await Promise.allSettled([
      customerId && notifications.emit('support:changed',customerId,{}),
      admin && notifications.emit('support:changed','0',{}),
    ]);
  }
  async function publishEffects(result, id) {
    if (result?.project) await refreshMachines().catch(() => console.error('Không tải được trạng thái kiểm tra máy.'));
    if (result?.notice) await notifications.publish(result.notice);
    await changed(id, result?.staff === true);
  }

  async function lockCase(db, customerId) {
    const [[owner]] = await db.execute("SELECT user_id FROM users WHERE user_id=? AND role='customer' AND enabled=TRUE FOR UPDATE",[customerId]);
    if (!owner) fail('SUPPORT_NOT_FOUND','Không tìm thấy hội thoại.',404);
    await db.execute('INSERT IGNORE INTO support_cases (customer_user_id,updated_at) VALUES (?,?)',[customerId,Date.now()]);
    const [[row]] = await db.execute(`SELECT ${caseColumns} FROM support_cases WHERE customer_user_id=? FOR UPDATE`,[customerId]);
    return row;
  }
  async function waitForStaff(db, current, category, seat, session) {
    const now = Date.now();
    if (current.state === 'ADMIN_ACTIVE') return false;
    await db.execute(`UPDATE support_cases SET state='WAITING_ADMIN',assigned_admin_id=NULL,category=?,machine_id=?,session_id=?,
      waiting_since=COALESCE(waiting_since,?),updated_at=? WHERE customer_user_id=?`,
    [category,seat ?? null,session ?? null,now,now,current.customerId]);
    return current.state !== 'WAITING_ADMIN';
  }
  async function activeSession(db, userId, seat, locking = false) {
    if (!byId.has(seat)) fail('UNKNOWN_MACHINE','Vị trí chưa được đăng ký.',400);
    if (locking) await db.execute('SELECT machine_id FROM machines WHERE machine_id=? FOR UPDATE',[seat]);
    const [[row]] = await db.execute(`SELECT CAST(session_id AS CHAR) AS id,machine_id AS machineId,expires_at AS expiresAt
      FROM sessions WHERE user_id=? AND machine_id=? AND status='active' AND expires_at>? ${locking ? 'FOR UPDATE' : ''}`,
    [userId,seat,Date.now()]);
    return row;
  }
  async function requireSession(db, user, seat, locking = false) {
    const session = await activeSession(db,user.userId,seat,locking);
    if (!session) fail('SUPPORT_SESSION_REQUIRED','Cần phiên đang chạy của bạn tại máy này.');
    return session;
  }
  async function prior(db, actor, request, hash) {
    const [[row]] = await db.execute('SELECT input_hash AS hash,response FROM support_events WHERE actor_id=? AND request_id=?',[actor,request]);
    if (row && row.hash !== hash) fail('REQUEST_CONFLICT','Mã yêu cầu đã thuộc thao tác khác.');
    return row;
  }
  function entry(db, { actor, customerId = actor, id = null, hash = null, action, route, subject = null, message = null, started = Date.now() }) {
    return db.execute(`INSERT INTO support_events (actor_id,customer_user_id,request_id,input_hash,action,route,subject,response,created_at,elapsed_ms)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,[actor,customerId,id,hash,action,route,subject,message ? JSON.stringify(message) : null,Date.now(),Date.now()-started]);
  }
  const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  async function publishedFaq(db,id) {
    const [[faq]] = await db.execute(`SELECT ${faqColumns} FROM support_faq WHERE faq_id=? AND enabled=TRUE`,[id]);
    return faq;
  }

  async function routeMessage(db, { user, customerId, text, machineId, requestId }) {
    const current = await lockCase(db,customerId);
    if (user.role === 'admin') {
      if (current.state === 'ADMIN_ACTIVE' && current.adminId !== user.userId) fail('SUPPORT_ASSIGNED','Hội thoại đã được nhân viên khác tiếp nhận.');
      if (current.state !== 'ADMIN_ACTIVE') {
        await db.execute("UPDATE support_cases SET state='ADMIN_ACTIVE',assigned_admin_id=?,updated_at=? WHERE customer_user_id=?",
          [user.userId,Date.now(),customerId]);
        await entry(db,{actor:user.userId,customerId,action:'TAKEOVER',route:'ADMIN'});
      }
      return { forward:true, staff:true };
    }
    const hash = fingerprint(['TEXT',text,machineId]);
    const existing = await prior(db,user.userId,requestId,hash);
    if (existing) return existing.response ? { message:parse(existing.response) } : { forward:true, staff:true };
    if (current.state === 'ADMIN_ACTIVE') return { forward:true, staff:true, log:{ hash } };
    if (['RESOLVED','CLOSED'].includes(current.state)) fail('SUPPORT_CASE_CLOSED','Hội thoại đã đóng. Chọn Gặp nhân viên để gửi yêu cầu mới.');
    const route = routeSupportText(text);
    if (current.state === 'WAITING_ADMIN') {
      if (['RESTRICTED','OUT_OF_SCOPE'].includes(route.route)) fail(route.route,route.reason,400);
      return { forward:true, staff:true, log:{ hash } };
    }
    if (route.route === 'HUMAN_SUPPORT') {
      const session = byId.has(machineId) ? await activeSession(db,user.userId,machineId) : null;
      await waitForStaff(db,current,'MESSAGE',machineId,session?.id);
      return { forward:true, staff:true, log:{ hash } };
    }
    const faq = route.faqId ? await publishedFaq(db,route.faqId) : null;
    const message = response(faq?.answer ?? route.reason ?? 'Chọn Gặp nhân viên nếu bạn cần thêm thông tin.',
      { choices:route.choices ?? [] });
    await entry(db,{actor:user.userId,id:requestId,hash,action:'TEXT',route:route.route,message});
    return { message };
  }
  const recordText = (db, user, id, hash) => entry(db,{actor:user.userId,id,hash,action:'TEXT',route:'HUMAN_SUPPORT'});

  async function recommend(db, session, user, tier, target) {
    if (!handoffAvailable || !sessions.isHealthy()) fail('HANDOFF_UNAVAILABLE','Dịch vụ chuyển phiên chưa sẵn sàng.',503);
    const [busy] = await db.execute("SELECT machine_id AS id FROM sessions WHERE status='active' AND expires_at>?",[Date.now()]);
    const [holds] = await db.query('SELECT open_machine_id AS id FROM machine_support_incidents WHERE open_machine_id IS NOT NULL');
    const occupied = new Set(busy.map(row=>row.id));
    const restricted = new Set(holds.map(row=>row.id));
    const possible = machines.snapshot().machines.filter(row => row.machineId !== session.machineId &&
      (!tier || row.workstation?.zone === tier) && (!target || row.machineId === target));
    if (target && !possible.length) fail('SUPPORT_DESTINATION_UNAVAILABLE','Máy đích không phù hợp với lựa chọn.');
    if (target && occupied.has(target)) fail('DESTINATION_BUSY','Máy đích đang có phiên sử dụng.');
    if (target && restricted.has(target)) fail('MACHINE_INSPECTION_HOLD','Máy đích đang chờ kiểm tra.');
    const candidates = [];
    for (const row of possible.filter(row => !occupied.has(row.machineId) && !restricted.has(row.machineId))) {
      try {
        await machines.assertDestination(row.machineId,user.userId,{ authenticate:token=>auth.authenticate(token,db) });
        candidates.push({...row,destination:{ready:true,message:'Đúng tài khoản đã đăng nhập tại máy đích.'}});
      }
      catch (error) {
        if (!(error instanceof SessionError) || target) throw error;
        const offline = error.code === 'DESTINATION_OFFLINE';
        candidates.push({...row,destination:{ready:false,code:offline ? 'DESTINATION_OFFLINE' : 'DESTINATION_AUTH_REQUIRED',
          message:offline ? 'Mở Client tại máy đích và đăng nhập tài khoản của bạn.' : 'Đăng nhập đúng tài khoản của phiên tại máy đích.'}});
      }
    }
    const emptyReason = !possible.length ? 'Cụm này chưa có máy phù hợp.'
      : possible.every(row=>occupied.has(row.machineId)) ? 'Các máy phù hợp đều đang có phiên.'
      : possible.every(row=>restricted.has(row.machineId)) ? 'Các máy phù hợp đều đang chờ kiểm tra.'
      : 'Máy phù hợp đang có phiên hoặc chờ kiểm tra.';
    return {candidates:rankSupportCandidates(candidates,byId.get(session.machineId),tier),emptyReason};
  }
  async function ownedOrder(db, userId, id) {
    const [[order]] = await db.execute(`SELECT CAST(order_id AS CHAR) AS id,status,payment_status AS paymentStatus,payment_mode AS paymentMode
      FROM orders WHERE customer_user_id=? ${id ? 'AND order_id=?' : ''} ORDER BY order_id DESC LIMIT 1`,id ? [userId,id] : [userId]);
    if (!order) fail('SUPPORT_ORDER_NOT_FOUND','Không tìm thấy đơn của bạn.',404);
    return order;
  }
  async function adminNotice(db, id, type, key, context) {
    return notifications.record(db,notification(type,key,0,{conversationId:id,...context}));
  }
  async function handle(db, user, input, current) {
    const { action, machineId, orderId, targetId, tier, faq: faqKey, requestId, detail } = input;
    const now = Date.now();
    const result = (reason, extra = {}) => ({ message:response(reason,extra) });
    if (action === 'CHECK_SESSION_TIME' || action === 'REQUEST_SESSION_EXTENSION') {
      const session = await activeSession(db,user.userId,machineId);
      if (!session) return result('Bạn chưa có phiên đang chạy tại máy này.');
      return action === 'CHECK_SESSION_TIME'
        ? result(`Phiên của bạn còn ${Math.max(0,Math.ceil((session.expiresAt-Date.now())/60000))} phút.`,{expiresAt:session.expiresAt})
        : result('Mở Gia hạn để chọn gói và gửi yêu cầu.',{destination:'extensions'});
    }
    if (action === 'VIEW_MACHINE_PRICING') {
      const profile = byId.get(machineId)?.workstation;
      const [[pack]] = profile?.suggestedPackage ? await db.execute('SELECT duration_minutes AS minutes,price_vnd AS price FROM time_packages WHERE package_id=? AND enabled=TRUE',[profile.suggestedPackage.packageId]) : [[]];
      return result(profile?.configuration ? `Cấu hình khai báo · ${profile.configuration}.` : 'Vị trí này chưa có cấu hình được công bố.',
        { package:pack ?? null });
    }
    if (action === 'FAQ') {
      if (!faqKey) return result('Chọn chủ đề để xem hướng dẫn đã duyệt.');
      const answer = await publishedFaq(db,faqKey);
      if (!answer) fail('SUPPORT_FAQ_NOT_FOUND','Chủ đề chưa được công bố.',404);
      return { ...result(answer.answer),route:'FAQ',subject:faqKey };
    }
    if (['CHECK_ORDER_STATUS','CHECK_PAYMENT_STATUS','FOLLOW_UP_ORDER'].includes(action)) {
      const order = await ownedOrder(db,user.userId,orderId);
      if (action === 'CHECK_ORDER_STATUS') return result(`Đơn #${order.id} ${orderLabels[order.status]}.`,{
        orderId:order.id,choices:['pending','accepted'].includes(order.status) ? ['FOLLOW_UP_ORDER'] : [] });
      if (action === 'CHECK_PAYMENT_STATUS') return result(`Đơn #${order.id} ${paymentLabels[order.paymentStatus] ?? 'chưa có trạng thái thu'}${order.paymentMode === 'demo' ? ' · DEMO' : ''}.`);
      if (!['pending','accepted'].includes(order.status)) return result('Đơn đã kết thúc. Chọn Gặp nhân viên nếu cần hỗ trợ.');
      const [[duplicate]] = await db.execute("SELECT event_id FROM support_events WHERE customer_user_id=? AND action='FOLLOW_UP_ORDER' AND subject=? AND route='HUMAN_SUPPORT' AND created_at>? LIMIT 1",
        [user.userId,order.id,now-300_000]);
      if (duplicate) return { ...result('Nhân viên đã nhận lời nhắc cho đơn này.'),route:'DUPLICATE',subject:order.id };
      await waitForStaff(db,current,'ORDER',machineId,null);
      return { ...result(`Đã gửi lời nhắc cho đơn #${order.id}.`),route:'HUMAN_SUPPORT',subject:order.id,staff:true,
        notice:await adminNotice(db,user.userId,'support.order',requestId,{machineId,orderId:order.id}) };
    }
    if (action === 'CONTACT_ADMIN') {
      const session = await activeSession(db,user.userId,machineId);
      const opened = await waitForStaff(db,current,'MESSAGE',machineId,session?.id);
      return { ...result('Bạn có thể gửi thêm chi tiết cho nhân viên trong hội thoại.'),staff:true,route:opened ? 'HUMAN_SUPPORT':'DUPLICATE',
        notice:opened ? await adminNotice(db,user.userId,'support.contact',requestId,{machineId}) : null };
    }
    const session = await requireSession(db,user,machineId,action !== 'REQUEST_PC_CHANGE');
    if (reports.has(action)) {
      const [category, caption] = reports.get(action);
      const [[previous]] = await db.execute(`SELECT CAST(incident_id AS CHAR) AS id FROM machine_support_incidents
        WHERE open_machine_id=? FOR UPDATE`,[machineId]);
      if (previous) return { ...result('Máy đang chờ nhân viên kiểm tra.',{choices:['REQUEST_PC_CHANGE','CONTACT_ADMIN']}),route:'DUPLICATE' };
      const [[recent]] = await db.execute('SELECT COUNT(*) AS total FROM machine_support_incidents WHERE reporter_id=? AND reported_at>?',[user.userId,now-300_000]);
      if (Number(recent.total) >= 2) fail('SUPPORT_REPORT_COOLDOWN','Bạn đã gửi nhiều báo cáo. Vui lòng gặp nhân viên.',429);
      const [saved] = await db.execute(`INSERT INTO machine_support_incidents (machine_id,session_id,reporter_id,category,description,reported_at,updated_at)
        VALUES (?,?,?,?,?,?,?)`,[machineId,session.id,user.userId,category,detail ?? caption,now,now]);
      const id = String(saved.insertId);
      await waitForStaff(db,current,category,machineId,session.id);
      return { ...result('Đã ghi nhận sự cố. Phiên của bạn vẫn chạy.',{incidentId:id,choices:['REQUEST_PC_CHANGE','CONTACT_ADMIN']}),
        route:'HUMAN_SUPPORT',staff:true,project:true,subject:id,
        notice:await adminNotice(db,user.userId,'support.incident',id,{machineId}) };
    }
    if (action === 'REQUEST_PC_CHANGE') {
      const {candidates,emptyReason} = await recommend(db,session,user,tier);
      return candidates.length ? result('Đăng nhập tại máy phù hợp, rồi kiểm tra lại trước khi gửi yêu cầu.',{candidates}) :
        result(emptyReason+' Bạn có thể gặp nhân viên.',{choices:['CONTACT_ADMIN']});
    }
    if (action === 'SUBMIT_TRANSFER') {
      const [[pending]] = await db.execute("SELECT request_id AS id,target_id AS target FROM support_transfers WHERE pending_session_id=? FOR UPDATE",[session.id]);
      if (pending) {
        if (pending.target !== targetId) fail('SUPPORT_TRANSFER_PENDING','Phiên đã có yêu cầu chuyển đang chờ duyệt.');
        return { ...result('Yêu cầu chuyển máy đang chờ nhân viên duyệt.',{transferId:pending.id}),route:'DUPLICATE' };
      }
      if (!targetId) fail('SUPPORT_DESTINATION_UNAVAILABLE','Chọn máy đích trước khi gửi yêu cầu.');
      try { await recommend(db,session,user,tier,targetId); }
      catch (error) { if (error instanceof SessionError) fail(error.code,error.message); throw error; }
      await db.execute(`INSERT INTO support_transfers (request_id,customer_user_id,session_id,source_id,target_id,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?)`,[requestId,user.userId,session.id,machineId,targetId,now,now]);
      await waitForStaff(db,current,'TRANSFER',machineId,session.id);
      return { ...result('Đã gửi yêu cầu chuyển máy cho nhân viên.',{transferId:requestId}),
        route:'HUMAN_SUPPORT',staff:true,subject:requestId,
        notice:await adminNotice(db,user.userId,'support.transfer',requestId,{machineId,targetId}) };
    }
    fail('INVALID_SUPPORT_ACTION','Thao tác hỗ trợ không hợp lệ.',400);
  }

  app.get('/api/support', signedIn, async (req,res) => {
    if (!enabled) return res.json({ enabled:false, code:unavailableCode });
    const id = req.user.role === 'admin' ? req.query.customerId : req.user.userId;
    if (!validCustomer(id) || (req.user.role !== 'admin' && req.query.customerId && req.query.customerId !== id)) fail('SUPPORT_NOT_FOUND','Không tìm thấy hội thoại.',404);
    const [[cases],[events],[incidents],[transfers],[faq]] = await Promise.all([
      pool.execute(`SELECT ${caseColumns} FROM support_cases WHERE customer_user_id=?`,[id]),
      pool.execute(`SELECT CAST(event_id AS CHAR) AS id,response,created_at AS sentAt FROM support_events
        WHERE customer_user_id=? AND response IS NOT NULL ORDER BY event_id DESC LIMIT 30`,[id]),
      pool.execute(`SELECT ${incidentColumns} FROM machine_support_incidents WHERE reporter_id=? ORDER BY incident_id DESC LIMIT 15`,[id]),
      pool.execute(`SELECT ${transferColumns} FROM support_transfers WHERE customer_user_id=? ORDER BY created_at DESC LIMIT 15`,[id]),
      pool.query(`SELECT ${faqColumns} FROM support_faq WHERE enabled=TRUE ORDER BY topic,faq_id LIMIT 80`),
    ]);
    res.json({enabled:true,conversation:cases[0] ?? null, entries:events.map(row=>({id:row.id,sentAt:row.sentAt,...parse(row.response)})),
      incidents,transfers,faq});
  });
  app.post('/api/support/action', customerAuth, ready, async (req,res) => {
    const started = Date.now();
    const user = req.user;
    limit(user.userId);
    const raw = req.body;
    if (!raw || Array.isArray(raw) || !Object.keys(raw).every(key=>['action','requestId','machineId','orderId','targetId','tier','faq','detail'].includes(key)) ||
        !supportActions.includes(raw.action) || !isHandoffId(raw.requestId) || !validMachine(raw.machineId) || !byId.has(raw.machineId) ||
        (raw.orderId !== undefined && !validId(raw.orderId)) || (raw.targetId !== undefined && !validMachine(raw.targetId)) ||
        (raw.tier !== undefined && !['A','B','C'].includes(raw.tier)) || (raw.faq !== undefined && !faqId(raw.faq))) {
      fail('INVALID_SUPPORT_ACTION','Thao tác hoặc tham số hỗ trợ không hợp lệ.',400);
    }
    if (raw.detail !== undefined && !reports.has(raw.action)) fail('INVALID_SUPPORT_INPUT','Nội dung không hợp lệ.',400);
    const input = { action:raw.action,requestId:raw.requestId,machineId:raw.machineId,orderId:raw.orderId,targetId:raw.targetId,
      tier:raw.tier,faq:raw.faq,detail:raw.detail === undefined ? undefined : field(raw.detail,280) };
    const hash = fingerprint(input);
    const result = await transaction(pool,async db=>{
      const current = await lockCase(db,user.userId);
      const existing = await prior(db,user.userId,input.requestId,hash);
      if (existing) return {message:parse(existing.response),replay:true};
      const output = await handle(db,user,input,current);
      await entry(db,{actor:user.userId,id:input.requestId,hash,action:input.action,route:output.route ?? 'QUICK_ACTION',subject:output.subject,message:output.message,started});
      return output;
    });
    res.json(result.message);
    if (!result.replay) await publishEffects(result,user.userId);
  });

  app.get('/api/admin/support', administrator, async (_req,res)=>{
    if (!enabled) return res.json({enabled:false});
    const [cases,incidents,transfers,faq,metrics] = await Promise.all([
      pool.query(`SELECT ${caseColumns},u.username FROM support_cases JOIN users u ON u.user_id=customer_user_id
        WHERE state<>'BOT_ACTIVE' ORDER BY FIELD(state,'WAITING_ADMIN','ADMIN_ACTIVE','RESOLVED','CLOSED'),updated_at DESC LIMIT 60`),
      pool.query(`SELECT ${incidentColumns} FROM machine_support_incidents ORDER BY (open_machine_id IS NOT NULL) DESC, incident_id DESC LIMIT 60`),
      pool.query(`SELECT ${transferColumns} FROM support_transfers ORDER BY (state='PENDING') DESC,created_at DESC LIMIT 60`),
      pool.query(`SELECT ${faqColumns} FROM support_faq ORDER BY topic,faq_id LIMIT 100`),
      pool.execute('SELECT route,action,COUNT(*) AS total,ROUND(AVG(elapsed_ms),1) AS meanMs FROM support_events WHERE created_at>? GROUP BY route,action',[Date.now()-7*86_400_000]),
    ]);
    res.json({enabled:true,cases:cases[0],incidents:incidents[0],transfers:transfers[0],faq:faq[0],metrics:metrics[0]});
  });

  app.post('/api/admin/support/cases/:id', administrator, ready, async (req,res)=>{
    const { id } = req.params;
    const next = req.body?.state;
    if (!validCustomer(id) || !['ADMIN_ACTIVE','RESOLVED','CLOSED','BOT_ACTIVE'].includes(next)) fail('INVALID_SUPPORT_STATE','Trạng thái không hợp lệ.',400);
    await transaction(pool,async db=>{
      const current = await lockCase(db,id);
      if (current.state === next && (next !== 'ADMIN_ACTIVE' || current.adminId === req.user.userId)) return;
      const transitions = { BOT_ACTIVE:['ADMIN_ACTIVE'],WAITING_ADMIN:['ADMIN_ACTIVE'],ADMIN_ACTIVE:['RESOLVED','CLOSED'],
        RESOLVED:['CLOSED','BOT_ACTIVE'],CLOSED:['BOT_ACTIVE'] };
      if (!transitions[current.state].includes(next) || (current.state === 'ADMIN_ACTIVE' && current.adminId !== req.user.userId)) {
        fail('SUPPORT_STATE_CHANGED','Trạng thái hoặc nhân viên phụ trách đã thay đổi.');
      }
      await db.execute('UPDATE support_cases SET state=?,assigned_admin_id=?,waiting_since=NULL,updated_at=? WHERE customer_user_id=?',
        [next,next === 'ADMIN_ACTIVE' ? req.user.userId : null,Date.now(),id]);
      await entry(db,{actor:req.user.userId,customerId:id,action:next,route:'ADMIN',started:current.waitingSince ?? Date.now()});
    });
    res.json({state:next});
    await changed(id);
  });

  app.post('/api/admin/support/incidents/:id', administrator, ready, async (req,res)=>{
    const { id } = req.params;
    const state = req.body?.state;
    if (!validId(id) || !['ACKNOWLEDGED','INSPECTING','RESOLVED','DISMISSED'].includes(state)) fail('INVALID_INCIDENT','Trạng thái sự cố không hợp lệ.',400);
    const terminal = ['RESOLVED','DISMISSED'].includes(state);
    const note = terminal ? field(req.body?.resolution,280) : null;
    const row = await transaction(pool,async db=>{
      const [[hint]] = await db.execute('SELECT machine_id AS machine,reporter_id AS reporter FROM machine_support_incidents WHERE incident_id=?',[id]);
      if (!hint) fail('SUPPORT_INCIDENT_NOT_FOUND','Không tìm thấy sự cố.',404);
      await db.execute('SELECT user_id FROM users WHERE user_id=? FOR UPDATE',[hint.reporter]);
      await db.execute('SELECT machine_id FROM machines WHERE machine_id=? FOR UPDATE',[hint.machine]);
      const [[current]] = await db.execute(`SELECT ${incidentColumns} FROM machine_support_incidents WHERE incident_id=? FOR UPDATE`,[id]);
      if (current.state === state) return current;
      const transitions = { OPEN:['ACKNOWLEDGED','INSPECTING','DISMISSED'],ACKNOWLEDGED:['INSPECTING','DISMISSED'],INSPECTING:['RESOLVED','DISMISSED'] };
      if (!transitions[current.state]?.includes(state)) fail('INCIDENT_STATE_CHANGED','Trạng thái sự cố đã thay đổi.');
      const now = Date.now();
      await db.execute('UPDATE machine_support_incidents SET state=?,admin_id=?,updated_at=?,resolved_at=?,resolution=? WHERE incident_id=?',
        [state,req.user.userId,now,terminal ? now : null,note,id]);
      await entry(db,{actor:req.user.userId,customerId:current.customerId,action:state,route:'INCIDENT',subject:id});
      return {...current,state};
    });
    res.json({state:row.state});
    await publishEffects({project:true,staff:true},row.customerId);
  });

  app.post('/api/admin/support/transfers/:id', administrator, ready, async (req,res)=>{
    const id = req.params.id, decision = req.body?.decision;
    if (!isHandoffId(id) || !['approve','reject'].includes(decision)) fail('INVALID_TRANSFER','Quyết định chuyển không hợp lệ.',400);
    const [[row]] = await pool.execute(`SELECT ${transferColumns} FROM support_transfers WHERE request_id=?`,[id]);
    if (!row) fail('SUPPORT_TRANSFER_NOT_FOUND','Không tìm thấy yêu cầu chuyển.',404);
    const lock = async db => {
      const [[current]] = await db.execute('SELECT state FROM support_transfers WHERE request_id=? FOR UPDATE',[id]);
      if (current.state !== 'PENDING') fail('SUPPORT_TRANSFER_DECIDED','Yêu cầu đã được xử lý.');
    };
    const finish = async (db,state,code) => {
      const [update] = await db.execute("UPDATE support_transfers SET state=?,admin_id=?,result_code=?,updated_at=? WHERE request_id=? AND state='PENDING'",
        [state,req.user.userId,code ?? null,Date.now(),id]);
      if (!update.affectedRows) fail('SUPPORT_TRANSFER_DECIDED','Yêu cầu đã được xử lý.');
      await entry(db,{actor:req.user.userId,customerId:row.customerId,action:state,route:'TRANSFER',subject:id});
    };
    if (row.state !== 'PENDING') return res.json({state:row.state,code:row.resultCode});
    if (decision === 'reject') {
      await transaction(pool,async db=>{ await lockCase(db,row.customerId); await lock(db); await finish(db,'REJECTED'); });
      res.json({state:'REJECTED'});
    } else {
      if (!handoffAvailable) fail('HANDOFF_UNAVAILABLE','Dịch vụ chuyển phiên chưa sẵn sàng.');
      let operation;
      try {
        ({operation} = await sessions.transfer({sessionId:row.sessionId,fromMachineId:row.sourceId,toMachineId:row.targetId,operationId:id,recoverOffline:req.body.recoverOffline === true},{
          adminUserId:req.user.userId,
          assertDestination:(target,userId,reader)=>machines.assertDestination(target,userId,{ authenticate:token=>auth.authenticate(token,reader) }),
          assertSource, notifications,
          lockSupport:lock,
          finishSupport:(db,saved)=>finish(db,saved.status === 'committed' ? 'COMMITTED' : 'FAILED',saved.result.code),
        }));
      } catch (error) {
        if (error instanceof SessionError) fail(error.code,error.message);
        throw error;
      }
      res.json({state:operation.status === 'committed' ? 'COMMITTED' : 'FAILED',code:operation.result.code ?? null,
        ...(operation.result.message && { message:operation.result.message })});
    }
    await changed(row.customerId);
  });

  app.put('/api/admin/support/faq/:id', administrator, ready, async (req,res)=>{
    const id = req.params.id, { topic,question,answer,enabled:published,version } = req.body ?? {};
    if (!faqId(id) || typeof published !== 'boolean' || !Number.isInteger(version) || version < 0) fail('INVALID_FAQ','FAQ không hợp lệ.',400);
    const values = [field(topic,50),field(question,130),field(answer,300),published,Date.now(),req.user.userId];
    if (version === 0) {
      try { await pool.execute('INSERT INTO support_faq (topic,question,answer,enabled,updated_at,updated_by,faq_id) VALUES (?,?,?,?,?,?,?)',[...values,id]); }
      catch (error) { if (error.code !== 'ER_DUP_ENTRY') throw error; fail('FAQ_CONFLICT','Chủ đề đã tồn tại.'); }
    } else {
      const [update] = await pool.execute('UPDATE support_faq SET topic=?,question=?,answer=?,enabled=?,updated_at=?,updated_by=?,version=version+1 WHERE faq_id=? AND version=?',
        [...values,id,version]);
      if (!update.affectedRows) fail('FAQ_CONFLICT','FAQ đã được thay đổi. Hãy tải lại.');
    }
    res.json({id,version:version+1});
    await changed(null);
  });

  return enabled ? { routeMessage,recordText,changed,refreshMachines } : null;
}
