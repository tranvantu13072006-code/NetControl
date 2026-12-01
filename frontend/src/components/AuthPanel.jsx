import { useId, useState } from 'react';
import { api } from './auth.js';

export function AuthPanel({ auth, customer = false }) {
  const passwordId = useId();
  const [register, setRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  function changeMode(next) {
    setRegister(next); setMessage(''); setPassword(''); setShowPassword(false);
  }
  async function submit(event) {
    event.preventDefault(); setPending(true); setMessage('');
    try {
      if (register) {
        await api('/api/auth/register', { method: 'POST', body: { username, password } });
        setRegister(false); setPassword(''); setMessage('Đăng ký thành công. Hãy đăng nhập để sử dụng máy.');
      } else await auth.login({ username, password });
    } catch (cause) { setMessage(cause.code ? cause.message : 'Không kết nối được Server. Hãy thử lại.'); }
    finally { setPending(false); }
  }
  if (customer) return <div className="auth-panel customer-auth-panel">
    <div className="customer-auth-header"><span><i aria-hidden="true" /> KHU VỰC KHÁCH HÀNG</span><span className="customer-auth-header-mark" aria-hidden="true">✦</span></div>
    <div className="customer-auth-tabs" aria-label="Chọn hình thức truy cập">
      <button type="button" aria-label="Chọn chế độ đăng nhập" aria-pressed={!register} disabled={pending} onClick={() => changeMode(false)}><AuthSymbol name="login" /> Đăng nhập</button>
      <button type="button" aria-label="Chọn chế độ đăng ký" aria-pressed={register} disabled={pending} onClick={() => changeMode(true)}><AuthSymbol name="user" /> Đăng ký</button>
    </div>
    <div className="customer-auth-intro"><h2>{register ? 'Tạo tài khoản' : 'Đăng nhập máy trạm'}</h2>
      <p>{register ? 'Tạo tài khoản để bắt đầu sử dụng máy.' : 'Đăng nhập để bắt đầu phiên chơi của bạn.'}</p></div>
    <form onSubmit={submit}>
      <label>Tên đăng nhập<span className="customer-auth-field"><AuthSymbol name="user" /><input autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={event => setUsername(event.target.value)} placeholder="Tên đăng nhập" required minLength={1} maxLength={32} pattern="[a-zA-Z0-9_]{1,32}" disabled={pending} /></span></label>
      {register && <small className="customer-auth-hint">Dùng chữ không dấu, số hoặc dấu gạch dưới.</small>}
      <div className="auth-password-group"><label htmlFor={passwordId}>Mật khẩu</label><span className="auth-password customer-auth-field"><AuthSymbol name="lock" /><input id={passwordId} type={showPassword ? 'text' : 'password'} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} placeholder="Nhập mật khẩu" required minLength={1} maxLength={128} disabled={pending} /><button type="button" aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={showPassword} onClick={()=>setShowPassword(v=>!v)} disabled={pending}>{showPassword?'Ẩn':'Hiện'}</button></span></div>
      <button className="customer-auth-submit" disabled={pending}><AuthSymbol name={register?'user':'login'} />{pending ? 'Đang xử lý…' : register ? 'Tạo tài khoản' : 'Đăng nhập'}</button>
    </form>
    {(message || (!register && auth.error)) && <p className="auth-message" role="status">{message || auth.error}</p>}
    <div className="customer-auth-bottom"><span>{register?'Đã có tài khoản?':'Lần đầu đến NetControl?'}</span><button type="button" className="customer-auth-link" disabled={pending} onClick={() => changeMode(!register)}>{register?'Đăng nhập':'Đăng ký ngay'}</button></div>
  </div>;
  return <div className="auth-panel">
    <h2>{register ? 'Tạo tài khoản Customer' : customer ? 'Đăng nhập máy trạm' : 'Đăng nhập Admin'}</h2>
    <p>{customer ? 'Đăng nhập để nhận gói thời gian do Admin cấp.' : 'Sử dụng tài khoản quản trị để quản lý phiên và chi phí.'}</p>
    <form onSubmit={submit}>
      <label>Username<input autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} required minLength={1} maxLength={32} pattern="[a-zA-Z0-9_]{1,32}" disabled={pending} /></label>
      <div className="auth-password-group"><label htmlFor={passwordId}>Mật khẩu</label><span className="auth-password"><input id={passwordId} type={showPassword ? 'text' : 'password'} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} required minLength={1} maxLength={128} disabled={pending} /><button type="button" aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={showPassword} onClick={()=>setShowPassword(v=>!v)} disabled={pending}>{showPassword?'Ẩn':'Hiện'}</button></span></div>
      <button disabled={pending}>{pending ? 'Đang xử lý…' : register ? 'Đăng ký' : 'Đăng nhập'}</button>
    </form>
    {(message || auth.error) && <p className="auth-message" role="status">{message || auth.error}</p>}
    {customer && <button className="text-button" disabled={pending} onClick={() => { setRegister(value => !value); setMessage(''); setPassword(''); setShowPassword(false); }}>{register ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}</button>}
  </div>;
}

function AuthSymbol({name}) {
  if(name==='lock') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>;
  if(name==='login') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5M4 12h11m-4-4 4 4-4 4"/></svg>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>;
}

export function AccountBar({ auth, compact = false }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function logout() {
    setPending(true);
    try { await auth.logout(); } catch { setError('Chưa đăng xuất được trên Server. Hãy thử lại khi có kết nối.'); }
    finally { setPending(false); }
  }
  return <div className="account-bar">
    {compact && <span className="client-avatar" aria-hidden="true">{auth.user.username.slice(0, 1).toUpperCase()}</span>}
    <span className="account-name"><strong>{auth.user.username}</strong>{!compact && (auth.user.role === 'admin' ? ' · Admin' : ' · Customer')}</span>
    <button onClick={logout} disabled={pending}>{pending ? 'Đang xử lý…' : 'Đăng xuất'}</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}
