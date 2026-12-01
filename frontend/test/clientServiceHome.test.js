import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

test('UI-5 public gateway and Customer order summaries', async t => {
  const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), configFile: false,
    plugins: [react()], logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  t.after(() => vite.close());
  const { CompactOrderCard, OrderDrawerContent, prioritizeOrders, hasOrderQr } = await vite.ssrLoadModule('/src/components/ClientOrders.jsx');
  const { HomePage, HomeMachineGrid, roomRows } = await vite.ssrLoadModule('/src/pages/HomePage.jsx');
  const { validRoomSnapshot } = await vite.ssrLoadModule('/src/components/usePublicRoom.js');
  const { MachineZoneLabel } = await vite.ssrLoadModule('/src/components/MachineZones.jsx');
  const { classifyMachine, groupMachines, placeMachines, zones } = await vite.ssrLoadModule('/src/components/roomLayout.js');
  const render = (component, props) => renderToStaticMarkup(createElement(component, props));
  const order = { orderId: '201', status: 'accepted', paymentMethod: 'bank_transfer', paymentStatus: 'unpaid', paymentMode: 'live',
    createdAt: Date.now(), machineAtOrder: 'PC-02', sessionId: '20', totalVnd: 15000, paymentReference: `NCORD${'B'.repeat(20)}`,
    bankName: 'Fixture bank', accountName: 'FIXTURE RECEIVER', accountNumber: 'TESTACCOUNT',
    qrUrl: 'https://img.vietqr.io/image/970422-TESTACCOUNT-compact2.svg?amount=15000',
    items: [{ productId: '1', name: 'Bánh mì', quantity: 1, unitPriceVnd: 10000, lineTotalVnd: 10000 },
      { productId: '2', name: 'Nước suối', quantity: 1, unitPriceVnd: 5000, lineTotalVnd: 5000 }] };

  await t.test('Compact cards show both statuses and route to an order by ID without bank data or full line items', () => {
    const markup = render(CompactOrderCard, { order });
    assert.match(markup, /Đơn #201/);
    assert.match(markup, /15\.000 VNĐ/);
    assert.match(markup, /Bánh mì ×1 · \+1 món/);
    assert.match(markup, /Đang chuẩn bị/);
    assert.match(markup, /Chưa thanh toán/);
    assert.match(markup, /Chi tiết đơn #201/);
    assert.match(markup, /Xem QR đơn #201/);
    assert.doesNotMatch(markup, /<img|TESTACCOUNT|FIXTURE RECEIVER|NCORD|Nước suối|\/món/);
  });
  await t.test('Only the selected payment view renders the correct QR, and DEMO keeps real bank fields hidden', () => {
    assert.doesNotMatch(render(OrderDrawerContent, { order, view: 'details', connected: true }), /<img|TESTACCOUNT|FIXTURE RECEIVER/);
    const live = render(OrderDrawerContent, { order, view: 'payment', connected: true });
    assert.match(live, /TESTACCOUNT-compact2\.svg\?amount=15000/);
    assert.match(live, new RegExp(order.paymentReference));
    assert.match(live, /Tôi đã chuyển khoản/);
    const demo = render(OrderDrawerContent, { order: { ...order, paymentMode: 'demo' }, view: 'payment', connected: true });
    assert.match(demo, /QR MÔ PHỎNG — KHÔNG CHUYỂN TIỀN/);
    assert.doesNotMatch(demo, /TESTACCOUNT|img\.vietqr\.io/);
  });
  await t.test('Quick filters distinguish waiting for reconciliation from unpaid and prioritize the new order', () => {
    const rows = [order, { ...order, orderId: '200', status: 'delivered', paymentStatus: 'pending_confirmation' },
      { ...order, orderId: '199', status: 'cancelled' }, { ...order, orderId: '198', paymentStatus: 'paid' }];
    assert.deepEqual(prioritizeOrders(rows, 'unpaid').map(row => row.orderId), ['201']);
    assert.deepEqual(prioritizeOrders(rows, 'active').map(row => row.orderId), ['201', '198']);
    assert.equal(prioritizeOrders(rows, 'all', '198')[0].orderId, '198');
    assert.equal(hasOrderQr(rows[1]), false);
    assert.equal(hasOrderQr(rows[2]), false);
  });
  await t.test('Home defaults to all 30 planned IDs and exposes only server verified registered routes', () => {
    const machines = [
      { machineId: 'PC-30', zone: 'C', slot: 'C10', connection: 'online', occupancy: 'idle' },
      { machineId: 'PC-11', zone: 'B', slot: 'B01', connection: 'offline', occupancy: 'active' },
    ];
    const snapshot = { machines, verified: true, observedAt: 100 };
    assert.ok(validRoomSnapshot(snapshot));
    assert.equal(validRoomSnapshot({ ...snapshot, machines: [...machines, machines[0]] }), false);
    assert.equal(validRoomSnapshot({ ...snapshot, machines: [{ ...machines[0], slot: 'A01' }] }), false);
    const rows = roomRows(machines, true);
    const verified = render(HomeMachineGrid, { rows, verified: true });
    assert.equal((verified.match(/class="live-room-seat room-state-/g) || []).length, 30);
    assert.match(verified, /room-state-available/);
    assert.match(verified, /room-state-disconnected/);
    assert.match(verified, /Chưa đăng ký/);
    assert.match(verified, /href="\/client\/PC-30"/);
    assert.match(verified, /href="\/client\/PC-11"/);
    assert.doesNotMatch(verified, /href="\/client\/PC-01"/);
    const stale = render(HomeMachineGrid, { rows: roomRows(machines, false), verified: false });
    assert.match(stale, /Chưa xác minh/);
    assert.doesNotMatch(stale, /href=|room-state-available/);
    const empty = render(HomeMachineGrid, { rows, verified: true, query: 'PC-77', onReset: () => {} });
    assert.equal((empty.match(/Không có PC phù hợp/g) || []).length, 1);
    assert.match(empty, /Xóa bộ lọc/);
    assert.match(verified, /data-zone-tier="basic".*room-state-available/);
    assert.equal((verified.match(/Giá theo gói giờ chung · Phần cứng chưa xác minh/g) || []).length, 3);
    assert.doesNotMatch(render(HomeMachineGrid, { rows, verified: true, query: 'pc-30' }), /PC-11/);
    assert.doesNotMatch(render(HomeMachineGrid, { rows, verified: true, status: 'offline', zone: 'C' }), /href="\/client\//);
    assert.doesNotMatch(render(HomeMachineGrid, { rows, verified: true, status: 'busy' }), /href="\/client\/PC-11"/);
    assert.match(render(HomeMachineGrid, { rows, verified: true, status: 'disconnected' }), /href="\/client\/PC-11"/);
    const loading = render(HomePage);
    assert.match(loading, /href="\/admin"[^>]*>Đăng nhập Admin/);
    assert.doesNotMatch(loading, /href="\/client\//);
  });
  await t.test('Zone tiers and planned slots exclude technical machines without changing their identity', () => {
    assert.deepEqual(zones.map(zone => [zone.id, zone.zoneTier, zone.icon]), [['A','high','zap'],['B','standard','machines'],['C','basic','layers']]);
    const fallback = { machineId: 'FIXTURE-UNASSIGNED-0123456789-LONG', status: 'offline' };
    assert.ok(placeMachines([fallback]).every(value => value === null));
    assert.deepEqual(classifyMachine(fallback.machineId), { zone: null, slotId: null, machineTier: null });
    assert.deepEqual(groupMachines([fallback]).unassigned, [fallback]);
    const html = render(HomeMachineGrid, { rows: roomRows([fallback], true), verified: true });
    assert.doesNotMatch(html, /FIXTURE-UNASSIGNED|href="\/client\//);
    assert.match(render(MachineZoneLabel, { machineId: 'PC-02' }), /A02 · High Performance/);
    assert.match(render(MachineZoneLabel, { machineId: fallback.machineId }), /Chưa phân loại/);
    assert.equal(render(MachineZoneLabel, { machineId: 'PC-02', verified: false }), '');
    const full = Array.from({ length: 30 }, (_, index) => ({ machineId: `PC-${String(index + 1).padStart(2, '0')}`, status: 'offline' }));
    assert.equal(new Set(placeMachines(full).map(machine => machine.machineId)).size, 30);
    assert.deepEqual(Object.values(groupMachines(full)).map(group => group.length), [10,10,10,0]);
    assert.equal(placeMachines([...full, fallback]).length, 30);
  });
});
