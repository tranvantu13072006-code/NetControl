import { clientSections } from '../components/workspaceSections.js';
import { useConnection } from '../components/useConnection.js';
import { ConnectionStatus } from '../components/ConnectionStatus.jsx';
import { ConnectionNotice } from '../components/ConnectionNotice.jsx';
import { sessionPresentation } from '../components/connectionController.js';
import { remainingSeconds } from '../components/sessionTime.js';
import { ClientActions, ClientSession } from '../components/ClientSession.jsx';
import { useAuth } from '../components/auth.js';
import { AccountBar } from '../components/AuthPanel.jsx';
import { ChatPanel } from '../components/ChatPanel.jsx';
import { AssistantPanel } from '../components/AssistantPanel.jsx';
import { CafeLogin } from '../components/CafeLogin.jsx';
import { DirectInbox } from '../components/DirectInbox.jsx';
import { AnnouncementFeed } from '../components/AnnouncementFeed.jsx';
import { OrderPanel } from '../components/OrderPanel.jsx';
import { ExtensionPanel } from '../components/ExtensionPanel.jsx';
import { Brand, Icon, KeepPanel, WorkspaceNav, useWorkspace } from '../components/Workspace.jsx';
import { HistoryPanel } from '../components/HistoryPanel.jsx';
import { MachineZoneLabel } from '../components/MachineZones.jsx';
import { useEffect, useState } from 'react';
import { NotificationCenter } from '../components/NotificationCenter.jsx';
import { canOpenHandoff } from '../components/notificationModel.js';
import { useNotifications } from '../components/useNotifications.js';
import '../client.css';

export function ClientPage({ machineId }) {
  const auth = useAuth(`client:${machineId}`, 'customer');
  const realtime = useConnection('client', machineId, auth.token, auth.clear);
  const machineVerified = realtime.connection.status === 'ready' && Object.hasOwn(realtime.sessionSnapshot?.sessions ?? {}, machineId);
  if (realtime.connection.status === 'unregistered') return <main className="client-page client-v3 workspace-theme" data-theme="client">
    <header className="client-header"><Brand role="client" /></header>
    <div className="client-content"><section className="session-state-card" aria-labelledby="machine-not-registered">
      <div className="session-state-copy"><h1 id="machine-not-registered">Máy chưa đăng ký</h1><p>Mã {machineId} không có trong danh sách. Hãy chọn máy trên sơ đồ hoặc hỏi Admin.</p></div>
      <a className="button primary-button" href="/">Về sơ đồ phòng máy</a>
    </section></div>
  </main>;
  if (auth.user) return <CustomerWorkspace key={auth.token} auth={auth} machineId={machineId} realtime={realtime} renderShell
    machineVerified={machineVerified} />;
  return <ClientShell machineId={machineId} machineVerified={machineVerified} realtime={realtime}>
    <CafeLogin auth={auth} machineId={machineId} machineVerified={machineVerified}/>
    <AnnouncementFeed key={machineId} subscribeAnnouncements={realtime.subscribeAnnouncements} />
  </ClientShell>;
}
function ClientShell({ machineId, machineVerified, realtime, account, children }) {
  return <main className="client-page client-v3 workspace-theme" data-theme="client">
    <header className="client-header"><Brand role="client" /><span className="client-machine-tag"><Icon name="machines" />
      <strong className="machine-id-text" title={machineId}>{machineId}</strong><MachineZoneLabel machineId={machineId} verified={machineVerified} /></span>
      <div className="client-header-account"><ConnectionStatus connection={realtime.connection} onSync={realtime.sync} />{account}</div></header>
    {account && <div id="notification-toast-slot" />}
    <div className="client-content" id="client-main">
      <ConnectionNotice connection={realtime.connection} />{children}
    </div>
  </main>;
}
export function CustomerWorkspace({ auth, machineId, realtime, renderShell = false, machineVerified }) {
  const workspace = useWorkspace('overview', 'nearest');
  const [channel, setChannel] = useState('support'), [directVisited, setDirectVisited] = useState(false);
  const [target, setTarget] = useState(null);
  const { connection, sessionSnapshot, clock, command, subscribeMessages, subscribeDirectMessages, subscribeOrders, subscribeExtensions, subscribeNotifications } = realtime;
  const notifications = useNotifications({ auth, connection, subscribeNotifications, quietSession: workspace.active === 'overview' });
  const belongsToCustomer = session => !session || session.userId === auth.user.userId;
  const currentSession = sessionSnapshot?.sessions[machineId];
  const session = belongsToCustomer(currentSession) ? currentSession : null;
  const [durationFacts,setDurationFacts]=useState(null);
  useEffect(()=>{setDurationFacts(null);if(!session||session.status!=='active')return;const controller=new AbortController();fetch((import.meta.env.VITE_SERVER_URL||'')+'/api/my/session-facts',{headers:{Authorization:'Bearer '+auth.token},signal:controller.signal}).then(r=>r.ok?r.json():null).then(data=>{if(!controller.signal.aborted&&data?.session?.sessionId===session.sessionId)setDurationFacts(data.session);}).catch(()=>{});return()=>controller.abort();},[auth.token,session?.sessionId,session?.expiresAt]);
  const reliable = connection.status === 'ready' && sessionSnapshot !== null && clock !== null && belongsToCustomer(currentSession);
  const supportSession = connection.status === 'ready' && sessionSnapshot && clock
    ? (remainingSeconds(session, clock, performance.now()) > 0 ? 'active' : 'inactive')
    : 'checking';
  const handoff = reliable && sessionSnapshot?.handoff?.userId === auth.user.userId ? sessionSnapshot.handoff : null;
  const presentation = sessionPresentation(realtime);
  const displaySession = presentation.sessionSnapshot?.sessions[machineId];
  const displayReliable = presentation.displayReliable && belongsToCustomer(displaySession);
  const shownSession = displayReliable ? displaySession : null;
  const panel = (id, content) => <KeepPanel id={id} workspace={workspace}
    focusLabel={clientSections.find(section => section.id === id).label}>{content}</KeepPanel>;
  function openNotification(next) {
    if (next.section === 'handoff' && next.id !== machineId && canOpenHandoff(handoff, next)) {
      window.location.assign(`/client/${encodeURIComponent(next.id)}`); return;
    }
    setTarget(next);
    if (next.section === 'direct') { setChannel('direct'); setDirectVisited(true); workspace.navigate('messages'); }
    else if (next.section === 'messages') { setChannel('support'); workspace.navigate('messages'); }
    else if (['orders', 'extensions'].includes(next.section)) workspace.navigate(next.section);
    else workspace.navigate('overview');
  }
  const items = clientSections.map(section => section.id === 'messages' ? { ...section, badge: notifications.unreadMessages || null, badgeLabel: 'tin chưa đọc' } : section);
  const contents = <>
    <div className="client-navigation"><WorkspaceNav items={items} workspace={workspace} inline label="Khu vực người chơi" /><button type="button" className="vtuu-launch" onClick={()=>{workspace.navigate('messages');setChannel('assistant');}} aria-label="Mở VTuu AI"><span aria-hidden="true">✦</span> VTuu AI</button></div>
    {workspace.active === 'overview' && panel('overview', <><ClientSession session={shownSession} clock={presentation.clock} machineId={machineId}
      handoff={handoff} connectionStatus={connection.status} occupied={reliable && sessionSnapshot.occupied}
      reliable={reliable} refreshing={presentation.refreshing} displayReliable={displayReliable} navigate={workspace.navigate} durationFacts={durationFacts} />
      <ClientActions navigate={workspace.navigate} machineId={machineId}
        workstation={displayReliable ? presentation.sessionSnapshot?.workstation : null} onAssistant={()=>{workspace.navigate('messages');setChannel('assistant');}} /></>)}
    {panel('extensions', <ExtensionPanel auth={auth} connection={connection} session={session} clock={clock} displaySession={shownSession}
      displayClock={presentation.clock} refreshing={presentation.refreshing} request={target?.section === 'extensions' ? target : null}
      sessionRevision={sessionSnapshot?.revision} command={command} subscribeExtensions={subscribeExtensions} />)}
    {panel('orders', <OrderPanel auth={auth} connection={connection} session={session} clock={clock} sessionRevision={sessionSnapshot?.revision} visible={workspace.active === 'orders'}
      orderRequest={target?.section === 'orders' ? target : undefined}
      command={command} subscribeOrders={subscribeOrders} />)}
    {panel('messages', <div className="client-support" data-ai={channel==='assistant'}>
      <header className="client-section-intro" hidden={channel==='assistant'}><div><h1>Trung tâm hỗ trợ</h1><p>Tra cứu nhanh hoặc trao đổi với nhân viên tại phòng máy.</p></div>
        <div className="segmented client-switch" role="group" aria-label="Kênh trò chuyện"><button aria-pressed={channel === 'support'} onClick={() => setChannel('support')}><Icon name="support" size={18} /> Hỗ trợ Admin</button><button aria-pressed={channel === 'direct'} onClick={() => { setChannel('direct'); setDirectVisited(true); }}><Icon name="messages" size={18} /> Bạn bè</button></div>
      </header>
      <button type="button" className="text-button" aria-pressed={channel==='assistant'} onClick={()=>setChannel(channel==='assistant'?'support':'assistant')}>{channel==='assistant'?'Quay lại hỗ trợ Admin':'Mở trợ lý NetControl · chỉ đọc'}</button>
      <div className="assistant-host" hidden={channel!=='assistant'}><AssistantPanel key={auth.user.userId} auth={auth} connection={connection} visible={workspace.active==='messages'&&channel==='assistant'} navigate={workspace.navigate} onContact={()=>setChannel('support')} revision={sessionSnapshot?.revision} /></div>
      <div hidden={channel !== 'support'}><ChatPanel auth={auth} customerId={auth.user.userId} connection={connection} command={command} subscribeMessages={subscribeMessages}
        subscribeSupport={realtime.subscribeSupport} machineId={machineId} sessionState={supportSession} navigate={workspace.navigate}
        visible={workspace.active === 'messages' && channel === 'support'} onViewMessages={notifications.markRead} focusMessage={target?.section === 'messages' ? target.messageId : undefined} /></div>
      {directVisited && <div hidden={channel !== 'direct'}><DirectInbox auth={auth} connection={connection} command={command} subscribeDirectMessages={subscribeDirectMessages}
        visible={workspace.active === 'messages' && channel === 'direct'} request={target?.section === 'direct' ? target : null}
        onViewMessages={notifications.markRead} unreadConversation={notifications.unreadConversation} /></div>}
    </div>)}
    {panel('history', <HistoryPanel auth={auth} connection={connection} revision={sessionSnapshot?.revision} visible={workspace.active === 'history'} />)}
  </>;
  return renderShell ? <ClientShell machineId={machineId} machineVerified={machineVerified} realtime={realtime}
    account={<><NotificationCenter auth={auth} model={notifications} onNavigate={openNotification}
      handoff={handoff} /><AccountBar auth={auth} compact /></>}>
    {contents}
  </ClientShell> : contents;
}
