import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });

function portValue(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${name} phải là số từ 1 đến 65535.`);
  }
  return value;
}

export function readConfig() {
  for (const name of ['DB_USER', 'DB_NAME']) {
    if (!process.env[name]) throw new Error(`Thiếu ${name}. Hãy cấu hình backend/.env.`);
  }
  if (process.env.DB_PASSWORD === undefined) {
    throw new Error('Thiếu DB_PASSWORD trong backend/.env.');
  }
  if (process.env.DB_USER === 'root') {
    const localHosts = ['127.0.0.1', 'localhost', '::1'];
    if (process.env.ALLOW_DB_ROOT !== 'true' ||
        !localHosts.includes(process.env.HOST || '127.0.0.1') ||
        !localHosts.includes(process.env.DB_HOST || '127.0.0.1')) {
      throw new Error('Root chỉ được dùng cho demo localhost khi ALLOW_DB_ROOT=true.');
    }
  }
  if (process.env.DB_NAME !== 'netcontrol_final_test' || process.env.NETCONTROL_RELEASE_TEST !== '1' || process.env.DB_HOST !== '127.0.0.1' || portValue('DB_PORT', 3306) === 3306) {
    throw new Error('Bản nộp chỉ mở kết nối kiểm thử qua trình chạy release.');
  }
  return {
    host: process.env.HOST || '127.0.0.1',
    port: portValue('PORT', 3000),
    origins: (process.env.FRONTEND_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',').map(value => value.trim()).filter(Boolean),
    db: {
      host: process.env.DB_HOST || '127.0.0.1',
      port: portValue('DB_PORT', 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      charset: 'utf8mb4',
      waitForConnections: true,
      connectionLimit: 5,
      queueLimit: 20,
      connectTimeout: 5000,
    },
  };
}

export function describeError(error) {
  const known = {
    ECONNREFUSED: 'Không kết nối được MariaDB qua TCP. Kiểm tra Server, DB_HOST và DB_PORT.',
    ETIMEDOUT: 'Kết nối MariaDB hết thời gian chờ. Kiểm tra địa chỉ, cổng và firewall.',
    ER_ACCESS_DENIED_ERROR: 'MariaDB từ chối thông tin đăng nhập. Kiểm tra tài khoản và backend/.env.',
    ER_BAD_DB_ERROR: 'Chưa có netcontrol_db. Hãy chạy database/schema.sql.',
    ER_NO_SUCH_TABLE: 'Thiếu bảng NetControl. Kiểm tra database/schema.sql và npm run db:migrate.',
    ER_TABLEACCESS_DENIED_ERROR: 'Tài khoản NetControl thiếu quyền trên bảng machines hoặc sessions.',
    EADDRINUSE: 'Cổng Backend đang được sử dụng. Kiểm tra PORT hoặc dừng tiến trình đang chiếm cổng.',
  };
  // Do not log raw SQL/driver errors: they may include sensitive configuration.
  return known[error.code] || (error.code ? `Lỗi hệ thống: ${error.code}.` : 'Lỗi cấu hình hoặc khởi động. Kiểm tra .env và README.');
}


