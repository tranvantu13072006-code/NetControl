import { useEffect, useRef, useState } from 'react';
import { api, money } from './auth.js';

const terminal = new Set(['committed', 'rejected']);
const operationPath = '/api/admin/handoff-operations/';
const fields = ['operationId', 'sessionId', 'fromMachineId', 'toMachineId'];
const matches = (request, result) => fields.every(key => typeof request[key] === 'string' && request[key] === result?.[key]);

function savedRequest(key) {
  try {
    const request = JSON.parse(sessionStorage.getItem(key));
    return request && matches(request, request) ? { request, status: 'unknown' } : null;
  } catch { return null; }
}

export function useHandoffOperation({ enabled, unavailable, canSend, connected, generation, command, auth }) {
  const key = 'netcontrol:handoff:' + auth.user.userId;
  const [record, setRecord] = useState(() => savedRequest(key));
  const current = useRef(record);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  function update(value) { current.current = value; setRecord(value); }
  function terminalResult(request, operation) {
    if (!matches(request, operation) || !terminal.has(operation.status)) return false;
    update({ request, operation, status: operation.status });
    return true;
  }
  async function lookup(request) {
    try {
      const { operation } = await api(operationPath + encodeURIComponent(request.operationId), {
        token: auth.token, signal: AbortSignal.timeout(5000),
      });
      if (!terminalResult(request, operation)) update({ request, status: 'unknown' });
    } catch (error) {
      update({ request, status: error.code === 'HANDOFF_NOT_FOUND' ? 'unseen' : 'unknown' });
    }
  }
  async function run(request, action) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try { await action(request); }
    finally { locked.current = false; setBusy(false); }
  }
  function check() {
    const active = current.current;
    if (active && !terminal.has(active.status) && connected) return run(active.request, lookup);
  }
  useEffect(() => { check(); }, [connected, generation]);

  async function send(request) {
    update({ request, status: 'unknown' });
    try {
      const operation = await command('session:transfer', request);
      if (!terminalResult(request, operation)) await lookup(request);
    } catch (error) {
      if (!terminalResult(request, error.operation)) await lookup(request);
    }
  }
  async function submit(payload) {
    if (!enabled || !canSend || locked.current || current.current) return;
    if (!globalThis.crypto?.randomUUID) throw new Error('Mở NetControl qua HTTPS để xác nhận chuyển phiên.');
    const request = { ...payload, operationId: globalThis.crypto.randomUUID() };
    try { sessionStorage.setItem(key, JSON.stringify(request)); } catch { /* The current dialog still shows the operation ID. */ }
    return run(request, send);
  }
  function retry() {
    const active = current.current;
    if (enabled && canSend && active?.status === 'unseen') return run(active.request, send);
  }
  function dismiss() {
    if (locked.current || !terminal.has(current.current?.status)) return;
    try { sessionStorage.removeItem(key); } catch { /* There may be no readable browser storage. */ }
    update(null);
  }
  return { enabled, unavailable, record, busy, check, submit, retry, dismiss, canRetry: enabled && canSend && record?.status === 'unseen' };
}

export function HandoffOperation({ handoff }) {
  const { record, busy, check, retry, dismiss, canRetry } = handoff;
  if (!record) return null;
  const { request, status, operation } = record;
  const resolved = terminal.has(status);
  const labels = { committed: 'Server đã xác nhận chuyển phiên', rejected: 'Server từ chối chuyển phiên',
    unknown: 'Chưa xác minh được kết quả chuyển phiên', unseen: 'Server chưa ghi nhận kết quả' };
  const session = operation?.result?.session;
  return <section className="notice handoff-operation" aria-label="Kết quả chuyển phiên">
    <div role="status">
      <strong>{labels[status]}</strong>
      <p>Phiên #{request.sessionId} · {request.fromMachineId} → {request.toMachineId}</p>
      <small>Mã thao tác <code>{request.operationId}</code></small>
      {session && <p>Hạn phiên lúc chuyển {new Date(session.expiresAt).toLocaleString('vi-VN')} · Giá {money(session.priceVnd)}</p>}
      {status === 'rejected' && <p>{operation.result.message}</p>}
      {status === 'unseen' && <p>Kiểm tra kết quả hoặc xác nhận gửi lại cùng mã khi trạng thái phiên đã đồng bộ.</p>}
    </div>
    <div className="session-actions">
      {!resolved && <button className="text-button" type="button" onClick={check} disabled={busy}>Kiểm tra kết quả</button>}
      {canRetry && <button type="button" onClick={retry} disabled={busy}>Xác nhận gửi lại cùng mã</button>}
      {resolved && <button className="text-button" type="button" onClick={dismiss}>Đóng kết quả</button>}
    </div>
  </section>;
}
