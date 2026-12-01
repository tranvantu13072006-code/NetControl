export function assistantRemaining(expiresAt,serverNow,receivedAt,now){
  if(![expiresAt,serverNow,receivedAt,now].every(Number.isFinite))return null;
  return Math.max(0,Math.ceil((expiresAt-serverNow-Math.max(0,now-receivedAt))/1000));
}

export function assistantProviderNotice(code){
  if(!code)return '';
  if(/PERMISSION_BLOCKED/.test(code))return 'Model đang bị chặn trong project Groq. Nhờ Admin kiểm tra quyền model; lượt này dùng hỗ trợ tại máy.';
  if(/429|RATE_LIMIT|REQUEST_LIMIT|QUOTA/.test(code))return 'Groq đang giới hạn quota. Lượt này dùng hỗ trợ tại máy, không tự thử lại hoặc chuyển dịch vụ trả phí.';
  if(/INVALID_API_KEY|HTTP_401/.test(code))return 'Groq từ chối khóa truy cập. Nhờ Admin cấu hình lại; lượt này dùng hỗ trợ tại máy.';
  if(code==='CLOUD_SENSITIVE_INPUT_BLOCKED')return 'Câu hỏi có dấu hiệu chứa thông tin xác thực nên được giữ tại máy, không gửi Groq.';
  if(/TIMEOUT/.test(code))return 'Groq hết thời gian chờ; lượt này dùng hỗ trợ tại máy.';
  return 'Groq chưa lập được yêu cầu hợp lệ; lượt này dùng hỗ trợ tại máy. Bạn có thể hỏi lại hoặc nhắn Admin.';
}
