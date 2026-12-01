import assert from 'node:assert/strict';
import test from 'node:test';
import { availableAudioContext, coordinateNotificationSound, createNotificationSoundGate, loadAudioPreferences, playNotificationTone, unlockNotificationAudio } from '../src/components/notificationAudio.js';
import { canOpenHandoff, describeNotification, enqueueNotification, maxVisibleNotifications, mergeNotifications, notificationTarget } from '../src/components/notificationModel.js';

const event = (type, id = '42', data = {}, createdAt = 5000) => ({ type, entityId: id, data, createdAt, eventId: `${type}:${id}`, preview: 'Tin QA' });

test('Operational and customer alerts use the correct icon, severity and exact record', () => {
  const order = event('order.created', '42', { machineId: 'PC-03', amount: 35000, itemCount: 2 });
  const created = describeNotification(order);
  assert.equal(created.icon, 'orders');
  assert.equal(created.severity, 'action');
  assert.match(created.summary, /PC-03.*2 món.*35.000/);
  const transfer = event('order.transfer');
  assert.equal(describeNotification(transfer).action, 'Đối chiếu ngay');
  assert.deepEqual(notificationTarget(transfer), { section: 'orders', id: '42', payment: true });
  assert.deepEqual(notificationTarget(event('extension.created')), { section: 'extensions', id: '42' });
  assert.equal(describeNotification(event('extension.confirmed')).sound, 'done');
  const support = event('support.request', '5', { conversationId: '8', machineId: 'PC-03' });
  assert.deepEqual(notificationTarget(support), { section: 'messages', id: '8', messageId: '5' });
  assert.equal(describeNotification(support).title, 'Tin nhắn mới từ PC-03');
  assert.equal(describeNotification(event('support.reply')).title, 'Admin đã trả lời tin nhắn');
  assert.equal(describeNotification(event('system.sync')).severity, 'critical');
  const transferEvent = { ...event('session.transfer', '42', { machineId: 'PC-02', fromMachineId: 'PC-01' }), eventId: 'session.transfer:42:53' };
  const handoff = { toMachineId: 'PC-02', eventId: transferEvent.eventId };
  assert.equal(describeNotification(transferEvent, { handoff }).action, 'Mở máy đích');
  assert.equal(canOpenHandoff(handoff, notificationTarget(transferEvent)), true);
  for (const eventId of ['session.transfer:42:51', 'session.transfer:41:49']) {
    const older = { ...transferEvent, eventId };
    assert.equal(describeNotification(older, { handoff }).action, 'Xem tổng quan');
    assert.equal(canOpenHandoff(handoff, notificationTarget(older)), false);
  }
  assert.equal(describeNotification(transferEvent, { handoff: null }).action, 'Xem tổng quan');
  assert.equal(describeNotification(event('invalid.event')), null);
});

test('Duplicates and out-of-order reconciliation preserve read state and bound the toast backlog', () => {
  const first = event('order.created', '1'), second = event('order.created', '2', {}, 5100);
  const read = { ...first, readAt: 5200 };
  assert.deepEqual(mergeNotifications([read], [second, first]).map(item => [item.entityId, item.readAt]), [['2', null], ['1', 5200]]);
  const queue = [first, second];
  assert.equal(enqueueNotification(queue, first), queue);
  const burst = Array.from({ length: 25 }, (_, i) => event('extension.created', String(i + 1))).reduce(enqueueNotification, queue);
  assert.equal(burst.length, 10);
  assert.equal(burst.slice(0, maxVisibleNotifications).length, 2);
});

test('Shared audio state suppresses duplicates and bursts without muting a different account', () => {
  const claimNotificationSound = createNotificationSoundGate();
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  assert.equal(claimNotificationSound(storage, 'admin-A', 'one', 5000), true);
  assert.equal(claimNotificationSound(storage, 'admin-A', 'two', 5200), false);
  assert.equal(claimNotificationSound(storage, 'admin-A', 'two', 8000), false);
  assert.equal(claimNotificationSound(storage, 'admin-A', 'three', 8100), true);
  assert.equal(claimNotificationSound(storage, 'admin-B', 'one', 5100), true);
  assert.equal(playNotificationTone(null, 'order', .55), false);
  assert.equal(playNotificationTone({ state: 'suspended' }, 'order', .55), false);
  assert.equal(playNotificationTone({ state: 'running' }, 'order', 0), false);
});

test('Audio preferences remain scoped, and an unavailable storage API preserves local coalescing', () => {
  const storage = { getItem: key => key === 'admin' ? '{"enabled":true,"volume":0.8}' : null };
  assert.deepEqual(loadAudioPreferences(storage, 'admin'), { enabled: true, volume: .8 });
  assert.deepEqual(loadAudioPreferences(storage, 'customer'), { enabled: false, volume: .55 });
  const broken = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } };
  const claim = createNotificationSoundGate();
  assert.equal(claim(broken, 'admin', 'one', 5000), true);
  assert.equal(claim(broken, 'admin', 'one', 8000), false);
  assert.equal(claim(broken, 'admin', 'two', 8500), true);
});

test('A hidden tab defers to the visible tab and can close before claiming sound', async () => {
  const controller = new AbortController();
  const calls = [];
  const locks = { async request(key, { signal }, play) { assert.equal(key, 'admin'); assert.equal(signal.aborted, false); play(); } };
  const hidden = coordinateNotificationSound({ locks, key: 'admin', signal: controller.signal, visible: false, play: () => calls.push('hidden') });
  await coordinateNotificationSound({ locks, key: 'admin', signal: new AbortController().signal, visible: true, play: () => calls.push('visible') });
  controller.abort();
  await hidden;
  assert.deepEqual(calls, ['visible']);
  await coordinateNotificationSound({ locks, key: 'admin', signal: new AbortController().signal, visible: false, play: () => calls.push('background') });
  assert.deepEqual(calls, ['visible', 'background']);
});

test('Test tone schedules a nonzero envelope into the destination and can be played twice', () => {
  const destination = { channelCount: 2 }, oscillators = [], gains = [];
  const context = {
    state: 'running', currentTime: 2, destination,
    createOscillator() {
      const oscillator = { frequency: {}, connect(target) { this.target = target; }, disconnect() {}, start(at) { this.started = at; }, stop(at) { this.stopped = at; } };
      oscillators.push(oscillator);
      return oscillator;
    },
    createGain() {
      const points = [];
      const gain = { points, gain: { setValueAtTime: (...p) => points.push(p), linearRampToValueAtTime: (...p) => points.push(p), exponentialRampToValueAtTime: (...p) => points.push(p) }, connect(target) { this.target = target; }, disconnect() {} };
      gains.push(gain);
      return gain;
    },
  };
  assert.equal(playNotificationTone(context, 'order', .55), true);
  assert.equal(playNotificationTone(context, 'order', .55), true);
  assert.deepEqual(oscillators.map(item => item.frequency.value), [523, 784, 523, 784]);
  assert.ok(oscillators.every(item => item.started > context.currentTime && item.stopped > item.started));
  assert.ok(gains.every(gain => gain.target === destination && gain.points[1][0] >= .18 && gain.points[2][1] > gain.points[1][1]));
});

test('Browser autoplay rejection and timeout do not report successful audio', async () => {
  assert.equal(await unlockNotificationAudio({ state: 'suspended', resume: async () => { throw Error('NotAllowedError'); } }), false);
  assert.equal(await unlockNotificationAudio({ state: 'suspended', resume: () => new Promise(() => {}) }, 5), false);
  assert.equal(await unlockNotificationAudio({ state: 'running', resume: async () => {} }), true);
  const interrupted = { state: 'interrupted', async resume() { this.state = 'running'; } };
  assert.equal(await unlockNotificationAudio(interrupted), true);
  class Audio { state = 'suspended'; }
  const ref = { current: { state: 'closed' } };
  const reopened = availableAudioContext(ref, Audio);
  assert.ok(reopened instanceof Audio);
  assert.equal(availableAudioContext(ref, Audio), reopened);
});
