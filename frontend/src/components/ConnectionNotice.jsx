export function ConnectionNotice({ connection }) {
  if (!['stale', 'offline'].includes(connection.status)) return null;
  const text = connection.status === 'stale'
    ? 'Dữ liệu phiên chưa được xác minh. Chọn Đồng bộ lại trước khi thao tác.'
    : 'Mất kết nối Server. Hệ thống sẽ xác minh phiên sau khi kết nối lại.';
  return <div role="note" className={`connection-notice connection-${connection.status}`}>{text}</div>;
}
