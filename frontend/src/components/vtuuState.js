export const VTUU_OPERATIONAL = new Set(['ERROR','FALLBACK','PROCESSING','RETRIEVING','CALCULATING','RESPONDING','SUCCESS','NEEDS_CLARIFICATION']);
export function vtuuState(operation,typing,decoration){
  if(VTUU_OPERATIONAL.has(operation)) return operation;
  if(typing) return 'USER_TYPING';
  return ['HOVER','CURIOUS','GREETING','SLEEPING','WAKING'].includes(decoration)?decoration:'IDLE';
}
export const vtuuStageLabels={received:'Đã nhận câu hỏi',understanding:'Đang hiểu yêu cầu',checking_permissions:'Đang kiểm tra quyền',retrieving:'Đang tra cứu dữ liệu',calculating:'Đang tính toán',preparing:'Đang chuẩn bị câu trả lời'};
export const vtuuStageState={received:'PROCESSING',understanding:'PROCESSING',checking_permissions:'PROCESSING',retrieving:'RETRIEVING',calculating:'CALCULATING',preparing:'RESPONDING'};
