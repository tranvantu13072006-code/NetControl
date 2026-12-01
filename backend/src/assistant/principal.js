import { AccessError } from '../auth.js';

export function checkPrincipal(principal) {
  if (!principal || !['customer','admin'].includes(principal.role) || typeof principal.userId !== 'string')
    throw new AccessError(401,'UNAUTHENTICATED','Vui lòng đăng nhập lại.');
  return principal;
}
export function assistantPrincipal(user) {
  return checkPrincipal({...user,permissions:user.role==='admin'
    ? ['public.read','own.read','analytics.read','business.read','support.read']
    : ['public.read','own.read']});
}
