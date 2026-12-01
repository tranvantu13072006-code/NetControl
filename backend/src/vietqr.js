// VietQR Quick Link: https://www.vietqr.io/qr-dong
export function validPaymentAmount(amount) {
  return Number.isSafeInteger(amount) && amount >= 1 && amount <= 2000000000;
}

const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
function validRecipient({ bankBin, accountNumber, accountName }) {
  return matches(bankBin, /^\d{6}$/) && matches(accountNumber, /^[A-Za-z0-9]{1,19}$/) &&
    matches(accountName, /^[A-Z ]{5,50}$/) && accountName.trim().length > 0;
}
const configuredRecipient = env => ({ bankBin: env.VIETQR_BANK_BIN, accountNumber: env.VIETQR_ACCOUNT_NUMBER, accountName: env.VIETQR_ACCOUNT_NAME });
const orderReference = /^NCORD[A-F0-9]{20}$/;
const extensionReference = /^NCEXT[A-F0-9]{20}$/;

export function readMbPreviewRecipient(env = process.env) {
  const recipient = configuredRecipient(env);
  return recipient.bankBin === '970422' && validRecipient(recipient) ? { ...recipient, bankName: 'MB Bank' } : null;
}

class InvalidQrSnapshot extends Error {
  constructor() { super('INVALID_QR_SNAPSHOT'); }
}

// An invalid older record should remain readable for manual reconciliation.
export function storedQrUrl(build, record) {
  try { return build(record); }
  catch (error) {
    if (error instanceof InvalidQrSnapshot) return null;
    throw error;
  }
}

export async function loadPaymentConfig(env = process.env, fetchBanks = async () => {
  const response = await fetch('https://api.vietqr.io/v2/banks', { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error('BANK_CATALOG');
  return response.json();
}) {
  const mode = env.PAYMENT_MODE || 'demo';
  if (mode === 'demo') return { mode, message: 'DEMO · Thanh toán mô phỏng. Không chuyển tiền thật.' };
  const error = message => ({ mode: 'error', message });
  if (mode !== 'live') return error('PAYMENT_MODE cần là demo hoặc live.');
  const recipient = configuredRecipient(env);
  if (!validRecipient(recipient)) return error('Cấu hình VietQR không hợp lệ: cần BIN ngân hàng 6 số, tài khoản 1–19 ký tự chữ/số và tên không dấu viết hoa 5–50 ký tự.');
  try {
    const catalog = await fetchBanks();
    if (catalog?.code !== '00' || !Array.isArray(catalog.data)) throw new Error('BANK_CATALOG');
    const bank = catalog.data.find(row => row?.bin === recipient.bankBin && row.transferSupported === 1);
    if (!bank) return error('BIN không thuộc ngân hàng hỗ trợ chuyển khoản trong danh mục VietQR.');
    if (typeof bank.name !== 'string' || !bank.name.trim()) throw new Error('BANK_CATALOG');
    return { mode, ...recipient, bankName: bank.name, message: 'QR hỗ trợ chuyển khoản. Admin đối chiếu bằng công cụ ngân hàng bên ngoài; NetControl không xác minh giao dịch.' };
  } catch { return error('Không kiểm tra được danh mục ngân hàng VietQR. Kiểm tra kết nối rồi restart Backend; chưa tạo yêu cầu mới.'); }
}

function paymentQr(data, amount, reference, pattern) {
 const {bankBin,accountNumber,accountName}=data;
 if (!validRecipient(data) || !validPaymentAmount(amount) || !matches(reference, pattern)) throw new InvalidQrSnapshot();
 const url=new URL(`https://img.vietqr.io/image/${bankBin}-${accountNumber}-compact2.svg`);
 url.search=new URLSearchParams({amount:String(amount),addInfo:reference,accountName}).toString();
 return url.toString();
}
export function qrFor(extension) {
 if(extension.paymentMode!=='live' || extension.paymentMethod==='cash') return null;
 return paymentQr(extension,extension.amountVnd,extension.transferReference,extensionReference);
}
export function orderQrFor(order) {
 if(order.paymentMode!=='live' || order.paymentMethod==='cash') return null;
 return paymentQr(order,order.totalVnd,order.paymentReference,orderReference);
}

export function previewQrFor(kind, row, recipient) {
  const pattern = kind === 'order' ? orderReference : extensionReference;
  return paymentQr(recipient, row.amountVnd, row.reference, pattern);
}
