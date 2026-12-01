import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './auth.js';
import { CustomerSupport, supportCaseLabels, supportReplyTemplates, useSupportData } from './SmartSupport.jsx';
import { Icon } from './Workspace.jsx';

const merge = (previous, incoming) => [...new Map([...previous, ...incoming].map(message => [message.messageId, message])).values()]
  .sort((a, b) => BigInt(a.messageId) < BigInt(b.messageId) ? -1 : 1);
const chatTime = new Intl.DateTimeFormat('vi-VN', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });

// Mounted with an account/conversation key: identity changes discard state and late responses.
export function ChatPanel({ auth, customerId, peerId, peerName, connection, command, subscribeMessages, visible, onViewMessages, focusMessage,
  subscribeSupport, machineId, sessionState, navigate }) {
  const targetId = peerId || customerId;
  const historyPath = peerId ? `/api/direct/messages?peerId=${peerId}` : `/api/messages?customerId=${customerId}`;
  const [messages, setMessages] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const alive = useRef(false);
  const draft = useRef(null);
  const connected = connection.transportConnected;
  const messageList = useRef(null);
  const pinned = useRef(true), historyAnchor = useRef(null);
  const incomingType = peerId ? 'direct.message' : auth.user.role === 'admin' ? 'support.request' : 'support.reply';
  const customerSupport = !peerId && auth.user.role === 'customer' && Boolean(machineId);
  const supportPath = visible && !peerId && (customerSupport || subscribeSupport)
    ? customerSupport ? '/api/support' : '/api/support?customerId=' + encodeURIComponent(customerId)
    : null;
  const support = useSupportData(supportPath, auth, connection, subscribeSupport, customerSupport);
  const timeline = [...messages, ...(support.data?.entries ?? []).map(entry => ({
    messageId:'auto-'+entry.id, sentAt:entry.sentAt, senderRole:'automation', text:entry.reason,
  }))].sort((a,b)=>a.sentAt-b.sentAt);
  const newestMessage = timeline.at(-1)?.messageId;
  useLayoutEffect(() => {
    const list = messageList.current;
    if (!customerSupport || !visible || !list) return;
    const old = historyAnchor.current;
    if (old) {
      list.scrollTop = old.top + list.scrollHeight - old.height;
      historyAnchor.current = null;
    } else if (pinned.current) list.scrollTop = list.scrollHeight;
  }, [customerSupport, visible, newestMessage, timeline.length]);
  useEffect(() => {
    if (!visible || !onViewMessages || !messageList.current || typeof IntersectionObserver !== 'function') return;
    let pending = new Set(), timer;
    const list = messageList.current;
    const observer = new IntersectionObserver(entries => {
      if (document.visibilityState !== 'visible' || document.querySelector('dialog[open]')) return;
      for (const entry of entries) if (entry.intersectionRatio >= .35) pending.add(entry.target.dataset.notificationKey);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]') && pending.size) void onViewMessages([...pending].slice(0, 50));
        pending = new Set();
      }, 220);
    }, { threshold: .35 });
    function watch() { observer.disconnect(); list.querySelectorAll('[data-notification-key]').forEach(element => observer.observe(element)); }
    watch();
    document.addEventListener('visibilitychange', watch);
    return () => { clearTimeout(timer); observer.disconnect(); document.removeEventListener('visibilitychange', watch); };
  }, [messages, onViewMessages, visible]);
  useEffect(() => {
    if (!focusMessage || !visible) return;
    const row = [...(messageList.current?.children ?? [])].find(element => element.dataset.messageId === focusMessage);
    row?.scrollIntoView({ block: 'nearest' });
  }, [focusMessage, visible, messages]);
  useEffect(() => {
    alive.current = true;
    const unsubscribe = subscribeMessages(message => {
      const belongs = peerId ? [message.senderId, message.recipientId].includes(auth.user.userId) && [message.senderId, message.recipientId].includes(peerId) : message.customerId === customerId;
      if (alive.current && belongs) setMessages(previous => merge(previous, [message]));
    });
    return () => { alive.current = false; unsubscribe(); };
  }, [customerId, peerId, auth.user.userId, subscribeMessages]);
  useEffect(() => {
    let cancelled = false;
    if (!connected) return;
    setLoading(true);
    api(historyPath, { token: auth.token }).then(value => {
      if (!cancelled) {
        setMessages(previous => merge(previous, value.messages)); setNextBefore(value.nextBefore); setError('');
      }
    }).catch(cause => {
      if (!cancelled) { if (cause.code === 'UNAUTHENTICATED') auth.clear(); else setError('Không tải được lịch sử trò chuyện.'); }
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [auth.token, auth.clear, historyPath, connected, refresh]);
  async function more() {
    if (loading) return;
    setLoading(true);
    try {
      const value = await api(`${historyPath}&before=${nextBefore}`, { token: auth.token });
      if (alive.current) {
        const list = messageList.current;
        if (customerSupport && list && value.messages.length) historyAnchor.current = { top:list.scrollTop, height:list.scrollHeight };
        setMessages(previous => merge(previous, value.messages)); setNextBefore(value.nextBefore);
      }
    } catch { if (alive.current) setError('Không tải được tin nhắn cũ.'); }
    finally { if (alive.current) setLoading(false); }
  }
  async function send(event) {
    event.preventDefault();
    if (pending || !connected || !text.trim()) return;
    const normalized = text.trim();
    if (!draft.current || draft.current.text !== normalized) draft.current = { ...(peerId ? { peerId } : { customerId }), text: normalized, requestId: crypto.randomUUID() };
    setPending(true); setError('');
    try {
      const message = await command(peerId ? 'direct:send' : 'message:send', draft.current);
      if (alive.current) {
        pinned.current = true;
        if (message?.messageId) setMessages(previous => merge(previous, [message]));
        else if (message?.reason) support.reload();
        setText(''); draft.current = null;
      }
    } catch (cause) { if (alive.current) setError(cause.message); }
    finally { if (alive.current) setPending(false); }
  }
  const conversation = <>
    <div className="section-heading chat-thread-heading">
      <div>
        <h3>{peerId ? `Trò chuyện với ${peerName}` : auth.user.role === 'admin' ? 'Hội thoại Customer' : 'Nhắn tin với Admin'}</h3>
        {customerSupport && <p className="support-conversation-status" role="status" data-case-state={connected && support.data?.enabled ? support.data.conversation?.state ?? 'BOT_ACTIVE' : undefined}>
          <span className="chat-status-dot" aria-hidden="true" />
          {connected ? support.data?.enabled ? supportCaseLabels[support.data.conversation?.state ?? 'BOT_ACTIVE'] : 'Hội thoại với nhân viên'
            : 'Mất kết nối · Chưa thể gửi tin'}
        </p>}
      </div>
      <div className="chat-thread-tools">
        {customerSupport && <a className="quick-jump" href="#client-quick-actions">Thao tác nhanh</a>}
        {customerSupport && nextBefore && <button className="text-button" onClick={more} disabled={loading || !connected}>Tin nhắn cũ hơn</button>}
        <button className="text-button" disabled={!connected || loading} onClick={() => { setRefresh(value => value + 1); if (customerSupport) support.reload(); }}>Tải lại tin</button>
      </div>
    </div>
    {!customerSupport && <p className="history-note">Hội thoại theo tài khoản · {connected ? 'Đang kết nối' : 'Mất kết nối — chưa thể gửi tin'}</p>}
    {!customerSupport && support.data?.enabled && <p className="support-conversation-status" role="status">{supportCaseLabels[support.data.conversation?.state ?? 'BOT_ACTIVE']}</p>}
    {!customerSupport && nextBefore && <button className="text-button" onClick={more} disabled={loading || !connected}>Tin nhắn cũ hơn</button>}
    <ol ref={messageList} className="chat-messages" aria-label="Lịch sử trò chuyện" aria-live="polite" tabIndex={customerSupport ? 0 : undefined}
      onScroll={customerSupport ? event => {
        const list = event.currentTarget;
        pinned.current = list.scrollHeight - list.scrollTop - list.clientHeight < 64;
      } : undefined}>
      {timeline.map(message => <li key={message.messageId} data-message-id={message.messageId}
        data-notification-key={message.senderId && message.senderId !== auth.user.userId ? `${incomingType}:${message.messageId}` : undefined}
        className={`${message.senderRole === 'admin' || message.senderRole === 'automation' ? 'from-admin' : 'from-customer'} ${message.senderId === auth.user.userId ? 'from-self' : ''}`}
        data-sender={customerSupport ? message.senderRole : undefined}>
        <div><strong>{customerSupport && message.senderRole !== 'customer' && <Icon name={message.senderRole === 'admin' ? 'support' : 'zap'} size={13} />}
          {message.senderRole === 'automation' ? 'Hỗ trợ tự động' : message.senderRole === 'admin' ? 'Admin' : customerSupport && message.senderId === auth.user.userId ? 'Bạn' : message.senderName}</strong>
          <time dateTime={new Date(message.sentAt).toISOString()} title={customerSupport ? new Date(message.sentAt).toLocaleString('vi-VN') : undefined}>{customerSupport ? chatTime.format(message.sentAt) : new Date(message.sentAt).toLocaleString('vi-VN')}</time></div>
        <p>{message.text}</p>{message.senderId === auth.user.userId && <small className="message-sent">Đã lưu</small>}
      </li>)}
    </ol>
    {!timeline.length && <p className={customerSupport ? 'chat-empty history-note' : 'history-note'}>{loading ? 'Đang tải tin nhắn…' : 'Chưa có tin nhắn. Bạn có thể hỏi nhân viên tại đây.'}</p>}
  </>;
  const composer = <>
    {!customerSupport && support.error && <p className="session-error" role="alert">{support.error}</p>}
    {error && <p className="session-error" role="alert">{error}</p>}
    <form className="chat-form" onSubmit={send}>
      {support.data?.enabled && auth.user.role === 'admin' && <details><summary>Mẫu trả lời</summary>
        <div className="support-action-grid">{supportReplyTemplates.map(value => <button type="button" key={value} onClick={() => setText(value)}>{value}</button>)}</div>
      </details>}
      <label className={customerSupport ? 'sr-only' : undefined} htmlFor={`chat-${peerId ? 'direct-' : ''}${targetId}`}>Tin nhắn</label>
      <textarea id={`chat-${peerId ? 'direct-' : ''}${targetId}`} value={text} onChange={event => setText(event.target.value)} maxLength={2000} disabled={pending} placeholder={customerSupport ? 'Nhắn cho nhân viên…' : 'Nhập tin nhắn văn bản…'} rows={customerSupport ? 2 : 3} />
      <div><small>{text.length}/2000 ký tự</small><button className="primary-button" disabled={!connected || pending || !text.trim()}>
        {customerSupport && <Icon name="send" size={16} />}{pending ? 'Đang gửi…' : 'Gửi tin'}</button></div>
    </form>
  </>;
  return <section className={`chat-panel${customerSupport ? ' client-chat' : ''}`} aria-label={peerId ? 'Hội thoại Customer' : 'Hội thoại riêng'}>
    {customerSupport ? <>
      <div className="chat-thread">{conversation}<div className="chat-thread-footer">{composer}</div></div>
      <CustomerSupport auth={auth} machineId={machineId} connection={connection} sessionState={sessionState}
        navigate={navigate} state={support.data} loadError={support.error} reload={support.reload} />
    </> : <>{conversation}{composer}</>}
  </section>;
}
