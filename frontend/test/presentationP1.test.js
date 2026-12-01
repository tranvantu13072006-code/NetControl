import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsSummary, recentOperations } from '../src/components/operationsPresentation.js';
import { agentRamPercent, collectAgentSamples } from '../src/mission-control/agentPresentation.js';
import { describeNotification, isFreshNotification, notificationSignal } from '../src/components/notificationModel.js';

test('An offline Agent leaves a live session and a connected Client independent', () => {
  const input = {
    machines: [
      { machineId:'PC-01', status:'online', connections:1, customers:[{userId:'1'}] },
      { machineId:'PC-02', status:'offline', connections:0, customers:[] },
    ],
    sessions:{'PC-01':{status:'active',expiresAt:100000}},
    clock:{serverTimeMs:0,monotonicAt:0}, now:0, reliable:true, sessionReliable:true,
    monitoring:{available:true,devices:new Map([['PC-01',{presence:'offline'}],['PC-02',{presence:'online',simulated:true}]])},
    counts:{pending:1,transfers:1,preparing:7,orders:8,renewals:1},
  };
  const verified = operationsSummary(input);
  assert.equal(verified.total,2);
  assert.equal(verified.active,1);
  assert.equal(verified.idle,1);
  assert.equal(verified.agents,0);
  assert.equal(verified.attention,4);
  assert.equal(verified.rows[0].status,'soon');
  assert.equal(verified.rows[0].client,'online');
  assert.equal(verified.rows[0].agentIncident,true);
  const unknown = operationsSummary({...input,reliable:false,sessionReliable:false,counts:null});
  assert.equal(unknown.attention,null);
  assert.equal(unknown.rows[0].status,'unknown');
});

test('Preparation and previous sessions stay neutral while a guest-only Client in a live session needs attention', () => {
  const input = {
    machines: [
      { machineId:'PC-01', status:'offline' },
      { machineId:'PC-02', status:'online', customers:[] },
    ],
    sessions:{ 'PC-01':{status:'expired'}, 'PC-02':{status:'ended'} },
    reliable:true, sessionReliable:true, now:0, clock:{serverTimeMs:0,monotonicAt:0},
    monitoring:{available:true,devices:new Map([['PC-01',{presence:'revoked'}]])},
    counts:{pending:0,transfers:0,preparing:4,orders:4,renewals:0},
  };
  const resting = operationsSummary(input);
  assert.equal(resting.attention,0);
  assert.deepEqual(resting.rows.map(row => [row.status, row.previousSession]), [
    ['idle','Phiên trước đã hết hạn'], ['idle','Phiên trước đã kết thúc'],
  ]);
  const active = operationsSummary({ ...input, sessions:{ ...input.sessions, 'PC-02':{status:'active', expiresAt:1_800_000} } });
  assert.equal(active.attention,1);
  assert.equal(active.rows[1].client,'browser');
  assert.equal(active.rows[1].status,'active');
  assert.equal(active.rows[1].clientIncident,true);
});

test('Dashboard groups nearby repeated recoveries for one machine without hiding contact loss or changing history', () => {
  const event = (id, type, at, machine = 'PC-01') => ({ id, type, at, target:{id:machine} });
  const rows = [
    event('old','agent.recovered',1_000),
    event('loss','agent.contact_lost',7_199_700),
    event('current','agent.recovered',7_199_900),
    event('invalid','agent.recovered',NaN),
    event('repeat','agent.recovered',7_199_800),
    event('second','agent.recovered',7_199_500,'PC-02'),
    event('before-loss','agent.recovered',7_199_600),
    event('future','agent.recovered',7_206_000),
  ];
  assert.deepEqual(recentOperations(rows,7_200_000).map(row=>[row.id,row.repetitions]),
    [['current',2],['loss',1],['before-loss',1],['second',1],['old',1]]);
  assert.equal(rows.length,8);
  assert.ok(rows.every(row=>!Object.hasOwn(row,'repetitions')));
});

test('Live CPU history deduplicates receipt timestamps, bounds the window and starts over on a new Agent lease', () => {
  const sample=(at,generation='one')=>({freshness:'fresh', telemetryAt:at, telemetry:{cpuPct:25}, generation});
  const one=collectAgentSamples([],sample(1),'online');
  assert.equal(collectAgentSamples(one,sample(1),'online'),one);
  assert.equal(collectAgentSamples(one,sample(10),'offline'),one);
  const next=collectAgentSamples(one,sample(61000),'online');
  assert.equal(next.length,1);
  assert.deepEqual(collectAgentSamples(next,sample(66000,'two'),'online'),[{at:66000,cpu:25,generation:'two'}]);
  assert.equal(agentRamPercent({ramBytes:100},{freeBytes:31}),69);
  assert.equal(agentRamPercent({ramBytes:100},{freeBytes:101}),null);
});

test('Audio eligibility excludes historical or implausibly future events and labels incidents separately', () => {
  const now=200000;
  assert.equal(isFreshNotification({createdAt:now-120001},now),false);
  assert.equal(isFreshNotification({createdAt:now+6000},now),false);
  assert.equal(isFreshNotification({createdAt:now},now),true);
  const event={type:'agent.contact_lost',entityId:'1',data:{machineId:'PC-01'}};
  assert.equal(notificationSignal(event,describeNotification(event)),'Sự cố');
});

test('Historical payment reports preserve context without asking for reconciliation again', () => {
  for (const type of ['order.transfer', 'extension.transfer']) {
    const event = { type, entityId:'5', data:{ machineId:'PC-01', demo:true } };
    assert.equal(describeNotification(event).severity,'action');
    const history = describeNotification(event,{ historical:true });
    assert.match(history.title,/^Đã báo chuyển khoản/);
    assert.match(history.summary,/PC-01.*DEMO/);
    assert.doesNotMatch(history.summary,/Chờ xác nhận/);
    assert.equal(notificationSignal(event,history),'Hoạt động');
  }
});
