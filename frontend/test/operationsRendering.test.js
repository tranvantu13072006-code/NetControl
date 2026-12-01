// Actual production React render fixtures, not browser interaction or visual QA.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

test('UI-3 production grid, charts and hero expose real-data semantics and safe session states',async t=>{
  const warnings=[];
  t.mock.method(console,'error',(...args)=>warnings.push(args.join(' ')));
  t.mock.method(console,'warn',(...args)=>warnings.push(args.join(' ')));
  const vite=await createServer({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),plugins:[react()],logLevel:'error',server:{middlewareMode:true,host:'127.0.0.1',hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}});
  try{
    const {MachineTile}=await vite.ssrLoadModule('/src/components/MachineTile.jsx');
    const {ClientSession}=await vite.ssrLoadModule('/src/components/ClientSession.jsx');
    const {AnalyticsCharts}=await vite.ssrLoadModule('/src/components/AnalyticsPanel.jsx');
    const {RoomMap}=await vite.ssrLoadModule('/src/components/RoomMap.jsx');
    const {BarChart,DonutChart}=await vite.ssrLoadModule('/src/components/Charts.jsx');
    const render=(Component,props)=>renderToStaticMarkup(createElement(Component,props)),noop=()=>{};
    const clock={serverTimeMs:1000000,monotonicAt:performance.now()},session={sessionId:'s1',userId:'u1',username:'fixture',machineId:'PC-01',status:'active',packageId:'p1',packageName:'Fixture 60m',priceVnd:10000,startedAt:500000,expiresAt:2800000};
    const machine={machineId:'PC-01',displayName:'Fixture PC',status:'online',connections:2};
    const props={machine,session,clock,reliable:true,sessionReliable:true,now:performance.now(),onSelect:noop};
    await t.test('Live tile has independent labels; Offline active never renders a verified countdown',()=>{
      const ready=render(MachineTile,props),offline=render(MachineTile,{...props,machine:{...machine,status:'offline'}});
      assert.match(ready,/presence-online/);assert.match(ready,/usage-active/);assert.match(ready,/data-snapshot-state="verified"/);
      assert.match(offline,/presence-offline/);assert.match(offline,/usage-active/);assert.match(offline,/Phiên vẫn chạy trên Server/);assert.doesNotMatch(offline,/class="session-clock"/);
    });
    await t.test('Pending renewal is an additional signal and does not relabel the source session',()=>{
      const html=render(MachineTile,{...props,pendingRenewal:true,pendingOrder:true});assert.match(html,/tone-renewal/);assert.match(html,/usage-active/);assert.match(html,/Có gia hạn chờ/);assert.match(html,/Có đơn chờ/);
    });
    await t.test('Room map preserves logical positions under filtering and keeps offline sessions independent', () => {
      const second = { ...machine, machineId: 'PC-02', status: 'offline' };
      const props = { machines: [second, machine], sessions: { 'PC-02': session }, catalogReady: true, reliable: true, sessionReliable: true,
        clock, pendingRenewals: new Set(), pendingOrders: new Set(), onSelect: noop };
      const all = render(RoomMap, { ...props, matching: props.machines });
      const filtered = render(RoomMap, { ...props, matching: [second] });
      assert.equal([...all.matchAll(/data-seat="[ABC]\d{2}"/g)].length, 30);
      assert.equal([...all.matchAll(/class="room-seat room-seat-empty"/g)].length, 28);
      assert.match(all, /data-machine-id="PC-01" data-seat="A01"/);
      assert.match(all, /data-machine-id="PC-02" data-seat="A02"/);
      assert.match(filtered, /data-machine-id="PC-02" data-seat="A02"/);
      assert.match(filtered, /room-seat-filtered/);
      assert.doesNotMatch(filtered, /data-machine-id="PC-01"|session-clock/);
      assert.match(filtered, /room-state-disconnected/);
      assert.match(filtered, /room-seat-status[^>]*>Mất kết nối · Còn phiên/);
      const stale = render(RoomMap, { ...props, matching: [second], stale: true, reliable: false, sessionReliable: false });
      assert.match(stale, /room-seat tone-stale/);
      assert.match(stale, /room-seat-status[^>]*>Lỗi đồng bộ/);
      assert.doesNotMatch(stale, /room-state-disconnected/);
    });
    await t.test('Room map differentiates a missing catalog from empty seats and contains only standard PCs', () => {
      const base = { pendingRenewals: new Set(), pendingOrders: new Set(), onSelect: noop };
      const waiting = render(RoomMap, { ...base, machines: [], matching: [], catalogReady: false });
      assert.equal([...waiting.matchAll(/class="room-seat room-seat-waiting"/g)].length, 30);
      assert.doesNotMatch(waiting, /class="room-seat room-seat-empty"|data-machine-id=/);
      const machines = Array.from({ length: 32 }, (_, index) => ({ ...machine, machineId: `PC-${String(index + 1).padStart(2, '0')}` })).reverse();
      const full = render(RoomMap, { ...base, machines, matching: machines, catalogReady: true, reliable: true, sessionReliable: true });
      assert.match(full, /data-machine-id="PC-11" data-seat="B01"/);
      assert.match(full, /data-machine-id="PC-30" data-seat="C10"/);
      assert.doesNotMatch(full, /data-machine-id="PC-3[12]"/);
      assert.equal([...full.matchAll(/data-machine-id=/g)].length, 30);
    });
    await t.test('Completed sessions are compact, with separate titles and details behind a disclosure',()=>{
      const base={username:'fixture',machineId:'PC-01',clock,reliable:true,displayReliable:true,navigate:noop};
      for (const [status, title] of [['expired', 'Phiên đã hết hạn'], ['ended', 'Phiên đã kết thúc']]) {
        const html = render(ClientSession, { ...base, session: { ...session, status } });
        assert.match(html, new RegExp(`session-state-card session-state-${status}`));
        assert.match(html, new RegExp(title));
        assert.match(html, /Liên hệ Admin/);
        assert.match(html, /Xem lịch sử/);
        assert.match(html, /<details class="session-more"><summary>Chi tiết phiên trước<\/summary>/);
        assert.doesNotMatch(html, /session-active-stage|class="session-clock"|Gia hạn ngay|<progress/);
      }
    });
    await t.test('No session and unverified session use different compact states without private details', () => {
      const base = { username: 'fixture', machineId: 'PC-01', clock, reliable: true, displayReliable: true, navigate: noop };
      const idle = render(ClientSession, { ...base, session: null });
      assert.match(idle, /session-state-empty.*Chưa có phiên hoạt động/);
      assert.match(idle, /Liên hệ Admin/);
      assert.doesNotMatch(idle, /<details|Hạn phiên|Giá gói|timer-ring|Gia hạn ngay/);
      const unverified = render(ClientSession, { ...base, session, reliable: false, displayReliable: false, clock: null });
      assert.match(unverified, /session-state-unverified.*Đang chờ xác minh phiên/);
      assert.doesNotMatch(unverified, /<details|Fixture 60m|timer-ring|Gia hạn ngay/);
    });
    await t.test('Client countdown uses trustworthy progress; syncing stays previous, missing duration omits progress',()=>{
      const base={username:'fixture',machineId:'PC-01',session,clock,reliable:true,displayReliable:true,navigate:noop};
      const before=JSON.stringify(session),active=render(ClientSession,base),sync=render(ClientSession,{...base,reliable:false,refreshing:true});
      assert.match(active,/session-active-stage/);assert.match(active,/clock-client/);assert.doesNotMatch(active,/timer-ring/);assert.match(active,/<button class="primary-button clock-extension">Gia hạn ngay/);assert.equal((active.match(/class="session-clock"/g)||[]).length,1);assert.match(active,/<progress/);assert.match(sync,/data-snapshot-state="previous"/);assert.doesNotMatch(sync,/data-snapshot-state="verified"/);
      assert.match(sync, /class="primary-button clock-extension" disabled=""/);
      const unknown=render(ClientSession,{...base,session:{...session,startedAt:null}});assert.doesNotMatch(unknown,/timer-ring|<progress/);assert.equal(JSON.stringify(session),before);
    });
    await t.test('Near expiry uses an announced threshold and zero only waits for the Server', () => {
      const base = { username: 'fixture', machineId: 'PC-01', clock, reliable: true, displayReliable: true, navigate: noop };
      for (const [delta, tone] of [[480000, 'soon'], [240000, 'critical']]) {
        const html = render(ClientSession, { ...base, session: { ...session, expiresAt: clock.serverTimeMs + delta } });
        assert.match(html, new RegExp(`time-${tone} clock-client`));
        assert.match(html, /time-warning" role="status" aria-live="polite"/);
        assert.match(html, /Gia hạn ngay/);
      }
      const zero = render(ClientSession, { ...base, session: { ...session, expiresAt: clock.serverTimeMs - 1 } });
      assert.match(zero, /Chờ Server xác nhận hết hạn/);
      assert.doesNotMatch(zero, /Gia hạn ngay|Phiên đã hết hạn/);
    });
    await t.test('Bar/donut charts have titles, legends, units, tooltip and accessible data tables; empty is honest',()=>{
      const html=render(BarChart,{title:'Fixture recorded',description:'Not collected revenue',rows:[{label:'2026-11-08',value:10000}],series:[{key:'value',label:'Ghi nhận',color:'#1D4ED8'}]});
      assert.match(html,/role="tooltip"/);assert.match(html,/<title>/);assert.match(html,/Xem bảng số liệu/);assert.match(html,/10\.000/);
      const empty=render(DonutChart,{title:'Empty',items:[{key:'x',label:'Không có',value:0,color:'#64748B'}]});assert.match(empty,/Chưa có dữ liệu/);assert.doesNotMatch(empty,/<svg/);
    });
    await t.test('Analytics renders recorded cohorts, unknown collections and DEMO disclosure from API contract',()=>{
      const aggregate={count:1,recordedVnd:10000,confirmedVnd:5000,demoConfirmedVnd:5000,cancelledPaidVnd:0,unknownCount:0};
      const data={range:{from:'2026-11-08',to:'2026-11-08'},generatedAt:1000000,totals:{sessions:{...aggregate,confirmedVnd:null,unknownCount:1},renewals:aggregate,food:{...aggregate,cancelledPaidVnd:2000}},days:[{date:'2026-11-08',sessions:aggregate,renewals:aggregate,food:aggregate}]};
      const html=render(AnalyticsCharts,{data});
      for(const label of ['Cơ cấu giá trị ghi nhận','Giá trị ghi nhận theo ngày','Phiên được mở theo ngày','Chưa có dữ liệu chi phí vận hành để thống kê','DEMO','Chưa có sổ thu tiền phiên'])assert.ok(html.includes(label),label);
      assert.doesNotMatch(html,/Tình trạng phòng máy|RTT|192\.168/);
      const awaiting = render(AnalyticsCharts, { data: null });
      assert.match(awaiting, /Chi phí vận hành/);
      assert.doesNotMatch(awaiting, /class="bar-chart"|class="donut-chart"/);
    });
    assert.deepEqual(warnings,[],'No React warnings in production-component SSR fixtures');
  }finally{await vite.close();}
});
