import test from 'node:test';
import assert from 'node:assert/strict';
import { handoffCandidates } from '../src/components/handoffCandidates.js';

test('handoff guidance requires verified availability and the same Customer, then prefers the source cluster', () => {
  const machine = (machineId, userId = '20', status = 'online') => ({ machineId, status, customers: [{ userId }] });
  const args = { machineId: 'PC-10', session: { status: 'active', userId: '20' }, verified: true,
    machines: [machine('PC-03'), machine('PC-10'), machine('PC-02'), machine('PC-11'), machine('PC-12', '21'),
      machine('PC-04', '20', 'offline'), machine('PC-05'), machine('PC-06')],
    sessions: { 'PC-03': null, 'PC-02': null, 'PC-11': null, 'PC-12': null, 'PC-04': null, 'PC-05': { status: 'active' } } };
  assert.deepEqual(handoffCandidates(args).map(({ machineId, zone }) => [machineId, zone]),
    [['PC-02','A'], ['PC-03','A'], ['PC-11','B']]);
  assert.deepEqual(handoffCandidates({ ...args, verified: false }), []);
  assert.deepEqual(handoffCandidates({ ...args, session: { status: 'ended', userId: '20' } }), []);
});

test('An online idle machine is excluded from manual handoff while it is under inspection', () => {
  const options = {
    machineId:'PC-01', session:{status:'active',userId:'20'}, sessions:{'PC-02':null}, verified:true,
    machines:[{machineId:'PC-02',status:'online',customers:[{userId:'20'}],operation:{id:'1',state:'OPEN'}}],
  };
  assert.deepEqual(handoffCandidates(options),[]);
});
