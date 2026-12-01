import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

test('Bank transfer separates DEMO from payable LIVE and respects pending and offline states', async () => {
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, plugins: [react()], logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  try {
    const { OrderPayment, transferReportReceipt } = await vite.ssrLoadModule('/src/components/OrderPayment.jsx');
    const { demoTransferText } = await vite.ssrLoadModule('/src/components/BankTransferDetails.jsx');
    const { ExtensionRecords } = await vite.ssrLoadModule('/src/components/ExtensionPanel.jsx');
    const render = (order, props) => renderToStaticMarkup(createElement(OrderPayment, { order, connected: true, ...props }));
    const demo = { orderId: '10', status: 'delivered', paymentMode: 'demo', paymentMethod: 'bank_transfer',
      paymentStatus: 'unpaid', totalVnd: 15000, paymentReference: 'NCORD0123456789ABCDEF0123' };
    const demoHtml = render(demo);
    assert.match(demoHtml, /NetControl Demo/);
    assert.match(demoHtml, /15\.000 VNĐ/);
    assert.match(demoHtml, /Báo chuyển khoản mô phỏng/);
    assert.match(demoHtml, /<img[^>]+data:image\/svg\+xml/);
    assert.match(demoHtml, /QR MÔ PHỎNG — KHÔNG CHUYỂN TIỀN/);
    assert.doesNotMatch(demoHtml, /Sao chép số tài khoản|img\.vietqr\.io|TESTACCOUNT/);
    assert.equal(demoTransferText(15000, demo.paymentReference, '10'), `NETCONTROL DEMO\nKHONG CHUYEN TIEN\nDon hang #10\nSo tien mo phong: 15000 VND\nTham chieu: ${demo.paymentReference}`);
    assert.equal(demoTransferText(0, demo.paymentReference, '10'), null);
    assert.equal(demoTransferText(15000, '000201invalid', '10'), null);
    assert.doesNotMatch(render({ ...demo, qrUrl:'https://img.vietqr.io/image/synthetic.svg', accountNumber:'TESTACCOUNT' }), /img\.vietqr\.io|TESTACCOUNT/);
    const pending = render({ ...demo, paymentStatus: 'pending_confirmation' });
    assert.match(pending, /Chờ Admin xác nhận/);
    assert.doesNotMatch(pending, /Báo chuyển khoản mô phỏng/);
    const confirmed = render({ ...demo, paymentStatus: 'paid', paidAt: 1000, paymentConfirmedBy: '1' });
    assert.match(confirmed, /Đã xác nhận mô phỏng/);
    assert.equal(transferReportReceipt({ ...demo, paymentStatus: 'pending_confirmation' }), 'Đã báo chuyển khoản mô phỏng cho đơn #10.');
    assert.equal(transferReportReceipt({ ...demo, paymentStatus: 'paid' }), 'Đã báo chuyển khoản mô phỏng cho đơn #10.');
    const live = { ...demo, paymentMode: 'live', accountNumber: 'TESTACCOUNT', accountName: 'TEST RECEIVER',
      bankName: 'TEST BANK', qrUrl: 'https://img.vietqr.io/image/970422-TESTACCOUNT-compact2.svg' };
    assert.equal(transferReportReceipt(live), 'Đã báo chuyển khoản cho đơn #10.');
    const liveHtml = render(live);
    assert.match(liveHtml, /<img[^>]+data-qr-status="loading"[^>]+compact2\.svg/);
    assert.match(liveHtml, /Đang tải ảnh VietQR/);
    assert.match(liveHtml, /VietQR LIVE/);
    assert.match(liveHtml, /CHUYỂN KHOẢN NGÂN HÀNG|Chưa thanh toán/);
    assert.match(liveHtml, /Sao chép số tiền/);
    assert.doesNotMatch(liveHtml, /QR MÔ PHỎNG|data:image/);
    const invalid = render({ ...live, qrUrl:null });
    assert.match(invalid, /VietQR chưa khả dụng/);
    assert.doesNotMatch(invalid, /<img|Sao chép số tài khoản/);
    for (const qrUrl of [live.qrUrl.replace('https:', 'http:'), live.qrUrl.replace('vietqr.io', 'example.test'), live.qrUrl.replace('/image/', '/other/')]) {
      const rejected = render({ ...live, qrUrl });
      assert.doesNotMatch(rejected, /<img|Sao chép số tài khoản|QR MÔ PHỎNG/);
      assert.match(rejected, /VietQR chưa khả dụng/);
    }
    assert.doesNotMatch(render(live, { admin: true }), /<img/);
    assert.doesNotMatch(render({ ...live, paymentStatus: 'pending_confirmation' }), /<img|Tôi đã chuyển khoản/);
    const offline = render(live, { connected: false });
    assert.doesNotMatch(offline, /<img|Sao chép số tài khoản/);
    assert.match(offline, /disabled=""[^>]*>Tôi đã chuyển khoản/);

    const renewal = { ...live, extensionId:'12', status:'pending', currentMachineId:'PC-01',
      amountVnd:15000, transferReference:'NCEXT0123456789ABCDEF0123' };
    const renderRenewal = row => renderToStaticMarkup(createElement(ExtensionRecords, { rows:[row], connected:true }));
    assert.match(renderRenewal(renewal), /<img[^>]+compact2\.svg/);
    assert.match(renderRenewal(renewal), /Tôi đã chuyển khoản/);
    const reported = renderRenewal({ ...renewal, transferReportedAt:1000 });
    assert.match(reported, /Chờ đối chiếu/);
    assert.doesNotMatch(reported, /<img|Tôi đã chuyển khoản|Đã xác nhận thanh toán/);
    assert.doesNotMatch(renderRenewal({ ...renewal, status:'confirmed' }), /<img|Sao chép số tiền/);
    const legacy = renderRenewal({ ...renewal, paymentMode:'demo' });
    assert.match(legacy, /QR MÔ PHỎNG — KHÔNG CHUYỂN TIỀN/);
    assert.doesNotMatch(legacy, /compact2\.svg|TESTACCOUNT|TEST RECEIVER/);
  } finally { await vite.close(); }
});

test('Admin bell distinguishes recent event types from exact work-queue counts and empty state', async () => {
  const vite = await createServer({ root:fileURLToPath(new URL('..',import.meta.url)), configFile:false,
    plugins:[react()], logLevel:'error', server:{ middlewareMode:true, hmr:false, watch:null } });
  try {
    const { AdminNotificationPanel, orderAlertKey } = await vite.ssrLoadModule('/src/components/AdminNotifications.jsx');
    const { WorkspaceNav } = await vite.ssrLoadModule('/src/components/Workspace.jsx');
    const render = (component,props) => renderToStaticMarkup(createElement(component,props));
    const props = { counts:{pending:2,transfers:1,renewals:0,orders:2}, expiring:1 };
    assert.match(render(AdminNotificationPanel,{...props,alerts:[]}), /Chưa có thông báo mới/);
    const created = {kind:'created', orderId:'23', username:'fixture', machineId:'PC-01', totalVnd:15000, itemCount:2, createdAt:Date.now()};
    const reported = {...created,kind:'transfer_reported',demo:true};
    assert.notEqual(orderAlertKey(created),orderAlertKey(reported));
    const html = render(AdminNotificationPanel,{...props,alerts:[created,reported]});
    assert.match(html, /Đơn hàng mới #23/);
    assert.match(html, /Khách báo chuyển khoản DEMO #23/);
    assert.match(html, /Đơn chờ tiếp nhận <strong>2/);
    assert.match(html, /Chuyển khoản chờ đối chiếu <strong>1/);
    assert.match(html, /PC-01 · fixture · 15\.000 VNĐ/);
    assert.match(render(WorkspaceNav,{items:[{id:'orders',label:'Đơn hàng',badge:props.counts.orders}],workspace:{active:'overview'}}), /Đơn hàng, 2 cần xử lý/);
  } finally { await vite.close(); }
});

test('VietQR preview form accepts only record type and ID and the result shows the stored VND amount', async () => {
  const vite = await createServer({ root:fileURLToPath(new URL('..',import.meta.url)), configFile:false,
    plugins:[react()], logLevel:'error', server:{ middlewareMode:true, hmr:false, watch:null }, optimizeDeps:{noDiscovery:true} });
  try {
    const { VietQrPreview, VietQrPreviewResult } = await vite.ssrLoadModule('/src/components/VietQrPreview.jsx');
    const form = renderToStaticMarkup(createElement(VietQrPreview, { auth:{} }));
    assert.match(form, /XEM TRƯỚC — CHƯA XÁC NHẬN THANH TOÁN/);
    assert.match(form, /Không cần xác nhận chuyển tiền/);
    assert.equal((form.match(/<input/g) ?? []).length, 1);
    assert.match(form, /Mã đơn hàng/);
    for (const [kind, title, amount, formatted] of [['order', 'Đơn hàng', 15000, '15.000'], ['extension', 'Yêu cầu gia hạn', 30001, '30.001']]) {
      const record = { kind, id:'10', amountVnd:amount, reference:`NC${kind === 'order' ? 'ORD' : 'EXT'}${'A'.repeat(20)}`,
        bankName:'MB Bank', accountName:'TEST RECEIVER', qrUrl:'https://img.vietqr.io/image/fixture.svg' };
      const html = renderToStaticMarkup(createElement(VietQrPreviewResult, { record }));
      assert.ok(html.includes(`${title} #10`));
      assert.ok(html.includes(`${formatted} VNĐ`));
      assert.ok(html.includes(record.reference));
      assert.match(html, /MB Bank|TEST RECEIVER/);
      assert.match(html, /data-qr-status="loading"/);
      assert.doesNotMatch(html, /Sao chép|Đã chuyển khoản|Chuyển tiền ngay|QR MÔ PHỎNG/);
    }
  } finally { await vite.close(); }
});
