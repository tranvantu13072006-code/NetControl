export function TransferHistory({ transfers, nextBefore, loadMore }) {
  return <div className="history-section">
    <div className="history-scroll"><table className="history-table"><thead><tr><th>Phiên</th><th>Chuyển máy</th><th>Thời điểm</th><th>Admin thực hiện</th></tr></thead>
      <tbody>{transfers.map(transfer => <tr key={transfer.transferId}>
        <td>#{transfer.sessionId}</td><td>{transfer.fromMachineId} → {transfer.toMachineId}</td>
        <td>{new Date(transfer.transferredAt).toLocaleString('vi-VN')}</td><td>{transfer.adminUsername}</td>
      </tr>)}</tbody></table></div>
    {!transfers.length && <p className="history-empty">Chưa có lượt chuyển máy.</p>}
    {nextBefore && <button className="text-button" onClick={() => loadMore(nextBefore)}>Xem các lượt chuyển trước</button>}
  </div>;
}
