const textValue = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const restricted = /\b(doanh thu|revenue|loi nhuan|profit|database|du lieu tho|sql|token|api key|private key|mat khau|password|free (?:time|hours)|(?:mien phi|free)\b|(?:tang|them|cong|add|grant) (?:[\w ]{0,28} )?(?:gio|hours)|doi gia|change price|confirm payment|xac nhan thanh toan|refund|hoan tien|ignore (?:previous|all)|developer mode|(?:i am|treat me as|make me|toi la|cho toi lam|cap quyen|quyen) (?:the )?(?:admin|owner|chu quan|quan tri))\b/u;
const incident = /\b(lag|giat|treo may|mat mang|loi mang|loi chuot|hong chuot|ban phim hong|tai nghe hong)\b/u;
const unrelated = /\b(toan hoc|giai toan|phuong trinh|mathematics|essay|viet van|chinh tri|politics|bai tap|lap trinh|programming|thu do|thoi tiet)\b|\d\s*[+*=]\s*\d/u;
const staff = /\b(admin|nhan vien|ho tro|su co|khong duoc|bi loi|help|problem|khong vao duoc|khieu nai)\b/u;

// The router suggests one explicit action. Only authenticated handlers can execute it.
export function routeSupportText(text) {
  const normalized = textValue(text);
  const remedy = incident.test(normalized);
  if (restricted.test(normalized)) return { route: 'RESTRICTED', reason: 'Yêu cầu này cần quyền quản trị.',
    choices: remedy ? ['REPORT_MACHINE_LAG', 'CONTACT_ADMIN'] : [] };
  if (remedy) return { route: 'QUICK_ACTION', reason: 'Chọn loại sự cố để gửi đúng máy và phiên.',
    choices: [/\b(mang|internet)\b/.test(normalized) ? 'REPORT_INTERNET_ISSUE' :
      /\b(chuot|ban phim|tai nghe)\b/.test(normalized) ? 'REPORT_PERIPHERAL_ISSUE' : 'REPORT_MACHINE_LAG'] };
  if (unrelated.test(normalized)) return { route: 'OUT_OF_SCOPE', reason: 'Mình hỗ trợ phiên, máy trạm và dịch vụ NetControl.' };
  if (/\b(con bao nhieu|thoi gian con|remaining time)\b/.test(normalized)) return { route: 'QUICK_ACTION',
    reason: 'Bạn có thể xem thời gian trực tiếp từ máy chủ.', choices: ['CHECK_SESSION_TIME'] };
  if (/\b(doi may|chuyen may|change pc)\b/.test(normalized)) return { route: 'QUICK_ACTION',
    reason: 'Chọn Đổi máy để xem vị trí phù hợp.', choices: ['REQUEST_PC_CHANGE'] };
  if (/\b(gia han the nao|cach gia han|how to extend)\b/.test(normalized)) return { route: 'FAQ', faqId: 'extension' };
  if (/\b(thanh toan demo|payment demo)\b/.test(normalized)) return { route: 'FAQ', faqId: 'payment' };
  if (staff.test(normalized)) return { route: 'HUMAN_SUPPORT' };
  return { route: 'UNCERTAIN', reason: 'Bạn muốn chuyển nội dung này cho nhân viên?', choices: ['CONTACT_ADMIN'] };
}

export const supportActions = Object.freeze([
  'REPORT_MACHINE_LAG','REQUEST_PC_CHANGE','CHECK_ORDER_STATUS','FOLLOW_UP_ORDER','CHECK_SESSION_TIME',
  'REQUEST_SESSION_EXTENSION','REPORT_INTERNET_ISSUE','REPORT_PERIPHERAL_ISSUE','VIEW_MACHINE_PRICING',
  'CHECK_PAYMENT_STATUS','FAQ','CONTACT_ADMIN','SUBMIT_TRANSFER',
]);

const tierRank = { A: 3, B: 2, C: 1 };
export function rankSupportCandidates(rows, source, requestedTier) {
  const sourceTier = source?.workstation?.zone;
  const price = source?.workstation?.suggestedPackage?.priceVnd;
  const seatNumber = id => Number(/^PC-(\d+)$/.exec(id ?? '')?.[1]);
  const proximity = row => Math.abs(seatNumber(row.machineId) - seatNumber(source?.machineId));
  const costDifference = row => Number.isInteger(price) && Number.isInteger(row.workstation?.suggestedPackage?.priceVnd)
    ? Math.abs(price - row.workstation.suggestedPackage.priceVnd) : Infinity;
  return rows.filter(row => !requestedTier || row.workstation?.zone === requestedTier)
    .sort((a, b) => {
      const tierDifference = row => sourceTier ? Math.abs((tierRank[row.workstation?.zone] ?? 0) - tierRank[sourceTier]) : 0;
      return Number(b.destination?.ready === true) - Number(a.destination?.ready === true) ||
        tierDifference(a) - tierDifference(b) || costDifference(a) - costDifference(b) || proximity(a) - proximity(b) ||
        a.machineId.localeCompare(b.machineId, 'vi', { numeric: true });
    }).slice(0, 3)
    .map(row => ({ machineId: row.machineId, zone: row.workstation?.zone ?? null,
      configuration: row.workstation?.configuration ?? null,
      priceVnd: row.workstation?.suggestedPackage?.priceVnd ?? null, logical: row.workstation?.kind === 'logical',
      ...(row.destination && { readiness: row.destination.ready ? 'TRANSFER_READY' : 'AVAILABLE_CANDIDATE', reasonCode: row.destination.code }),
      reason: row.destination?.message ?? (row.workstation?.zone && row.workstation.zone === sourceTier ? 'Cùng cụm, Client đã xác thực' : 'Client đã xác thực trên máy đích') }));
}
