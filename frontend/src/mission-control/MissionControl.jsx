import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../components/auth.js';
import { zones } from '../components/roomLayout.js';
import { buildMissionModel, filterMissionRows, initialFilters, missionStates, roomPositions } from './model.js';
import { Incidents, Inspector, Status } from './MissionDetails.jsx';
import { MissionIcon } from './MissionIcon.jsx';
import { AgentOverview } from './AgentMonitoring.jsx';
import './mission-control.css';

const TopologyView = lazy(() => import('./TopologyView.jsx'));
const TwinView = lazy(() => import('./TwinView.jsx'));
const FloorPlanView = lazy(() => import('./FloorPlanView.jsx'));
const compactScreen = () => window.matchMedia('(max-width: 560px)').matches;

class VisualizationBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function SummaryMetrics({ model }) {
  const { counts, registeredCount } = model;
  const items = [
    { label: 'Vị trí đã đăng ký', value: registeredCount == null ? null : `${registeredCount}/${roomPositions.length}`, color: '#e9ede3' },
    { label: 'Phiên đang chạy', value: counts?.active, color: missionStates.busy.color },
    { label: 'Máy không có phiên', value: counts ? registeredCount - counts.active : null, color: missionStates.available.color },
    { label: 'Còn phiên · Mất Client', value: counts?.disconnected, color: counts?.disconnected ? missionStates.disconnected.color : '#e9ede3' },
  ];
  return <dl className="mc-metrics" aria-label="Trạng thái 30 vị trí chuẩn">
    {items.map(item => <div key={item.label} style={{ '--mc-metric': item.color }}>
      <dt>{item.label}</dt><dd>{item.value ?? '—'}</dd>
    </div>)}
  </dl>;
}

function Filters({ filters, setFilters, onFind }) {
  const update = event => setFilters(previous => ({ ...previous, [event.target.name]: event.target.value }));
  return <div className="mc-filters" aria-label="Tìm và lọc máy">
    <label className="mc-search"><span className="mc-sr">Tìm máy</span><span className="mc-search-control"><MissionIcon name="search" size={17} /><input type="search"
      name="query" value={filters.query} onChange={update} onKeyDown={event => { if (event.key === 'Enter') onFind(); }} placeholder="Tìm mã máy hoặc tên" /></span></label>
    <label><span className="mc-sr">Phân khu</span><select name="zone" value={filters.zone} onChange={update}>
      <option value="all">Tất cả cụm</option>{zones.map(zone => <option value={zone.id} key={zone.id}>{zone.id} · {zone.label}</option>)}
      <option value="technical">Ngoài quy hoạch</option>
    </select></label>
    <label><span className="mc-sr">Trạng thái</span><select name="status" value={filters.status} onChange={update}>
      <option value="all">Mọi trạng thái</option>
      {Object.entries(missionStates).map(([id, state]) => <option key={id} value={id}>{state.label}</option>)}
    </select></label>
  </div>;
}

function Directory({ rows, selection, onLocate, detailsRef }) {
  const standard = rows.filter(row => row.position);
  const technical = rows.filter(row => !row.position);
  return <details className="mc-directory" ref={detailsRef}>
    <summary><span><MissionIcon name="machines" size={17} /> Danh sách máy</span><span>{rows.length} mục <MissionIcon name="caret" size={15} /></span></summary>
    {!rows.length && <p>Không tìm thấy máy phù hợp.</p>}
    {[['Vị trí chuẩn', standard], ['Máy ngoài quy hoạch', technical]].map(([label, group]) => group.length ? <section key={label}>
      <h3>{label}</h3><ul>{group.map(row => <li key={row.key}>
        <button type="button" data-machine-id={row.machineId} aria-pressed={selection === row.key} onClick={() => onLocate(row)}>
          <strong title={row.machineId}>{row.machineId}</strong><Status value={row.status} compact />
          {row.operation && <span className="support-marker">⚠ Chờ kiểm tra</span>}
        </button>
      </li>)}</ul>
    </section> : null)}
  </details>;
}

function VisualFallback({ mode, onNetwork, onDirectory }) {
  return <div className="mc-stage mc-visual-fallback" role="status">
    <span className="mc-device-mark"><MissionIcon name={mode === 'twin' ? 'cube' : 'topology'} size={25} /></span>
    <h3>{mode === 'twin' ? 'Không mở được phòng máy 3D' : 'Không mở được sơ đồ mạng'}</h3>
    <p>{mode === 'twin' ? 'WebGL 2 không khả dụng hoặc trình dựng hình đã dừng.' : 'Danh sách máy vẫn cập nhật từ Server.'}</p>
    <div>{mode === 'twin' && <button type="button" onClick={onNetwork}>Mở mạng 2D</button>}
      <button type="button" onClick={onDirectory}>Mở danh sách máy</button></div>
  </div>;
}

function TopologyNote({ mode, variant, status }) {
  if (mode === 'floor') return <>Sơ đồ phòng ảo · Cùng tọa độ và tuyến đi với phòng 3D</>;
  if (mode === 'twin') return <><MissionIcon name="cube" size={16} /> Bố trí thiết kế theo mã vị trí · 30 chỗ ngồi</>;
  if (variant === 'declared') return <><MissionIcon name="topology" size={16} /> Liên kết khai báo · Chưa có dữ liệu đo đường truyền</>;
  return <><MissionIcon name="topology" size={16} /> Liên kết logic · {status === 'invalid' ? 'Cấu hình LAN không hợp lệ'
    : status === 'error' ? 'Chưa tải được cấu hình LAN' : status === 'declared' ? 'Có sơ đồ khai báo' : 'Chưa có sơ đồ LAN vật lý'}</>;
}

export default function MissionControl({ auth, realtime, now, notifications, visible, monitoring, onOpenMachine, onOpenNotification }) {
  const { connection, snapshot, sessionSnapshot, clock } = realtime;
  const [mode, setMode] = useState('network');
  const [topology, setTopology] = useState({ status: 'unavailable' });
  const [variant, setVariant] = useState('logical');
  const [filters, setFilters] = useState(() => compactScreen() ? { ...initialFilters, zone: 'A' } : initialFilters);
  const [selection, setSelection] = useState(null);
  const [locateRequest, setLocateRequest] = useState(null);
  const [panel, setPanel] = useState(null);
  const [focused, setFocused] = useState(false);
  const inspector = useRef(null), directory = useRef(null), focusButton = useRef(null);
  const detailsButton = useRef(null), signalsButton = useRef(null);

  useEffect(() => {
    if (!visible || !focused) return;
    function exit(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setFocused(false);
      focusButton.current?.focus({ preventScroll: true });
    }
    window.addEventListener('keydown', exit);
    return () => window.removeEventListener('keydown', exit);
  }, [visible, focused]);

  useEffect(() => {
    if (!visible || !connection.transportConnected) return;
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    api('/api/admin/mission-topology', { token: auth.token, signal: controller.signal })
      .then(result => { if (active) setTopology(result); })
      .catch(() => { if (active) setTopology({ status: 'error' }); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [auth.token, connection.transportConnected, connection.generation, visible]);

  const model = useMemo(() => buildMissionModel({
    snapshot, sessionSnapshot, clock, connectionStatus: connection.status, now,
  }), [snapshot, sessionSnapshot, clock, connection.status, now]);
  const matches = filterMissionRows(model.rows, filters);
  const matching = new Set(matches.map(row => row.key));
  const scope = filters.zone === 'all' && matches.length && matches.every(row => !row.position) ? 'technical' : filters.zone;
  const declared = variant === 'declared' && topology.status === 'declared' ? topology : null;
  const variantShown = declared ? 'declared' : 'logical';
  const selectedDevice = topology.status === 'declared' ? topology.devices.find(device => selection === device.id) : null;
  const selectedRow = model.rowByKey.get(selection);
  const priority = [...model.rows.filter(row => row.status === 'disconnected'), ...model.rows.filter(row => row.status === 'soon')];
  const panelShown = focused ? null : panel;

  function select(key) {
    setSelection(key);
    setLocateRequest(null);
    if (focused) return;
    setPanel('inspector');
    if (window.matchMedia('(max-width: 820px)').matches) requestAnimationFrame(() => {
      inspector.current?.focus({ preventScroll: true });
      inspector.current?.scrollIntoView({ block: 'nearest' });
    });
  }
  function locate(row) {
    setSelection(row.key);
    if (!focused) setPanel('inspector');
    setLocateRequest({ key: row.key, machineId: row.machineId });
    if (!matching.has(row.key) || (!row.position && filters.zone !== 'technical')) {
      setFilters({ ...initialFilters, zone: row.position ? (compactScreen() ? row.position.zone : 'all') : 'technical' });
    }
    if (declared && !declared.links.some(link => link.from === row.key || link.to === row.key)) setVariant('logical');
    if (!row.position) setMode('network');
    if (compactScreen() && directory.current?.open) requestAnimationFrame(() => {
      inspector.current?.focus({ preventScroll: true });
      inspector.current?.scrollIntoView({ block: 'nearest' });
    });
  }
  function switchMode(next) {
    if (next === mode) return;
    setLocateRequest(null);
    setMode(next);
  }
  function togglePanel(next) {
    setFocused(false);
    const opening = panelShown !== next;
    setPanel(opening ? next : null);
    if (opening && window.matchMedia('(max-width: 820px)').matches) requestAnimationFrame(() => {
      const target = next === 'inspector' ? inspector.current : document.getElementById('mc-signals');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
    });
  }
  function closePanel() {
    const opener = panelShown === 'inspector' ? detailsButton : signalsButton;
    setPanel(null);
    opener.current?.focus({ preventScroll: true });
  }
  function openDirectory() {
    directory.current.open = true;
    directory.current.querySelector('summary').focus();
  }
  const fallback = <VisualFallback mode={mode} onNetwork={() => setMode('network')} onDirectory={openDirectory} />;

  return <div className="mc-workspace" data-focus={focused}>
    {!focused && <SummaryMetrics model={model} />}
    <div className="mc-layout" data-rail={panelShown ?? 'closed'}>
      <section className="mc-panel mc-visual" aria-label="Bản đồ vận hành">
        <header className="mc-visual-header">
          <div className="mc-mode" role="group" aria-label="Chế độ bản đồ">
            <button type="button" aria-pressed={mode === 'network'} onClick={() => switchMode('network')}><MissionIcon name="topology" /> Mạng 2D</button>
            <button type="button" aria-pressed={mode === 'floor'} onClick={() => switchMode('floor')}>Phòng máy 2D</button>
            <button type="button" aria-pressed={mode === 'twin'} onClick={() => switchMode('twin')}><MissionIcon name="cube" /> Phòng máy 3D</button>
          </div>
          <div className="mc-header-actions">
            {selection && <button ref={detailsButton} type="button" className="mc-action" aria-label={selectedRow ? `Chi tiết ${selectedRow.machineId}` : 'Mở chi tiết thiết bị'}
              aria-expanded={panelShown === 'inspector'} onClick={() => togglePanel('inspector')}><MissionIcon name="target" size={17} />
              <span>{selectedRow?.machineId ?? 'Chi tiết'}</span></button>}
            <button ref={signalsButton} type="button" className="mc-action" aria-label={`Tín hiệu vận hành${priority.length ? ` · ${priority.length} cảnh báo` : ''}`}
              aria-expanded={panelShown === 'incidents'} onClick={() => togglePanel('incidents')}><MissionIcon name="live" size={17} />
              <span>Tín hiệu</span>{priority.length > 0 && <b>{priority.length}</b>}</button>
            <button type="button" ref={focusButton} className="mc-action mc-focus-toggle" aria-label="Chế độ tập trung" aria-pressed={focused}
              title={focused ? 'Thoát chế độ tập trung (Esc)' : 'Chế độ tập trung'} onClick={() => setFocused(!focused)}>
              <MissionIcon name={focused ? 'close' : 'fit'} size={17} /><span>{focused ? 'Thoát tập trung' : 'Tập trung'}</span></button>
          </div>
        </header>
        <div className="mc-toolbar">
          <Filters filters={filters} setFilters={setFilters} onFind={() => { if (matches.length === 1) locate(matches[0]); }} />
          {mode === 'network' && topology.status === 'declared' && <label className="mc-variant"><span className="mc-sr">Loại sơ đồ</span>
            <select aria-label="Loại sơ đồ" value={variantShown} onChange={event => setVariant(event.target.value)}>
              <option value="logical">Sơ đồ logic</option><option value="declared">Sơ đồ khai báo</option>
            </select></label>}
        </div>
        <div className="mc-view-context">
          <div className="mc-map-note"><TopologyNote mode={mode} variant={variantShown} status={topology.status} /></div>
          <div className="mc-channel-legend" aria-label="Tín hiệu kết nối">
            <span>■ Client có Customer</span><span>▣ Trình duyệt khách</span><span>□ Client chưa kết nối</span><span>◆ Agent xác minh</span>
          </div>
          {!model.verified && <span className="mc-unverified"><MissionIcon name="alert" size={14} /> Chưa xác minh trạng thái</span>}
          <AgentOverview monitoring={monitoring} onLocate={locate} rows={model.rows} />
        </div>
        {visible && <VisualizationBoundary key={mode} fallback={fallback}>
          <Suspense fallback={<div className="mc-stage mc-visual-fallback" role="status">Đang tải bản đồ…</div>}>
            {mode === 'network'
              ? <TopologyView key={declared ? 'declared' : scope} model={model} scope={scope} topology={declared} matching={matching}
                selection={selection} locateRequest={locateRequest} onSelect={select} agents={monitoring.devices} />
              : mode === 'floor' ? <FloorPlanView rows={model.standard} matching={matching} selection={selection} onSelect={select}/>
              : <TwinView rows={model.standard} matching={matching} zone={filters.zone} selection={selection} locateRequest={locateRequest} agents={monitoring.devices}
                onSelect={select} fallback={fallback} />}
          </Suspense>
        </VisualizationBoundary>}
        {!focused && priority.length > 0 && <div className="mc-priority-strip" aria-label="Cảnh báo hiện tại">
          {priority.slice(0, 3).map(row => <button type="button" key={row.key} onClick={() => locate(row)}
            style={{ '--mc-status': missionStates[row.status].color }}>
            <MissionIcon name={row.status === 'disconnected' ? 'unlink' : 'sessions'} size={15} /><strong>{row.machineId}</strong>
            <span>{row.status === 'disconnected' ? 'Mất Client · Còn phiên' : 'Sắp hết giờ'}</span>
          </button>)}
        </div>}
        <div className="mc-visual-footer">
          <div className="mc-result">
            <span role="status">{matches.length ? `${matches.length} mục phù hợp` : 'Không có máy phù hợp'}</span>
            {matches.length === 1 && <button type="button" onClick={() => locate(matches[0])}><MissionIcon name="target" size={15} /> {matches[0].machineId}</button>}
            {Object.keys(initialFilters).some(key => initialFilters[key] !== filters[key]) &&
              <button type="button" onClick={() => setFilters(initialFilters)}>Xóa bộ lọc</button>}
          </div>
        </div>
        <div className="mc-tools-footer">
          <Directory rows={matches} selection={selection} onLocate={locate} detailsRef={directory} />
          <details className="mc-legend"><summary>Chú giải <MissionIcon name="caret" size={14} /></summary>
            <ul aria-label="Chú giải trạng thái">
              {Object.keys(missionStates).map(status => <li key={status} title={missionStates[status].label}><Status value={status} compact /></li>)}
            </ul>
          </details>
        </div>
      </section>
      {panelShown && <aside className="mc-rail" aria-label="Thông tin vận hành">
        {panelShown === 'inspector' && <Inspector model={model} clock={visible ? clock : null} selection={selection} device={selectedDevice} expanded
          setExpanded={closePanel} panelRef={inspector} onLocate={locate} onOpenMachine={onOpenMachine} monitoring={monitoring}
          auth={auth} onSync={realtime.sync} visible={visible} events={notifications} onOpenNotification={onOpenNotification}
          supportConnected={connection.transportConnected} />}
        {panelShown === 'incidents' && <Incidents model={model} events={notifications} connection={connection} onLocate={locate}
          onOpenNotification={onOpenNotification} onClose={closePanel} />}
      </aside>}
    </div>
  </div>;
}
