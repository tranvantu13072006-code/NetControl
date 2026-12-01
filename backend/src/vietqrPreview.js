import { AccessError } from './auth.js';
import { isLoopbackAddress, isLoopbackRequest } from './loopback.js';
import { previewQrFor, readMbPreviewRecipient, storedQrUrl } from './vietqr.js';

const previewPath = '/api/admin/vietqr-preview/';
const records = new Map([
  ['order', `SELECT total_vnd AS amountVnd, payment_reference AS reference
    FROM orders WHERE order_id = ? AND payment_method = 'bank_transfer'`],
  ['extension', `SELECT amount_vnd AS amountVnd, transfer_reference AS reference
    FROM session_extensions WHERE extension_id = ? AND payment_method = 'bank_transfer'`],
]);

export function registerVietQrPreview(app, { pool, auth, listeningAddress, env = process.env }) {
  const recipient = readMbPreviewRecipient(env);
  app.get(`${previewPath}:kind/:id`, (request, _response, next) => {
    if (!request.path.startsWith(previewPath) || !isLoopbackAddress(listeningAddress()) || !isLoopbackRequest(request)) {
      throw new AccessError(404, 'NOT_FOUND', 'Xem trước VietQR chỉ khả dụng trên localhost khi chạy chế độ phát triển.');
    }
    next();
  }, auth.middleware('admin'), async (request, response) => {
    const { kind, id } = request.params;
    const query = records.get(kind);
    if (!query || !/^[1-9]\d{0,19}$/.test(id) || Object.keys(request.query).length) {
      throw new AccessError(400, 'INVALID_PREVIEW_RECORD', 'Chọn loại giao dịch và nhập mã bản ghi hợp lệ.');
    }
    if (!recipient) throw new AccessError(503, 'PREVIEW_CONFIGURATION', 'Cấu hình MB Bank chưa hợp lệ. Kiểm tra backend/.env và khởi động lại Backend.');
    const [[row]] = await pool.execute(query, [id]);
    if (!row) throw new AccessError(404, 'PREVIEW_RECORD_NOT_FOUND', 'Không tìm thấy bản ghi chuyển khoản có mã này.');
    const qrUrl = storedQrUrl(record => previewQrFor(kind, record, recipient), row);
    if (!qrUrl) throw new AccessError(422, 'INVALID_PREVIEW_SNAPSHOT', 'Bản ghi thiếu số tiền hợp lệ hoặc mã tham chiếu chuyển khoản.');

    response.set('Cache-Control', 'no-store').json({
      kind, id, amountVnd: row.amountVnd, reference: row.reference,
      bankName: recipient.bankName, accountName: recipient.accountName, qrUrl,
    });
  });
}
