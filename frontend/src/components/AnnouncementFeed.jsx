import { useEffect, useState } from 'react';

export function AnnouncementFeed({ subscribeAnnouncements }) {
  const [items, setItems] = useState([]);
  useEffect(() => subscribeAnnouncements(value => setItems(previous => [...new Map([...previous, value].map(item => [item.announcementId, item])).values()].slice(-50))), [subscribeAnnouncements]);
  return <details className="announcement-feed" aria-label="Thông báo hệ thống">
    <summary>Thông báo trong lần mở trang này <span className="feed-count">{items.length} thông báo</span></summary>
    <p className="history-note">Thông báo từ Admin theo máy. Tải lại trang sẽ xóa danh sách này.</p>
    {!items.length && <p className="history-note">Chưa có thông báo mới.</p>}
    <ol className="chat-messages" aria-live="polite">{items.map(item => <li key={item.announcementId}><div><strong>Thông báo Admin</strong><time>{new Date(item.sentAt).toLocaleString('vi-VN')}</time></div><p>{item.text}</p></li>)}</ol>
  </details>;
}
