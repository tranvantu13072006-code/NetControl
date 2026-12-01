// Isolated production-component rendering. No browser, auth API, Socket or DB writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

test('the app shell declares a local PNG favicon for the production build', async () => {
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const icon = index.match(/<link rel="icon" type="image\/png" href="(\/src\/[^"]+\.png)"\s*\/?>/)?.[1];
  assert.ok(icon);
  const bytes = await readFile(new URL('..' + icon, import.meta.url));
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('UI-2 production workspaces preserve verification and separate machine/session contexts', async t => {
  const vite = await createServer({ configFile:false, root:fileURLToPath(new URL('..',import.meta.url)), plugins:[react()], logLevel:'error', server:{middlewareMode:true,host:'127.0.0.1',hmr:false,ws:false,watch:null}, optimizeDeps:{noDiscovery:true} });
  const priorStorage=globalThis.sessionStorage, priorFetch=globalThis.fetch;
  const storageReads=[];
  globalThis.sessionStorage={ getItem:key=>{storageReads.push(key);return null;} };
  globalThis.fetch=()=>assert.fail('No HTTP allowed in SSR fixture');
  try {
    const load=path=>vite.ssrLoadModule(`/src/${path}`);
    const {AdminPage}=await load('pages/AdminPage.jsx');
    const {ClientPage,CustomerWorkspace}=await load('pages/ClientPage.jsx');
    const {ChatPanel}=await load('components/ChatPanel.jsx');
    const {CustomerSupport}=await load('components/SmartSupport.jsx');
    const {AdminOverview}=await load('components/AdminOverview.jsx');
    const {MachineWorkspace,initialMachineFilters}=await load('components/MachineWorkspace.jsx');
    const {SessionWorkspace}=await load('components/SessionWorkspace.jsx');
    const {MachineCard}=await load('components/MachineCard.jsx');
    const {ExtensionPanel,ExtensionRecords}=await load('components/ExtensionPanel.jsx');
    const {CustomerSessionHistory}=await load('components/SessionHistory.jsx');
    const {WorkspaceNav,KeepPanel}=await load('components/Workspace.jsx');
    const {adminSections,clientSections}=await load('components/workspaceSections.js');
    const render=(Component,props)=>renderToStaticMarkup(createElement(Component,props));
    const noop=()=>{};
    const subscribe=()=>noop;
    const auth={user:{role:'customer',userId:'u1',username:'fixture-user'},token:'fixture-only',clear:noop};
    const now=performance.now(), clock={serverTimeMs:1000000,monotonicAt:now};
    const session={sessionId:'s1',userId:'u1',username:'fixture-user',machineId:'PC-01',status:'active',packageId:'p1',packageName:'Fixture 60m',priceVnd:10000,startedAt:1000000-1500000,expiresAt:1000000+2100000};
    const machines=[{machineId:'PC-01',displayName:'Fixture PC 1',status:'online',connections:2,customers:[auth.user]},{machineId:'PC-02',displayName:'Fixture PC 2',status:'offline',connections:0,customers:[]}];
    const sessions={'PC-01':session}, sessionSnapshot={sessions,revision:1,serverInstanceId:'fixture-boot'};
    const connection={status:'ready',transportConnected:true};
    await t.test('Customer chat keeps Quick Actions and FAQ visible regardless of session or API readiness', () => {
      const chat = render(ChatPanel, { auth, machineId:'PC-01', customerId:auth.user.userId, connection, visible:true, subscribeMessages:subscribe });
      assert.match(chat, /Nhắn tin với Admin/);
      assert.match(chat, /aria-label="Lịch sử trò chuyện"/);
      assert.match(chat, /Thao tác nhanh/);
      assert.match(chat, /Câu hỏi thường gặp/);
      const state = { enabled:true, faq:[{ id:'payment', question:'Thanh toán thế nào?' }] };
      const props = { auth, machineId:'PC-01', connection, state };
      const checkAction = (html, label, disabled) => {
        const button = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(([, attributes, content]) =>
          attributes.includes('class="quick-action"') && content.includes(`<span>${label}</span>`));
        assert.ok(button, label);
        assert.equal(button[1].includes('disabled=""'), disabled, label);
      };
      const inactive = render(CustomerSupport, { ...props, sessionState:'inactive' });
      assert.match(inactive, /Cần phiên đang chạy tại máy này/);
      checkAction(inactive, 'Máy giật / lag', true);
      checkAction(inactive, 'Kiểm tra đơn', false);
      checkAction(inactive, 'Gia hạn phiên', true);
      assert.match(inactive, /<button[^>]*aria-expanded="false"[^>]*>.*?<span>Câu hỏi thường gặp<\/span><\/button>/);
      const active = render(CustomerSupport, { ...props, sessionState:'active' });
      checkAction(active, 'Máy giật / lag', false);
      checkAction(active, 'Gia hạn phiên', false);
      const unavailable = render(CustomerSupport, { ...props, sessionState:'inactive', state:{ enabled:false, code:'SUPPORT_MIGRATION_REQUIRED' } });
      assert.match(unavailable, /chưa được cập nhật trên máy chủ/);
      checkAction(unavailable, 'Kiểm tra đơn', true);
      assert.match(unavailable, /Câu hỏi thường gặp/);
    });
    const props={machines,sessions,sessionSnapshot,clock,reliable:true,sessionReliable:true,refreshing:false,command:()=>assert.fail('No command in SSR'),customers:[auth.user],packages:[{packageId:'p1',name:'Fixture 60m',priceVnd:10000}],onOpenMachine:noop};

    await t.test('Graphite workspaces wrap login; token scopes remain distinct and no socket starts in SSR',()=>{
      const admin=render(AdminPage,{}), client=render(ClientPage,{machineId:'PC-01'});
      assert.match(admin,/data-theme="admin"/);assert.match(admin,/VẬN HÀNH PHÒNG MÁY/);assert.match(admin,/Đăng nhập Admin/);
      assert.match(client,/data-theme="client"/);assert.match(client,/Máy trạm PC-01/);assert.match(client,/Đang chờ xác minh máy trạm/);
      assert.doesNotMatch(client, /<form/);
      assert.deepEqual(storageReads,['netcontrol:auth:admin','netcontrol:auth:client:PC-01']);
      assert.equal(vite.httpServer,null);
    });
    await t.test('Grouped Admin navigation retains all services; Client has five destinations in one navigation',()=>{
      const workspace={active:'overview',navigate:noop};
      const html=render(WorkspaceNav,{items:adminSections,workspace,grouped:true});
      assert.match(html,/<details class="nav-services"/);assert.match(html,/Dịch vụ phụ/);
      for(const text of ['Máy &amp; kết nối','Phiên &amp; chuyển máy','Tin nhắn','Đơn hàng','Chi phí &amp; thu tiền','Lịch sử','Gia hạn thời gian'])assert.ok(html.includes(text),text);
      const client=render(WorkspaceNav,{items:clientSections,workspace,inline:true});
      assert.deepEqual(clientSections.map(item => item.label), ['Phiên', 'Gia hạn', 'Dịch vụ', 'Hỗ trợ', 'Lịch sử']);
      assert.equal((client.match(/class="nav-item /g)||[]).length, 5);
      assert.doesNotMatch(client,/mobile-menu/);
    });
    await t.test('KeepPanel does not mount unvisited children and keeps visited sections rendered but hidden',()=>{
      let mounts=0;function Fixture(){mounts++;return createElement('input',{defaultValue:'draft'});}
      render(KeepPanel,{id:'orders',workspace:{active:'overview',visited:new Set(['overview'])},children:createElement(Fixture)});assert.equal(mounts,0);
      const html=render(KeepPanel,{id:'orders',workspace:{active:'overview',visited:new Set(['overview','orders'])},children:createElement(Fixture)});
      assert.equal(mounts,1);assert.match(html,/<div id="panel-orders" hidden=""/);assert.match(html,/value="draft"/);
    });
    const workQueue = { queue: { orders: { orders: [], nextBefore: null }, extensions: { extensions: [{ currentMachineId: 'PC-01' }], nextBefore: null } }, loading: false, error: '' };
    await t.test('Overview shows verified KPIs, compact room, actionable queue and secondary analytics',()=>{
      const html=render(AdminOverview,{...props,auth,connection,visible:true,subscribeOrders:subscribe,subscribeExtensions:subscribe,workQueue,openMachines:noop,openQueue:noop,thresholdNow:now});
      assert.match(html,/Máy đã đăng ký/);assert.match(html,/Máy không có phiên/);assert.match(html,/Phiên đang chạy/);assert.match(html,/Mở quản lý máy/);
      assert.match(html,/Hoạt động gần đây/);assert.match(html,/PC-01 · Đang sử dụng · Client có Customer/);
      assert.match(html,/Cần xử lý/);assert.match(html,/Giá trị ghi nhận theo ngày/);
      assert.ok(html.indexOf('Cần xử lý') < html.indexOf('Giá trị ghi nhận theo ngày'));
      assert.equal((html.match(/Đơn chờ tiếp nhận/g) || []).length, 1);
      assert.equal((html.match(/Gia hạn chờ duyệt/g) || []).length, 1);
      assert.doesNotMatch(html,/room-plan|data-seat=/);
      assert.match(html,/Danh mục logic · Client 1 đăng nhập, 0 khách, 1 chưa kết nối/);assert.doesNotMatch(html,/RTT|18 ms|192\.168/);
    });
    await t.test('Both machine modes share search and alert filters and keep the original session action panel', () => {
      const base = { ...props, connection, workQueue, catalogReady: true, displayReliable: true, visible: true,
        thresholdNow: now, filters: { ...initialMachineFilters, query: 'fixture-user', alert: 'renewal' }, setFilters: noop,
        setView: noop, onSelect: noop, onClose: noop };
      const map = render(MachineWorkspace, { ...base, view: 'map' });
      const list = render(MachineWorkspace, { ...base, view: 'list' });
      for (const html of [map, list]) {
        assert.match(html, /1\/2 máy phù hợp/);
        assert.match(html, /data-machine-id="PC-01"/);
        assert.doesNotMatch(html, /data-machine-id="PC-02"/);
      }
      assert.match(map, /room-seat-match/);
      assert.doesNotMatch(list, /data-seat=|room-seat-empty/);
      assert.match(list, /<details class="ops-advanced"><summary>Bộ lọc nâng cao/);
      const detail = render(MachineWorkspace, { ...base, view: 'map', selectedId: 'PC-01', detailOpen: true, sessionReliable: false });
      assert.match(detail, /id="machine-detail-panel"/);
      assert.match(detail, /<button[^>]*disabled=""[^>]*>Kết thúc phiên/);
    });
    await t.test('Admin machine counts distinguish a connected active session from an offline active session', () => {
      const html = render(MachineWorkspace, { ...props, sessions: {...sessions, 'PC-02': {...session, machineId:'PC-02', userId:'u2'}},
        connection, workQueue, catalogReady:true, displayReliable:true, visible:true, thresholdNow:now,
        filters:initialMachineFilters, setFilters:noop, view:'list', setView:noop, onSelect:noop, onClose:noop });
      assert.match(html, /<dt>Phiên đang chạy<\/dt><dd>2<\/dd>/);
      assert.match(html, /<dt>Đang sử dụng<\/dt><dd>1<\/dd>/);
      assert.match(html, /<dt>Mất kết nối · Còn phiên<\/dt><dd>1<\/dd>/);
    });
    await t.test('Session view is a Session list, preserves deadline/package/price and masks stale clocks',()=>{
      const before=JSON.stringify(session);
      const ready=render(SessionWorkspace,props), stale=render(SessionWorkspace,{...props,clock:null,reliable:false,sessionReliable:false});
      assert.match(ready,/class="session-list-row"/);assert.match(ready,/#s1/);assert.match(ready,/Fixture 60m/);assert.match(ready,/10\.000 VNĐ/);assert.match(ready,/Deadline Server/);
      assert.doesNotMatch(ready,/class="machine-grid"/);assert.match(ready,/Chuyển \/ kết thúc/);
      assert.match(stale,/data-snapshot-state="unverified"/);assert.doesNotMatch(stale,/data-snapshot-state="verified"/);assert.equal(JSON.stringify(session),before);
    });
    await t.test('Compact machine details retain ready guard, end confirmation entry and target eligibility',()=>{
      const sync=render(MachineCard,{...props,machine:machines[0],session,compact:true,selected:true,sessionReliable:false,refreshing:true});
      assert.match(sync,/aria-expanded="true"/);assert.match(sync,/Logical machine/);assert.match(sync,/data-snapshot-state="previous"/);
      assert.match(sync,/<button[^>]*disabled=""[^>]*>Kết thúc phiên/);assert.match(sync,/<button[^>]*disabled=""[^>]*>Chuyển máy/);
      assert.match(sync,/Thao tác phiên đang khóa/);
      const idle=render(MachineCard,{...props,machine:machines[1],compact:true});assert.match(idle,/id="machine-detail-PC-02" hidden=""/);
    });
    await t.test('Customer workspace has one clock and progress; syncing remains previous and stale has no old digits',()=>{
      const realtime={connection,sessionSnapshot,clock,subscribeMessages:subscribe,subscribeDirectMessages:subscribe,subscribeOrders:subscribe,subscribeExtensions:subscribe,command:props.command};
      const before=JSON.stringify(session);
      const ready=render(CustomerWorkspace,{auth,machineId:'PC-01',realtime});
      assert.equal((ready.match(/class="session-clock"/g)||[]).length,1);assert.equal((ready.match(/<progress/g)||[]).length,1);assert.match(ready,/Lịch sử/);
      const sync=render(CustomerWorkspace,{auth,machineId:'PC-01',realtime:{...realtime,connection:{status:'syncing',transportConnected:true},clock:null,lastVerified:{sessionSnapshot,clock}}});
      assert.match(sync,/data-snapshot-state="previous"/);assert.doesNotMatch(sync,/data-snapshot-state="verified"/);
      const stale=render(CustomerWorkspace,{auth,machineId:'PC-01',realtime:{...realtime,connection:{status:'stale',transportConnected:true},clock:null}});
      assert.match(stale,/data-snapshot-state="unverified"/);assert.doesNotMatch(stale,/<progress/);assert.equal(JSON.stringify(session),before);
      const offline = render(CustomerWorkspace, { auth, machineId: 'PC-01', realtime: { ...realtime, connection: { status: 'offline', transportConnected: false }, clock: null } });
      assert.match(offline, /data-snapshot-state="unverified"/);
      assert.doesNotMatch(offline, /Fixture 60m|class="session-clock"|Gia hạn ngay/);
    });
    await t.test('A new account cannot display the previous account session while the socket rebinds', () => {
      const realtime = { connection, sessionSnapshot, clock, command: props.command };
      const changed = { ...auth, token: 'fixture-other', user: { ...auth.user, userId: 'u2', username: 'other-user' } };
      for (const view of [realtime, { ...realtime, connection: { status: 'syncing', transportConnected: true }, clock: null, lastVerified: { sessionSnapshot, clock } }]) {
        const html = render(CustomerWorkspace, { auth: changed, machineId: 'PC-01', realtime: view });
        assert.match(html, /data-snapshot-state="unverified"/);
        assert.doesNotMatch(html, /fixture-user|Fixture 60m|#s1|session-clock|Gia hạn ngay/);
      }
    });
    await t.test('A verified handoff is shown only to its owner', () => {
      const handoff = { toMachineId: 'PC-21', userId: auth.user.userId };
      const realtime = { connection, sessionSnapshot: { ...sessionSnapshot, sessions: { 'PC-01': null }, handoff }, clock, command: props.command };
      const changed = { ...auth, user: { ...auth.user, userId: 'u2' } };
      assert.match(render(CustomerWorkspace, { auth, machineId: 'PC-01', realtime }), /Phiên đã chuyển sang PC-21/);
      assert.doesNotMatch(render(CustomerWorkspace, { auth: changed, machineId: 'PC-01', realtime }), /PC-21/);
    });
    await t.test('Renewal has compact context, both payment choices, collapsed history and no duplicate clock',()=>{
      const base={auth,connection,session,clock,sessionRevision:1,command:props.command,subscribeExtensions:subscribe};
      const ready=render(ExtensionPanel,base), stale=render(ExtensionPanel,{...base,connection:{status:'stale',transportConnected:true},clock:null});
      assert.match(ready,/renewal-context/);assert.match(ready,/value="cash"/);assert.match(ready,/value="bank_transfer"/);assert.match(ready,/<details class="renewal-history">/);assert.doesNotMatch(ready,/session-clock/);
      assert.match(stale,/<fieldset disabled="" class="renewal-method"/);assert.match(stale,/Thao tác đang khóa/);
    });
    await t.test('Customer history filters loaded sessions and keeps session status separate from payment', () => {
      const html = render(CustomerSessionHistory, {
        sessions:[session, { ...session, sessionId:'expired-fixture', machineId:'PC-02', status:'expired', endedAt:1250000 }],
        filter:'expired', onFilter:noop, nextBefore:'earlier', loadMore:noop,
      });
      assert.match(html, /data-status="expired">Hết hạn/);
      assert.match(html, /PC-02|expired-fixture/);
      assert.match(html, /Thanh toán gói<\/dt><dd>Chưa có xác nhận thu/);
      assert.match(html, /Xem các phiên trước/);
      assert.doesNotMatch(html, /PC-01|fixture-user|<table/);
    });
    await t.test('Pending cash/bank DEMO and the newest Server-confirmed result remain visible outside collapsed history',()=>{
      const row={extensionId:'e1',sessionId:'s1',packageName:'Fixture 30m',durationMinutes:30,amountVnd:5000,paymentMode:'demo',status:'pending',paymentMethod:'cash',transferReference:'FIXTURE_ONLY',createdAt:1000000,expiresAt:2000000,currentMachineId:'PC-01'};
      const base={admin:false,loading:false,before:null,connected:true,more:()=>assert.fail('No pagination during render')};
      for(const paymentMethod of ['cash','bank_transfer']){
        const html=render(ExtensionRecords,{...base,rows:[{...row,paymentMethod}]});
        const visible=html.split('<details class="renewal-history"')[0];
        assert.match(visible,/Chờ Admin xác nhận/);assert.match(visible,/DEMO/);assert.match(visible,paymentMethod==='cash'?/Tiền mặt/:/Chuyển khoản/);
        assert.doesNotMatch(visible,/Xác nhận và cộng giờ|vietqr-image/);
      }
      const confirmed={...row,status:'confirmed',originalSessionDeadline:2000000,newSessionDeadline:3800000,appliedAt:1500000,confirmedBy:'fixture-admin'};
      const html=render(ExtensionRecords,{...base,rows:[confirmed,{...row,extensionId:'older',status:'cancelled',cancellationReason:'Fixture'}]});
      const visible=html.split('<details class="renewal-history"')[0];
      assert.match(visible,/Admin đã xác nhận thủ công/);assert.match(visible,/Đã cộng 30 phút/);assert.doesNotMatch(visible,/Gia hạn #older/);assert.match(html,/Gia hạn #older/);
      assert.equal(confirmed.newSessionDeadline,3800000);
    });
  } finally {
    globalThis.fetch=priorFetch;
    if(priorStorage===undefined)delete globalThis.sessionStorage;else globalThis.sessionStorage=priorStorage;
    await vite.close();
  }
});
