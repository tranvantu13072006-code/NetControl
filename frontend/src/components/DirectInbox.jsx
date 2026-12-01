import { useEffect, useState } from 'react';
import { api } from './auth.js';
import { ChatPanel } from './ChatPanel.jsx';

const unique = values => [...new Map(values.map(value => [value.userId, value])).values()];
export function DirectInbox({ auth, connection, command, subscribeDirectMessages, request, visible, onViewMessages, unreadConversation }) {
  const [peers, setPeers] = useState([]), [after, setAfter] = useState(null);
  const [conversations, setConversations] = useState([]), [before, setBefore] = useState(null);
  const [selected, setSelected] = useState(''), [error, setError] = useState('');
  const [visited, setVisited] = useState([]);
  function selectPeer(id) { setSelected(id); if (id) setVisited(previous => [...new Set([...previous, id])]); }
  useEffect(() => { if (request?.id) selectPeer(request.id); }, [request]);
  const [revision, setRevision] = useState(0), [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => subscribeDirectMessages(() => setRevision(value => value + 1)), [subscribeDirectMessages]);
  useEffect(() => {
    let cancelled = false;
    if (!connection.transportConnected) return;
    api('/api/direct/peers', { token: auth.token }).then(value => {
      if (!cancelled) { setPeers(previous => unique([...previous, ...value.peers])); setAfter(value.nextAfter); }
    }).catch(() => { if (!cancelled) setError('Không tải được danh sách Customer.'); });
    return () => { cancelled = true; };
  }, [auth.token, connection.transportConnected, refresh]);
  useEffect(() => {
    let cancelled = false;
    if (!connection.transportConnected) return;
    api('/api/direct/conversations', { token: auth.token }).then(value => {
      if (!cancelled) { setConversations(value.conversations); setBefore(value.nextBefore); setError(''); }
    }).catch(() => { if (!cancelled) setError('Không tải được danh sách hội thoại.'); });
    return () => { cancelled = true; };
  }, [auth.token, connection.transportConnected, revision, refresh]);
  // Paging uses an effect-scoped cancellation guard, including account unmount.
  const [page, setPage] = useState(null);
  useEffect(() => {
    let cancelled = false;
    if (!page) return;
    setLoading(true);
    api(page.path, { token: auth.token }).then(value => {
      if (cancelled) return;
      if (page.kind === 'peers') { setPeers(previous => unique([...previous, ...value.peers])); setAfter(value.nextAfter); }
      else { setConversations(previous => unique([...previous, ...value.conversations])); setBefore(value.nextBefore); }
    }).catch(() => { if (!cancelled) setError('Không tải được trang tiếp theo.'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [page, auth.token]);
  const contacts = unique([...(request?.id ? [{ userId: request.id, username: request.sender || `Customer #${request.id}` }] : []), ...peers, ...conversations]);
  return <section className="direct-inbox" aria-label="Chat Customer–Customer">
    <div className="section-heading"><h2>Chat với Customer khác</h2><button className="text-button" disabled={!connection.transportConnected} onClick={() => setRefresh(value => value + 1)}>Làm mới hội thoại</button></div>
    <label className="chat-select">Người nhận <select aria-label="Customer nhận tin" value={selected} onChange={event => selectPeer(event.target.value)}><option value="">Chọn Customer</option>{contacts.map(value => <option key={value.userId} value={value.userId}>{value.username}</option>)}</select></label>
    {after && <button className="text-button" disabled={loading} onClick={() => setPage({ kind: 'peers', path: `/api/direct/peers?after=${after}` })}>Tải thêm Customer</button>}
    <div className="conversation-list" aria-label="Danh sách hội thoại">{conversations.map(value => {
      const unread = unreadConversation?.('direct.message', value.userId);
      return <button className="text-button" key={value.userId} aria-pressed={selected === value.userId} onClick={() => selectPeer(value.userId)}>Hội thoại với {value.username}{unread > 0 && <small> · {unread} chưa đọc</small>}</button>;
    })}</div>
    {before && <button className="text-button" disabled={loading} onClick={() => setPage({ kind: 'conversations', path: `/api/direct/conversations?before=${before}` })}>Hội thoại cũ hơn</button>}
    {error && <p className="session-error" role="alert">{error}</p>}
    {visited.map(id => <div key={id} hidden={selected !== id}><ChatPanel auth={auth} peerId={id} peerName={contacts.find(value => value.userId === id)?.username} connection={connection} command={command} subscribeMessages={subscribeDirectMessages}
      visible={visible && selected === id} focusMessage={request?.id === id ? request.messageId : undefined} onViewMessages={onViewMessages} /></div>)}
  </section>;
}
