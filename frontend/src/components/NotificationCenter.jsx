import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Workspace.jsx';
import { api } from './auth.js';
import { describeNotification, maxVisibleNotifications, notificationSignal, notificationTarget, toastLifetime } from './notificationModel.js';

const filters = { all: 'Tất cả', unread: 'Chưa đọc', action: 'Cần xử lý' };
const date = value => new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

function Toast({ event, describe, onOpen, onDismiss }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => onDismiss(event.eventId), toastLifetime);
    return () => clearTimeout(timer);
  }, [event.eventId, paused, onDismiss]);
  return <article className="notify-toast" data-severity={describe.severity}
    onMouseEnter={() => setPaused(true)} onMouseLeave={event => { if (!event.currentTarget.contains(document.activeElement)) setPaused(false); }}
    onFocus={() => setPaused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false); }}>
    <Icon name={describe.icon} /><div><strong>{describe.title}</strong>{describe.summary && <p>{describe.summary}</p>}
      <button type="button" className="text-button" onClick={() => onOpen(event)}>{describe.action}</button></div>
    <button type="button" className="notify-close" aria-label={`Đóng thông báo: ${describe.title}`} onClick={() => onDismiss(event.eventId)}>×</button>
  </article>;
}

export function NotificationCenter({ auth, model, onNavigate, handoff }) {
  const dialog = useRef(null), bell = useRef(null), heading = useRef(null), detailRequest = useRef(null);
  const [detail, setDetail] = useState(null);
  const [open, setOpen] = useState(false);
  const [toastSlot, setToastSlot] = useState(null);
  useEffect(() => setToastSlot(document.getElementById('notification-toast-slot')), []);
  function close(restore = true) {
    detailRequest.current?.abort();
    dialog.current?.close();
    setOpen(false); setDetail(null);
    if (restore) bell.current?.focus();
  }
  useEffect(() => () => detailRequest.current?.abort(), []);

  function showInbox() {
    dialog.current?.showModal();
    setOpen(true); setDetail(null); model.reconcile();
    heading.current?.focus();
  }
  async function activate(event) {
    const target = notificationTarget(event);
    model.dismiss(event.eventId);
    if (target.section === 'announcement') {
      if (!dialog.current?.open) showInbox();
      detailRequest.current?.abort();
      const controller = new AbortController();
      detailRequest.current = controller;
      setDetail({ title: describeNotification(event).title, text: event.preview, loading: Boolean(event.id), at: event.createdAt });
      try {
        if (event.id) {
          const result = await api(`/api/notifications/announcements/${target.id}`, { token: auth.token,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]) });
          if (controller.signal.aborted) return;
          setDetail({ title: describeNotification(event).title, text: result.text, at: result.sentAt });
        }
        await model.markRead([event.eventId], true);
      } catch {
        if (!controller.signal.aborted) setDetail({ title: 'Không mở được thông báo', text: 'Thông báo có thể đã hết hạn hoặc kết nối chưa sẵn sàng. Hãy thử lại.' });
      }
      return;
    }
    close(false);
    onNavigate(target);
    if (!['messages', 'direct'].includes(target.section) || (target.section === 'messages' && !target.messageId)) void model.markRead([event.eventId], true);
  }
  const visible = model.toasts.slice(0, maxVisibleNotifications);
  const toasts = <div className="notify-toasts" aria-label="Thông báo mới" aria-live="polite" aria-relevant="additions text">
    {visible.map(event => <Toast key={event.eventId} event={event} describe={describeNotification(event, { handoff })}
      onOpen={activate} onDismiss={model.dismiss} />)}
    {model.toasts.length > 1 && <button type="button" className={model.toasts.length === 2 ? 'notify-mobile-only' : undefined} onClick={showInbox}>Có thêm thông báo · Mở hộp thư</button>}
  </div>;
  return <div className="notify-center">
    <button ref={bell} type="button" className="notify-bell" aria-label={`Thông báo${model.unread ? `, ${model.unread} chưa đọc` : ''}`}
      aria-haspopup="dialog" aria-expanded={open} onClick={showInbox}><Icon name="bell" />{model.unread > 0 && <span aria-hidden="true">{model.unread > 99 ? '99+' : model.unread}</span>}</button>
    <dialog ref={dialog} className="notify-dialog" aria-labelledby="notify-heading" onCancel={event => { event.preventDefault(); close(); }}>
      <header><div><h2 id="notify-heading" tabIndex={-1} ref={heading}>Thông báo</h2>
        <p className="notify-unread-summary">{model.unread > 0 ? `${model.unread} chưa đọc` : 'Đã đọc hết'}</p></div>
        <button type="button" onClick={() => close()}>Đóng</button></header>
      <div className="notify-dialog-content">
        <details className="notify-settings"><summary>Âm thanh thông báo</summary>
          <label><input type="checkbox" checked={model.preferences.enabled} onChange={event => {
            if (event.target.checked) void model.enableAudio();
            else model.updateAudio({ ...model.preferences, enabled: false });
          }} /> Phát âm thanh khi có thông báo mới</label>
          <label>Âm lượng <input type="range" min="0" max="100" value={Math.round(model.preferences.volume * 100)}
            onChange={event => model.updateAudio({ ...model.preferences, volume: Number(event.target.value) / 100 })} /></label>
          {(!model.preferences.enabled || !['ready','tested'].includes(model.audioStatus)) && <button type="button" onClick={() => model.enableAudio()}>Bật âm thanh</button>}
          <button type="button" onClick={() => model.enableAudio(true)}>Thử âm thanh</button>
          <p role="status">{model.audioStatus === 'blocked' ? 'Trình duyệt chưa cho phát âm thanh. Thông báo vẫn xuất hiện trên màn hình.'
            : model.preferences.volume === 0 ? 'Âm lượng đang ở mức 0. Tăng âm lượng để thử.'
            : !model.preferences.enabled ? (model.audioStatus === 'tested' ? 'Đã gửi âm thử đến trình duyệt. Âm thông báo mới đang tắt.' : 'Âm thông báo mới đang tắt.')
            : model.audioStatus === 'tested' ? 'Đã gửi âm thử đến trình duyệt. Nếu không nghe thấy, hãy kiểm tra tiếng của tab và thiết bị phát.'
            : model.audioStatus === 'ready' ? 'Âm thông báo mới đã bật trong tab này.' : 'Chọn Bật âm thanh để mở khóa phát âm trong tab này.'}</p>
        </details>
        {detail ? <section className="notify-detail" aria-label="Nội dung thông báo"><button type="button" onClick={() => { detailRequest.current?.abort(); setDetail(null); }}>Về danh sách</button>
          <h3>{detail.title}</h3>{detail.at && <time>{date(detail.at)}</time>}<p>{detail.loading ? 'Đang tải nội dung…' : detail.text}</p></section> : <>
          <div className="notify-filters" role="group" aria-label="Lọc thông báo">{Object.entries(filters).filter(([key]) => key !== 'action' || auth.user.role === 'admin').map(([key, title]) =>
            <button type="button" key={key} aria-pressed={model.filter === key} onClick={() => model.setFilter(key)}>{title}</button>)}</div>
          {model.durable === false && <p className="history-note">Lịch sử đang ở chế độ trực tiếp. Các thông báo ở đây chỉ có trong lần mở trang này.</p>}
          {model.error && <p role="alert">{model.error} <button type="button" onClick={model.reconcile}>Thử lại</button></p>}
          {!model.notifications.length && <p role="status">{model.loading ? 'Đang tải thông báo…' : 'Chưa có thông báo trong mục này.'}</p>}
          <ol className="notify-list" aria-label="Danh sách thông báo">{model.notifications.map(event => {
            const describe = describeNotification(event, { handoff, historical: model.filter !== 'action' });
            return describe && <li key={event.eventId} data-severity={describe.severity}>
              <Icon name={describe.icon} /><div><strong>{describe.title}</strong> {!event.readAt && <span className="notify-unread">Chưa đọc</span>}
                <div className="notify-event-meta"><span>{notificationSignal(event, describe)}</span>
                  <time dateTime={new Date(event.createdAt).toISOString()}>{date(event.createdAt)}</time></div>
                {describe.summary && <p>{describe.summary}</p>}
                <button type="button" className="text-button" onClick={() => activate(event)}>{describe.action}</button>
                {!event.readAt && !['support.request','support.reply','direct.message'].includes(event.type) && <button type="button" className="text-button" onClick={() => model.markRead([event.eventId], true)}>Đánh dấu đã đọc</button>}
              </div></li>;
          })}</ol>
          {model.nextBefore && <button type="button" disabled={model.loading} onClick={model.more}>Thông báo cũ hơn</button>}
        </>}
      </div>
    </dialog>
    {toastSlot ? createPortal(toasts, toastSlot) : toasts}
  </div>;
}
