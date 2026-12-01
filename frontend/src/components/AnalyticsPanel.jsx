import { useEffect, useState } from 'react';
import { api, money } from './auth.js';
import { BarChart, DonutChart } from './Charts.jsx';

const financialSeries = [
  { key: 'sessions', label: 'Phiên sử dụng', color: 'var(--state-active)' },
  { key: 'renewals', label: 'Gia hạn', color: 'var(--state-renewal)' },
  { key: 'food', label: 'Dịch vụ', color: 'var(--state-available)' },
];
const sessionSeries = [{ key: 'sessions', label: 'Số phiên mở', color: 'var(--state-active)' }];
const timeZone = 'Asia/Ho_Chi_Minh';
const displayDay = iso => iso.split('-').reverse().join('/');

export function AnalyticsCharts({ data, statusMessage = 'Đang chờ dữ liệu thống kê.', attention }) {
  const recorded = data?.days.map(day => ({
    label: day.date,
    ...Object.fromEntries(financialSeries.map(series => [series.key, day[series.key].recordedVnd])),
  }));
  const composition = data && financialSeries.map(series => ({
    ...series, value: data.totals[series.key].recordedVnd,
  }));
  const activity = data?.days.map(day => ({ label: day.date, sessions: day.sessions.count }));
  const placeholder = title => <section className="chart-panel surface">
    <h3>{title}</h3><p className="chart-empty">{statusMessage}</p>
  </section>;

  return <>
    <div className={attention ? 'analytics-priority with-attention' : 'analytics-priority'}>
    {data ? <BarChart title="Giá trị ghi nhận theo ngày"
      description="Phiên theo ngày bắt đầu. Gia hạn và dịch vụ theo ngày tạo."
      rows={recorded} series={financialSeries} /> : placeholder('Giá trị ghi nhận theo ngày')}
      {attention}
    </div>
    <div className="analytics-charts">
    {data ? <DonutChart title="Cơ cấu giá trị ghi nhận"
      description={`${displayDay(data.range.from)} → ${displayDay(data.range.to)} · UTC+7`}
      items={composition} unit="VND" /> : placeholder('Cơ cấu giá trị ghi nhận')}
    {data ? <BarChart title="Phiên được mở theo ngày" description="Theo ngày bắt đầu phiên · UTC+7"
      rows={activity} series={sessionSeries} unit="phiên" /> : placeholder('Phiên được mở theo ngày')}
    <section className="chart-panel surface operating-cost analytics-wide">
      <h3>Chi phí vận hành</h3>
      <p>Chưa có dữ liệu chi phí vận hành để thống kê</p>
    </section>
    {data && <details className="surface analytics-disclosure analytics-wide">
      <summary>Chi tiết giá trị ghi nhận và xác nhận thu</summary>
      <div className="financial-facts">
        <div><span>Giá trị gói phiên ghi nhận</span><strong>{money(data.totals.sessions.recordedVnd)}</strong><small>Chưa có sổ thu tiền phiên · {data.totals.sessions.unknownCount} phiên chưa có giá</small></div>
        <div><span>Gia hạn Admin đã xác nhận</span><strong>{money(data.totals.renewals.confirmedVnd)}</strong><small>Trong đó DEMO {money(data.totals.renewals.demoConfirmedVnd)}</small></div>
        <div><span>Dịch vụ Admin đã xác nhận</span><strong>{money(data.totals.food.confirmedVnd)}</strong><small>Trong đó DEMO {money(data.totals.food.demoConfirmedVnd)} · Giá trị xác nhận của đơn hủy {money(data.totals.food.cancelledPaidVnd)}</small></div>
      </div>
      <p className="history-note">Số xác nhận thu được phân theo ngày tạo nghiệp vụ và bao gồm DEMO. Gia hạn ghi nhận gồm yêu cầu đã xác nhận hoặc đang chờ và còn hạn tại thời điểm tổng hợp. Đơn hủy đã thu cần xử lý riêng.</p>
    </details>}
    </div>
  </>;
}

export function AnalyticsPanel({ auth, connection, visible, revision, subscribeOrders, subscribeExtensions, attention }) {
  const [period, setPeriod] = useState(7);
  const [to, setTo] = useState(() => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const connected = connection.transportConnected;
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - (period - 1) * 86400000).toISOString().slice(0, 10);

  useEffect(() => subscribeOrders(() => setRefresh(value => value + 1)), [subscribeOrders]);
  useEffect(() => subscribeExtensions(() => setRefresh(value => value + 1)), [subscribeExtensions]);
  useEffect(() => {
    if (!visible || !connected) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    // Group consecutive update events into a single request.
    const timer = setTimeout(() => {
      api(`/api/admin/analytics?from=${from}&to=${to}`, { token: auth.token })
        .then(result => { if (!cancelled) setData(result); })
        .catch(() => { if (!cancelled) setError('Chưa tải được số liệu. Chọn Làm mới để thử lại.'); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [auth.token, connected, visible, from, to, revision, refresh]);

  const report = connected && data?.range.from === from && data.range.to === to ? data : null;
  const statusMessage = !connected ? 'Chờ kết nối để tải số liệu.' :
    error ? 'Số liệu kỳ này chưa tải được.' : 'Đang tổng hợp số liệu…';
  return <section className="analytics-section" aria-label="Thống kê vận hành" aria-busy={connected && loading}>
    <div className="section-heading">
      <div>
        <h2>Thống kê vận hành</h2>
        <p className="history-note">{report
          ? `${displayDay(from)} → ${displayDay(to)} · UTC+7 · Cập nhật ${new Date(report.generatedAt).toLocaleTimeString('vi-VN', { timeZone })}`
          : `${displayDay(from)} → ${displayDay(to)} · UTC+7`}</p>
      </div>
      <div className="analytics-controls">
        <label>Kỳ thống kê<select value={period} onChange={event => setPeriod(Number(event.target.value))}><option value={7}>7 ngày</option><option value={30}>30 ngày</option></select></label>
        <label>Đến ngày<input type="date" value={to} min="2020-01-30" max="2099-12-31" onChange={event => {
          if (event.target.value && event.target.validity.valid) setTo(event.target.value);
        }} /></label>
        <button type="button" disabled={!connected || loading} onClick={() => setRefresh(value => value + 1)}>Làm mới</button>
      </div>
    </div>
    {connected && error && <p className="session-error" role="alert">{error}{report && ' Biểu đồ đang hiển thị lần tổng hợp gần nhất.'}</p>}
    {connected && loading && report && <p className="history-note" role="status">Đang cập nhật báo cáo. Biểu đồ đang hiển thị lần tổng hợp gần nhất.</p>}
    <AnalyticsCharts data={report} statusMessage={statusMessage} attention={attention} />
  </section>;
}
