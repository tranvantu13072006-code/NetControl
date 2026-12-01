import { adminSections } from '../components/workspaceSections.js';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useConnection } from '../components/useConnection.js';
import { ConnectionStatus } from '../components/ConnectionStatus.jsx';
import { ConnectionNotice } from '../components/ConnectionNotice.jsx';
import { sessionPresentation } from '../components/connectionController.js';
import { SessionWorkspace } from '../components/SessionWorkspace.jsx';
import { MachineWorkspace, initialMachineFilters } from '../components/MachineWorkspace.jsx';
import { useAdminWorkQueue } from '../components/useAdminWorkQueue.js';
import { useAuth, api } from '../components/auth.js';
import { AuthPanel, AccountBar } from '../components/AuthPanel.jsx';
import { ChatPanel } from '../components/ChatPanel.jsx';
import { AdminSupportDesk } from '../components/SmartSupport.jsx';
import { AnnouncementConsole } from '../components/AnnouncementConsole.jsx';
import { OrderPanel } from '../components/OrderPanel.jsx';
import { ExtensionPanel } from '../components/ExtensionPanel.jsx';
import { Brand, Icon, KeepPanel, WorkspaceNav, useWorkspace } from '../components/Workspace.jsx';
import { AdminOverview } from '../components/AdminOverview.jsx';
import { orderDecisions } from '../components/operationsPresentation.js';
import { FinancePanel } from '../components/FinancePanel.jsx';
import { useSessionThresholds } from '../components/useSessionThresholds.js';
import { HistoryPanel } from '../components/HistoryPanel.jsx';
import { NotificationCenter } from '../components/NotificationCenter.jsx';
import { useNotifications } from '../components/useNotifications.js';
import { VietQrPreview } from '../components/VietQrPreview.jsx';
import { HandoffOperation, useHandoffOperation } from '../components/HandoffOperation.jsx';
import { useAgentMonitoring } from '../components/useAgentMonitoring.js';
import { AssistantPanel } from '../components/AssistantPanel.jsx';

const previewSection = { id: 'vietqr-preview', icon: 'finance', label: 'Xem trước VietQR' };
const MissionControl = lazy(() => import('../mission-control/MissionControl.jsx'));

export function AdminPage({ allowPreview = false, initialSection = 'overview' }) {
  const [appearance,setAppearance]=useState(()=>{try{return localStorage.getItem('netcontrol:admin:appearance')==='light'?'light':'dark';}catch{return 'dark';}});
  function toggleAppearance(){setAppearance(value=>{const next=value==='dark'?'light':'dark';try{localStorage.setItem('netcontrol:admin:appearance',next);}catch{}return next;});}
  return <div data-theme="admin" data-appearance={appearance} className="workspace-theme"><AdminEntry allowPreview={allowPreview} initialSection={initialSection} appearance={appearance} toggleAppearance={toggleAppearance} /></div>;
}
function AdminEntry({ allowPreview, initialSection, appearance, toggleAppearance }) {
  const auth = useAuth('admin', 'admin');
  if (auth.loading) return <main className="auth-page"><Brand role="admin" /><div className="surface" role="status">Đang xác thực tài khoản…</div></main>;
  if (!auth.user) return <main className="auth-page"><Brand role="admin" /><div className="auth-layout"><section className="auth-intro"><p className="eyebrow">KHÔNG GIAN QUẢN LÝ</p><h1>Vận hành tập trung.<br /><span>Kết nối rõ ràng.</span></h1><p>Quản lý phiên, kết nối với Customer và theo dõi dịch vụ trong một không gian làm việc.</p><div className="auth-feature"><Icon name="machines" /> Máy trạm & thời gian realtime</div><div className="auth-feature"><Icon name="messages" /> Hỗ trợ & dịch vụ tập trung</div></section><section className="surface auth-card"><span className="auth-emblem"><Icon name="overview" size={28} /></span><AuthPanel auth={auth} /></section></div><footer className="auth-footer">NetControl · Không gian quản lý phòng máy Internet</footer></main>;
  return <AdminDashboard key={auth.token} auth={auth} allowPreview={allowPreview} initialSection={initialSection} appearance={appearance} toggleAppearance={toggleAppearance} />;
}

function AdminDashboard({ auth, allowPreview, initialSection, appearance, toggleAppearance }) {
  const realtime = useConnection('admin', undefined, auth.token, auth.clear);
  const { connection, snapshot, command, subscribeMessages, subscribeOrders, subscribeNotifications, subscribeExtensions } = realtime;
  const monitoring = useAgentMonitoring({ auth, connection, subscribeAgent: realtime.subscribeAgent });
  const notifications = useNotifications({ auth, connection, subscribeNotifications });
  const presentation = sessionPresentation(realtime);
  const { sessionSnapshot, clock } = presentation;
  const workspace = useWorkspace(initialSection === previewSection.id && !allowPreview ? 'overview' : initialSection);
  const sections = allowPreview ? [...adminSections, previewSection] : adminSections;
  const [data, setData] = useState({ customers: [], packages: [] }), [error, setError] = useState('');
  const [machineFilters, setMachineFilters] = useState(initialMachineFilters);
  const [machineView, setMachineView] = useState('map');
  const [machineDetail, setMachineDetail] = useState({ id: null, open: false });
  const [collapsed, setCollapsed] = useState(false), [orderRequest, setOrderRequest] = useState(null);
  const [messageTab, setMessageTab] = useState('support'), [announcementVisited, setAnnouncementVisited] = useState(false);
  const [chatCustomer, setChatCustomer] = useState(''), [chatVisited, setChatVisited] = useState([]);
  const [chatRequest, setChatRequest] = useState(null), [extensionRequest, setExtensionRequest] = useState(null);
  useEffect(() => {
    let cancelled = false;
    if (!connection.transportConnected) return;
    Promise.all([api('/api/admin/customers', { token: auth.token }), api('/api/packages', { token: auth.token })])
      .then(([customers, packages]) => { if (!cancelled) { setData({ ...customers, ...packages }); setError(''); } })
      .catch(cause => { if (!cancelled) { if (cause.code === 'UNAUTHENTICATED') auth.clear(); else setError('Chưa tải được Customer hoặc gói thời gian. Kiểm tra kết nối rồi tải lại trang.'); } });
    return () => { cancelled = true; };
  }, [auth.token, auth.clear, connection.transportConnected, snapshot?.revision]);
  const machines = snapshot?.machines || [];
  const reliable = (connection.status === 'ready' || presentation.refreshing) && snapshot !== null;
  const sessionReliable = connection.status === 'ready' && reliable && sessionSnapshot !== null && clock !== null;
  const handoff = useHandoffOperation({ enabled: realtime.sessionSnapshot?.handoffOperations === true,
    unavailable: realtime.sessionSnapshot?.handoffUnavailable === true, canSend: sessionReliable,
    connected: connection.transportConnected, generation: connection.generation, command, auth });
  const thresholdNow=useSessionThresholds(sessionSnapshot?.sessions,clock,presentation.displayReliable);
  const activeSection = sections.find(s => s.id === workspace.active);
  const workQueue = useAdminWorkQueue({ token: auth.token, connected: connection.transportConnected,
    includeMachines: ['machines', 'overview'].includes(workspace.active), includeTransfers: workspace.active === 'overview', subscribeOrders, subscribeExtensions });
  const navigation = sections.map(section => section.id === 'orders' ? { ...section, badge: orderDecisions(workQueue.counts) || null } : section.id === 'extensions' ? { ...section, badge: workQueue.counts?.renewals || null } : section.id === 'messages' ? { ...section, badge: notifications.unreadMessages || null, badgeLabel: 'tin chưa đọc' } : section);
  function openQueue(id, view = 'pending') { if (id === 'orders') setOrderRequest({ view }); workspace.navigate(id); }
  function openOrder(orderId) { setOrderRequest({ orderId }); workspace.navigate('orders'); }
  function closeMachine() { setMachineDetail(previous => ({ ...previous, open: false })); }
  function openMachines(alert = 'all', id) {
    if (id) setMachineDetail({ id, open: true }); else closeMachine();
    setMachineFilters({ ...initialMachineFilters, alert });
    setMachineView(alert === 'all' ? 'map' : 'list');
    workspace.navigate('machines');
  }
  function selectChat(id) {
    setChatCustomer(id);
    if (id) setChatVisited(previous => [...new Set([...previous, id])]);
  }
  function openNotification(target) {
    if (target.section === 'orders') { setOrderRequest({ orderId: target.id, payment: target.payment }); workspace.navigate('orders'); }
    if (target.section === 'extensions') { setExtensionRequest(target); workspace.navigate('extensions'); }
    if (target.section === 'machine' || target.section === 'handoff') openMachines('all', target.id);
    if (target.section === 'messages') {
      selectChat(target.id); setChatRequest(target); setMessageTab('support'); workspace.navigate('messages');
    }
  }
  const chatContacts = chatCustomer && !data.customers.some(customer => customer.userId === chatCustomer)
    ? [...data.customers, { userId: chatCustomer, username: `Customer #${chatCustomer}` }] : data.customers;
  return <div className={`admin-layout ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <aside className="sidebar"><Brand role="admin" /><button className="sidebar-toggle text-button" aria-expanded={!collapsed} aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'} title={collapsed ? 'Mở rộng' : 'Thu gọn'} onClick={() => setCollapsed(value => !value)}><Icon name="menu"/><span>Thu gọn</span></button><WorkspaceNav items={navigation} workspace={workspace} grouped label="Vận hành và dịch vụ" /><div className="sidebar-footer"><span className="mini-mark">NC</span><div>NetControl<small>Vận hành cục bộ</small></div></div></aside>
    <main className="admin-main" id="main-content" data-section={workspace.active}>
      <header className="topbar"><span className="breadcrumb">Vận hành{workspace.active !== 'overview' && <> <span>/</span> <strong>{activeSection.label}</strong></>}</span><div className="topbar-account"><button type="button" className="appearance-toggle" onClick={toggleAppearance} aria-label={appearance==='light'?'Chuyển giao diện tối':'Chuyển giao diện sáng'}>{appearance==='light'?'☾ Tối':'☀ Sáng'}</button><ConnectionStatus connection={connection} onSync={realtime.sync} /><NotificationCenter auth={auth} model={notifications} onNavigate={openNotification} /><AccountBar auth={auth} /></div></header>
      <div id="notification-toast-slot" />
      <div className="page-content">
        <div className="page-heading"><div><h1 ref={workspace.heading} tabIndex={-1}>{activeSection.label}</h1>{workspace.active !== 'overview' && activeSection.description && <p>{activeSection.description}</p>}</div></div>
        <ConnectionNotice connection={connection} />
        <HandoffOperation handoff={handoff} />
        {error && <p className="session-error" role="alert">{error}</p>}
        <KeepPanel id="overview" workspace={workspace}><AdminOverview auth={auth} connection={connection}
          subscribeOrders={subscribeOrders} subscribeExtensions={subscribeExtensions} sessionSnapshot={sessionSnapshot}
          clock={clock} machines={machines} monitoring={monitoring} reliable={reliable} sessionReliable={presentation.displayReliable}
          refreshing={presentation.refreshing} visible={workspace.active === 'overview'} workQueue={workQueue}
          openMachines={openMachines} openQueue={openQueue} openOrder={openOrder} thresholdNow={thresholdNow} selectedId={machineDetail.id}
          events={notifications.recent} openNotification={openNotification} /></KeepPanel>
        <KeepPanel id="assistant" workspace={workspace}><AssistantPanel key={auth.user.userId} auth={auth} connection={connection} visible={workspace.active==='assistant'} navigate={workspace.navigate} revision={sessionSnapshot?.revision} /></KeepPanel>
        <KeepPanel id="mission-control" workspace={workspace}>
          <Suspense fallback={<p className="history-note" role="status">Đang tải Mission Control…</p>}>
            <MissionControl auth={auth} realtime={realtime} monitoring={monitoring} now={thresholdNow} notifications={notifications.recent}
              visible={workspace.active === 'mission-control'} onOpenMachine={id => openMachines('all', id)}
              onOpenNotification={openNotification} />
          </Suspense>
        </KeepPanel>
        <KeepPanel id="machines" workspace={workspace}><MachineWorkspace machines={machines} sessions={sessionSnapshot?.sessions}
          clock={clock} catalogReady={snapshot !== null} reliable={reliable} sessionReliable={sessionReliable}
          displayReliable={presentation.displayReliable} refreshing={presentation.refreshing} connection={connection}
          visible={workspace.active === 'machines'} thresholdNow={thresholdNow} workQueue={workQueue}
          command={command} handoff={handoff} customers={data.customers} packages={data.packages} monitoring={monitoring} filters={machineFilters}
          setFilters={setMachineFilters} view={machineView} setView={setMachineView} selectedId={machineDetail.id}
          detailOpen={machineDetail.open} onSelect={id => setMachineDetail({ id, open: true })} onClose={closeMachine} /></KeepPanel>
        <KeepPanel id="sessions" workspace={workspace}><SessionWorkspace machines={machines} sessions={sessionSnapshot?.sessions} clock={clock} reliable={reliable} sessionReliable={sessionReliable} refreshing={presentation.refreshing} command={command} handoff={handoff} customers={data.customers} packages={data.packages} onOpenMachine={() => openMachines()} /></KeepPanel>
        <KeepPanel id="messages" workspace={workspace}>
          <div className="segmented" aria-label="Kênh tin nhắn"><button aria-pressed={messageTab === 'support'} onClick={() => setMessageTab('support')}><Icon name="support" /> Hỗ trợ Customer</button><button aria-pressed={messageTab === 'announcements'} onClick={() => { setMessageTab('announcements'); setAnnouncementVisited(true); }}><Icon name="announcements" /> Thông báo máy</button></div>
          {workspace.active === 'messages' && messageTab === 'support' && realtime.subscribeSupport && <AdminSupportDesk
            auth={auth} connection={connection} subscribeSupport={realtime.subscribeSupport} onChat={selectChat} />}
          <div hidden={messageTab !== 'support'} className="inbox-layout">
            <aside className="surface conversation-sidebar"><h2>Customer</h2>
              <label className="chat-select">Customer trò chuyện<select aria-label="Customer trò chuyện" value={chatCustomer} onChange={event => selectChat(event.target.value)}>
                <option value="">Chọn Customer</option>{chatContacts.map(customer => <option key={customer.userId} value={customer.userId}>{customer.username}</option>)}</select></label>
              <div className="conversation-list">{chatContacts.map(customer => {
                const unread = notifications.unreadConversation('support.request', customer.userId);
                return <button key={customer.userId} data-unread={unread > 0} aria-pressed={chatCustomer === customer.userId} onClick={() => selectChat(customer.userId)}>
                  <span className="avatar">{customer.username.slice(0, 1).toUpperCase()}</span><span>{customer.username}<small>{unread > 0 ? `${unread} tin chưa đọc` : 'Hỗ trợ riêng'}</small></span></button>;
              })}</div>
            </aside>
            <div className="conversation-content">{!chatCustomer && <div className="surface empty-state"><Icon name="messages" size={32} /><h2>Bắt đầu cuộc trò chuyện</h2><p>Chọn Customer để xem lịch sử và gửi tin hỗ trợ.</p></div>}
              {chatVisited.map(id => <div key={id} hidden={chatCustomer !== id}><ChatPanel auth={auth} customerId={id} connection={connection}
                subscribeSupport={realtime.subscribeSupport}
                command={command} subscribeMessages={subscribeMessages} onViewMessages={notifications.markRead}
                visible={workspace.active === 'messages' && messageTab === 'support' && chatCustomer === id}
                focusMessage={chatRequest?.id === id ? chatRequest.messageId : undefined} /></div>)}
            </div>
          </div>
          {announcementVisited && <div hidden={messageTab !== 'announcements'}><AnnouncementConsole auth={auth} machines={machines} connection={connection} command={command} /></div>}
        </KeepPanel>
        <KeepPanel id="orders" workspace={workspace}><OrderPanel customers={data.customers} orderRequest={orderRequest} counts={workQueue.counts} visible={workspace.active === 'orders'} auth={auth} connection={connection} sessionRevision={sessionSnapshot?.revision} command={command} subscribeOrders={subscribeOrders} /></KeepPanel>
        <KeepPanel id="extensions" workspace={workspace}><ExtensionPanel auth={auth} connection={connection} request={extensionRequest} sessionRevision={sessionSnapshot?.revision} command={command} subscribeExtensions={subscribeExtensions} /></KeepPanel>
        <KeepPanel id="finance" workspace={workspace}><FinancePanel auth={auth} connection={connection} visible={workspace.active==='finance'} revision={sessionSnapshot?.revision} subscribeOrders={subscribeOrders} subscribeExtensions={subscribeExtensions}/></KeepPanel>
        {allowPreview && workspace.active === previewSection.id && <VietQrPreview auth={auth} />}
        <KeepPanel id="history" workspace={workspace}><HistoryPanel auth={auth} admin connection={connection} revision={sessionSnapshot?.revision} visible={workspace.active === 'history'} /></KeepPanel>
      </div>
      <footer className="page-footer"><span>NETCONTROL</span><span>Client–Server · Phiên do Server xác minh.</span></footer>
    </main>
  </div>;
}
