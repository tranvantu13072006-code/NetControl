import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowedLocalAgentRequest } from '../src/localAgentListener.js';
import { createNetControlServer } from '../src/server.js';
import { seedSingleHostRoom, withSingleHostProfiles } from '../src/singleHostRoom.js';
import { standardMachineIds } from '../../shared/roomPlan.js';
import { registerMachineSockets } from '../src/socket/machines.js';
import { registerSessionSockets } from '../src/socket/sessions.js';
import { integrated, presentationQa } from '../tools/local-demo-services.mjs';

test('the single-host TLS transport only serves Agent protocol and scoped PC-01 management', () => {
  for (const path of ['enroll', 'challenge', 'connect', 'report', 'leave']) {
    assert.equal(allowedLocalAgentRequest('POST', '/api/agent/v1/' + path), true);
  }
  assert.equal(allowedLocalAgentRequest('POST', '/api/auth/login'), true);
  assert.equal(allowedLocalAgentRequest('GET', '/api/admin/agent-devices/PC-01'), true);
  assert.equal(allowedLocalAgentRequest('POST', '/api/admin/agent-devices/PC-01/pairing'), true);
  for (const [method, path] of [['GET', '/admin'], ['POST', '/api/orders'], ['GET', '/socket.io/'],
    ['POST', '/api/admin/agent-devices/PC-02/pairing'], ['GET', '/api/agent/v1/challenge'],
    ['POST', '/api/agent/v1/unknown']]) assert.equal(allowedLocalAgentRequest(method, path), false);
});

test('a local Agent listener cannot be attached to a public bind or the QA cleartext exception', async () => {
  const config = { host: '127.0.0.1', agentMonitoring: true, localAgentTls: { port: 5271 } };
  for (const invalid of [{ host: '0.0.0.0' }, { agentLoopback: true }, { agentMonitoring: false }, { localAgentTls: { port: 3000 } }]) {
    await assert.rejects(createNetControlServer({ config: { ...config, ...invalid } }), /LOCAL_AGENT_BIND_INVALID/);
  }
});

test('the QA seed registers canonical seats and suggested packages without creating presence or sessions', async () => {
  const calls = [];
  await seedSingleHostRoom({ execute(sql, params) { calls.push({ sql, params }); } });
  assert.match(calls[0].sql, /^INSERT IGNORE INTO machines/);
  assert.deepEqual(calls[0].params.filter((_, index) => index % 2 === 0), standardMachineIds);
  assert.match(calls[1].sql, /^INSERT IGNORE INTO time_packages/);
  assert.deepEqual(calls[1].params.filter((_, index) => index % 2 === 1), [8000, 6500, 5000]);
});

test('single-host profiles use enabled DB prices and do not invent hardware, Agent state, or additional seats', async () => {
  const catalog = [{ machineId: 'PC-01' }, { machineId: 'PC-20' }, { machineId: 'PC-30' }, { machineId: 'QA-X' }];
  const current = { packageId: '7', name: 'QA Cụm A · 30 phút', priceVnd: 9000, durationMinutes: 30 };
  const pool = { async execute(sql, args) { assert.match(sql, /enabled = TRUE/); assert.equal(args.length, 3); return [[current]]; } };
  const rows = await withSingleHostProfiles(pool, catalog);
  assert.deepEqual(rows.map(row => row.machineId), catalog.map(row => row.machineId));
  assert.deepEqual(rows.slice(0, 3).map(row => row.workstation.zone), ['A', 'B', 'C']);
  assert.equal(rows[0].workstation.suggestedPackage, current);
  assert.equal(rows[1].workstation.suggestedPackage, null);
  assert.equal(rows[0].agent, undefined);
  assert.equal(rows[0].status, undefined);
  assert.equal(rows.at(-1), catalog.at(-1));
});

test('Client snapshot scopes declared workstation details to the authenticated seat', () => {
  let onConnection;
  const machineIo = { use() {}, on() {} };
  const catalog = ['PC-01','PC-02'].map((machineId, index) => ({
    machineId, workstation:{kind:'logical',zone:'A',configuration:'Declared '+index,agentKey:'never sent'},
  }));
  const machines = registerMachineSockets(machineIo,catalog,'boot');
  const sessions = { snapshot: id => ({ sessions:{[id]:null} }), onChange() {} };
  registerSessionSockets({ on(_event, callback) { onConnection=callback; } }, sessions, {}, machines);
  const observe = user => {
    let state;
    onConnection({ data:{ role:'client',machineId:'PC-02',user }, emit(_event,value) { state=value; }, on() {} });
    return state;
  };
  assert.deepEqual(observe({role:'customer'}).workstation,{kind:'logical',zone:'A',configuration:'Declared 1'});
  assert.equal(observe(null).workstation,undefined);
});

test('Presentation QA uses a separate loopback schema and ports', () => {
  assert.deepEqual(integrated, { schema: 'netcontrol_pilot_p0', dbPort: 3338, port: 5173, agentPort: 5271 });
  assert.equal(presentationQa.schema,'netcontrol_pilot_p1');
  assert.notEqual(presentationQa.schema,integrated.schema);
  const productionAndP0 = [3000,3306,5174,integrated.dbPort,integrated.port,integrated.agentPort];
  for(const key of ['dbPort','port','agentPort']) assert.ok(!productionAndP0.includes(presentationQa[key]));
});
