import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const lifetime = 8 * 60 * 60 * 1000;
export class AccessError extends Error {
  constructor(status, code, message) { super(message); Object.assign(this, { status, code }); }
}
export const tokenHash = token => createHash('sha256').update(token).digest('hex');
export const publicUser = row => ({ userId: String(row.userId), username: row.username, role: row.role });

export function credentials(input) {
  const username = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
  const password = input?.password;
  if (!/^[a-z0-9_]{1,32}$/.test(username)) throw new AccessError(400, 'INVALID_USERNAME', 'Username cần 1–32 ký tự chữ thường, số hoặc dấu gạch dưới.');
  if (typeof password !== 'string' || password.length < 1 || password.length > 128) throw new AccessError(400, 'INVALID_PASSWORD', 'Mật khẩu cần từ 1 đến 128 ký tự.');
  return { username, password };
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, options);
  return `scrypt$32768$8$3$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  const [algorithm, n, r, p, salt, hex] = String(encoded).split('$');
  if (algorithm !== 'scrypt' || n !== '32768' || r !== '8' || p !== '3' || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hex)) return false;
  const actual = await derive(password, salt, 64, options);
  return timingSafeEqual(actual, Buffer.from(hex, 'hex'));
}

export async function createUser(pool, input, role = 'customer') {
  const { username, password } = credentials(input);
  if (!['admin', 'customer'].includes(role)) throw new Error('INVALID_SETUP_ROLE');
  const hash = await hashPassword(password);
  try {
    const [result] = await pool.execute('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [username, hash, role]);
    return { userId: String(result.insertId), username, role };
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') throw new AccessError(409, 'USERNAME_EXISTS', 'Username đã được sử dụng.');
    throw error;
  }
}

export async function createAuth(pool) {
  const dummyHash = await hashPassword(randomBytes(32).toString('hex'));
  async function authenticate(token, reader = pool) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new AccessError(401, 'UNAUTHENTICATED', 'Vui lòng đăng nhập lại.');
    const [[row]] = await reader.execute(`SELECT u.user_id AS userId, u.username, u.role, a.expires_at AS expiresAt
      FROM auth_sessions a JOIN users u ON u.user_id = a.user_id
      WHERE a.token_hash = ? AND a.expires_at > ? AND u.enabled = TRUE`, [tokenHash(token), Date.now()]);
    if (!row) throw new AccessError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn hoặc bị đăng xuất.');
    return { ...publicUser(row), expiresAt: row.expiresAt };
  }
  async function login(input) {
    const { username, password } = credentials(input);
    const [[row]] = await pool.execute('SELECT user_id AS userId, username, password_hash AS hash, role, enabled FROM users WHERE username = ?', [username]);
    const valid = await verifyPassword(password, row?.hash || dummyHash);
    if (!row || !valid || !row.enabled) throw new AccessError(401, 'INVALID_LOGIN', 'Username hoặc mật khẩu không đúng.');
    if (input.context && row.role !== input.context) throw new AccessError(403, 'FORBIDDEN', 'Tài khoản không có quyền truy cập giao diện này.');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + lifetime;
    await pool.execute('INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [tokenHash(token), row.userId, expiresAt]);
    return { token, user: publicUser(row), expiresAt };
  }
  const middleware = requiredRole => async (request, _response, next) => {
    try {
      const header = request.get('authorization') || '';
      request.token = header.startsWith('Bearer ') ? header.slice(7) : '';
      request.user = await authenticate(request.token);
      if (requiredRole && request.user.role !== requiredRole) throw new AccessError(403, 'FORBIDDEN', 'Chỉ Admin có quyền thực hiện thao tác này.');
      next();
    } catch (error) { next(error); }
  };
  return { authenticate, login, middleware };
}

export function registerAuthentication(app, io, pool, auth) {
  const attempts = new Map();
  let hashing = 0;
  const limited = handler => async (request, response) => {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    const entry = attempts.get(request.ip) || { count: 0, until: now + 15 * 60000 };
    attempts.set(request.ip, entry);
    if (++entry.count > 60 || hashing >= 4) throw new AccessError(429, 'RATE_LIMIT', 'Quá nhiều yêu cầu đăng nhập/đăng ký. Hãy thử lại sau.');
    hashing += 1;
    try { await handler(request, response); } finally { hashing -= 1; }
  };
  app.post('/api/auth/register', limited(async (request, response) => {
    if (request.body?.role !== undefined) throw new AccessError(400, 'INVALID_ROLE', 'Đăng ký chỉ tạo tài khoản Customer; không chọn vai trò.');
    const user = await createUser(pool, request.body, 'customer');
    response.status(201).json({ user });
  }));
  app.post('/api/auth/login', limited(async (request, response) => response.json(await auth.login(request.body))));
  app.get('/api/auth/me', auth.middleware(), (request, response) => response.json({ user: publicUser(request.user) }));
  app.post('/api/auth/logout', auth.middleware(), async (request, response) => {
    const hash = tokenHash(request.token);
    await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [hash]);
    io.in(`auth:${hash}`).disconnectSockets(true);
    response.json({ ok: true });
  });
  io.use(async (socket, next) => {
    try {
      const { role, token } = socket.handshake.auth || {};
      if (role === 'admin' || token) {
        const user = await auth.authenticate(token);
        if (user.role !== (role === 'admin' ? 'admin' : 'customer')) throw new AccessError(403, 'FORBIDDEN', 'Vai trò kết nối không phù hợp tài khoản.');
        socket.data.user = user;
        socket.data.token = token;
      }
      next();
    } catch (cause) {
      const error = new Error(cause instanceof AccessError ? cause.message : 'Không xác thực được kết nối.');
      error.data = { code: cause instanceof AccessError ? cause.code : 'DATABASE_UNAVAILABLE' };
      next(error);
    }
  });
  io.on('connection', socket => {
    if (!socket.data.user) return;
    socket.join(`auth:${tokenHash(socket.data.token)}`);
    const timer = setTimeout(() => socket.disconnect(true), Math.max(1, socket.data.user.expiresAt - Date.now())).unref();
    socket.once('disconnect', () => clearTimeout(timer));
  });
}
