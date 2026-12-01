const hints = {
  DEMO_ALREADY_RUNNING: 'Một cửa sổ NetControl đang chạy. Dùng cửa sổ đó hoặc nhấn Enter tại đó trước khi đổi chế độ.',
  DEMO_MARIADB_BINARY_REQUIRED: 'Không tìm thấy mysqld.exe. Kiểm tra C:/xampp/mysql/bin/mysqld.exe hoặc NETCONTROL_DEMO_MARIADB.',
  DEMO_MARIADB_INSTALLER_REQUIRED: 'Thiếu mysql_install_db.exe cùng thư mục với mysqld.exe.',
  DEMO_MARIADB_STORAGE_LOCKED: 'MariaDB không lấy được khóa trên datadir QA. Kiểm tra tiến trình đang dùng thư mục này.',
  DEMO_MARIADB_STORAGE_DENIED: 'MariaDB không có quyền đọc hoặc ghi datadir QA.',
  DEMO_MARIADB_BIND_FAILED: 'MariaDB không mở được cổng QA. Kiểm tra listener cùng cổng và quyền bind trên Windows.',
  DEMO_MARIADB_EXITED: 'Tiến trình MariaDB QA thoát trước khi hoàn thành bước này.',
  DEMO_MARIADB_INIT_FAILED: 'Trình khởi tạo MariaDB không tạo được datadir QA.',
  DEMO_MARIADB_TIMEOUT: 'MariaDB chưa nhận kết nối trên cổng QA trong thời gian chờ.',
  DEMO_MARIADB_STOP_TIMEOUT: 'MariaDB QA không thoát sau yêu cầu SHUTDOWN. Launcher đã yêu cầu kết thúc tiến trình con của mình.',
  DEMO_QA_DATABASE_MISMATCH: 'Schema, cổng, datadir hoặc dấu xác nhận schema khác môi trường QA dự kiến.',
  DEMO_QA_DATABASE_UNVERIFIED: 'Datadir hiện có thiếu dấu xác nhận schema. Cần xác minh hoặc phục hồi bản đã biết trước khi mở.',
  DEMO_QA_CONFIG_INVALID: 'Tệp lab.json chứa JSON không hợp lệ.',
  DEMO_QA_CREDENTIALS_REQUIRED: 'Thiếu tệp cấu hình và tài khoản riêng của QA.',
  DEMO_QA_CREDENTIALS_INVALID: 'Tài khoản hoặc định dạng trong lab.json không khớp cấu hình QA.',
  DEMO_START_FIRST: 'Chạy start-netcontrol.cmd để tạo môi trường QA trước.',
  DEMO_WINDOWS_IDENTITY_REQUIRED: 'Không xác định được SID của tài khoản Windows đang chạy launcher.',
  DEMO_QA_OTHER_WINDOWS_USER: 'Tài khoản Windows hiện tại không có quyền vào thư mục QA cũ. Dữ liệu và định danh Agent cần được bàn giao cho đúng tài khoản.',
  DEMO_LAB_PATH_UNSAFE: 'Đường dẫn hoặc thư mục QA không khớp thư mục đã xác minh.',
  DEMO_PRIVATE_ACL_FAILED: 'Không thiết lập được quyền riêng cho thư mục QA.',
  PILOT_MIGRATIONS_REQUIRED: 'Schema QA thiếu bảng cần thiết. Kiểm tra migrations của bản QA trước khi mở.',
  DEMO_HEALTH_FAILED: 'Backend trả về trạng thái chưa sẵn sàng tại /api/health.',
 DEMO_OFFICIAL_CONFIG_INVALID: 'Cấu hình MariaDB NetControl chính không hợp lệ.',
 DEMO_OFFICIAL_CONFIG_REQUIRED: 'Thiếu official-database.json của runtime NetControl chính. Hãy phục hồi cấu hình riêng đã xác minh cho đúng tài khoản Windows từ checkpoint. Launcher không tự chuyển sang dữ liệu QA; dùng --qa nếu chủ ý mở bản QA.',
 DEMO_OFFICIAL_DB_STOPPED: 'Chưa kết nối được cổng 3306. Hãy mở MariaDB trong XAMPP.',
 DEMO_OFFICIAL_DB_MISSING: 'Không tìm thấy schema netcontrol_main đã xác minh.',
 DEMO_OFFICIAL_DB_AUTH: 'MariaDB từ chối tài khoản ứng dụng NetControl.',
 DEMO_OFFICIAL_DB_MISMATCH: 'Cổng, schema hoặc datadir MariaDB chính không khớp cấu hình.',
 DEMO_OFFICIAL_DB_UNAVAILABLE: 'Không xác minh được kết nối MariaDB NetControl chính.',
  DEMO_FRONTEND_UNAVAILABLE: 'Địa chỉ ứng dụng chưa phục vụ đúng bản frontend vừa build.',
  DEMO_OPENSSL_REQUIRED: 'Không tìm thấy OpenSSL của Git for Windows. Kiểm tra NETCONTROL_DEMO_OPENSSL.',
  DEMO_TLS_NODE_UNSUPPORTED: 'Cần Node hỗ trợ API CA theo tiến trình. Bản QA đã được xác minh với Node 24.',
  DEMO_TLS_VERIFICATION_REQUIRED: 'Bỏ NODE_TLS_REJECT_UNAUTHORIZED=0 khỏi môi trường launcher để giữ xác minh TLS.',
  DEMO_TLS_INVALID: 'Kiểm tra hạn chứng chỉ, CA, SAN 127.0.0.1 và cặp chứng chỉ/khóa của QA.',
  DEMO_AGENT_AUTH_FAILED: 'Backend từ chối đăng nhập bằng tài khoản Admin của launcher QA.',
  DEMO_AGENT_API_FAILED: 'Backend HTTPS từ chối hoặc không trả dữ liệu Agent hợp lệ.',
  DEMO_AGENT_SETTINGS_MISMATCH: 'agent.json không khớp PC-01, địa chỉ HTTPS hoặc đường dẫn định danh QA.',
  DEMO_AGENT_ALREADY_RUNNING: 'Backend đã thấy Agent PC-01 online.',
  DEMO_AGENT_REVOKED: 'Backend đã thu hồi định danh Agent PC-01.',
  DEMO_AGENT_IDENTITY_MISMATCH: 'Định danh DPAPI hiện tại không khớp Agent PC-01 trong MariaDB QA.',
  AGENT_DPAPI_FAILED: 'Windows không mở được định danh DPAPI. Hãy chạy bằng tài khoản Windows đã ghép nối PC-01.',
  AGENT_IDENTITY_MISSING: 'Không tìm thấy định danh DPAPI đã ghép nối.',
  DEMO_AGENT_PAIRING_FAILED: 'Tiến trình ghép nối Agent PC-01 không hoàn tất.',
  DEMO_AGENT_EXITED: 'Tiến trình Agent PC-01 đã thoát trước khi có telemetry.',
  DEMO_AGENT_ONLINE_TIMEOUT: 'Chưa nhận được telemetry mới từ PC-01 trong thời gian chờ.',
  DEMO_AGENT_STOP_TIMEOUT: 'Agent không xác nhận dừng đúng hạn. Launcher đã yêu cầu kết thúc tiến trình Agent do nó tạo.',
  ER_ACCESS_DENIED_ERROR: 'MariaDB từ chối tài khoản QA. Đối chiếu lab.json và quyền trong instance QA.',
  ER_BAD_DB_ERROR: 'Instance MariaDB đang dùng thiếu schema QA.',
  ER_NO_SUCH_TABLE: 'Schema QA thiếu bảng mà Backend cần.',
  EADDRINUSE: 'Địa chỉ hoặc cổng đang được sử dụng.',
  EACCES: 'Windows từ chối quyền truy cập tệp, thư mục hoặc cổng.',
  EPERM: 'Windows từ chối thực hiện thao tác.',
  ENOENT: 'Không tìm thấy tệp hoặc thư mục ở bước này.',
  ERR_MODULE_NOT_FOUND: 'Thiếu dependency Node. Kiểm tra node_modules và npm ci tại gốc dự án.',
  MODULE_NOT_FOUND: 'Không tải được dependency Node. Kiểm tra node_modules và npm ci tại gốc dự án.',
  ECONNREFUSED: 'Listener QA từ chối kết nối.',
  ECONNRESET: 'Kết nối QA bị đóng giữa chừng.',
  PROTOCOL_CONNECTION_LOST: 'Kết nối tới MariaDB QA bị mất.',
  ETIMEDOUT: 'Hết thời gian chờ kết nối hoặc phản hồi.',
  TimeoutError: 'Hết thời gian chờ thao tác.',
  SyntaxError: 'Không đọc được cú pháp cấu hình hoặc dữ liệu ở bước này.',
};

class DemoFailure extends Error {
  constructor(stage, cause) {
    super(stage, { cause });
    this.stage = stage;
  }
}

export async function demoStep(stage, run) {
  try { return await run(); }
  catch (error) {
    if (error instanceof DemoFailure || error?.name === 'AbortError') throw error;
    throw new DemoFailure(stage, error);
  }
}

export function describeDemoFailure(error) {
  const stage = error instanceof DemoFailure ? error.stage : 'Launcher';
  const failure = error instanceof DemoFailure ? error.cause : error;
  if (failure instanceof AggregateError) {
    return failure.errors.map(cause => describeDemoFailure(cause instanceof DemoFailure ? cause : new DemoFailure(stage, cause))).join('\n');
  }
  const details = [failure, failure?.cause];
  const code = details.flatMap(item => [item?.code, item?.message, item?.name]).find(candidate =>
    typeof candidate === 'string' && (Object.hasOwn(hints, candidate) ||
      /^(?:(?:DEMO|PILOT|AGENT|LOCAL_AGENT|ER)_[A-Z0-9_]+|ERR_TLS_[A-Z0-9_]+|CERT_HAS_EXPIRED|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/.test(candidate)));
  const port = Number.isInteger(failure?.port) && failure.port > 0 && failure.port <= 65535 ? ` · cổng ${failure.port}` : '';
  const childCode = Number.isInteger(failure?.childExitCode) ? ` · tiến trình con thoát mã ${failure.childExitCode}` : '';
  const status = Number.isInteger(failure?.status) && failure.status >= 400 && failure.status <= 599 ? ` · HTTP ${failure.status}` : '';
  const hint = code?.startsWith('ERR_TLS_') || ['CERT_HAS_EXPIRED', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(code)
    ? 'Xác minh chứng chỉ HTTPS thất bại. Kiểm tra CA QA, SAN và thời gian Windows.'
    : hints[code];
  return `[Lỗi] ${stage} [${code ?? 'DEMO_UNEXPECTED'}]${port}${childCode}${status}. ${hint ?? 'Bước này chưa hoàn tất. Mã lỗi và tên bước có thể dùng để đối chiếu.'}`;
}
