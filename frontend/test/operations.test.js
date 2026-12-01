import test from 'node:test';
import assert from 'node:assert/strict';
import { machinePresentation } from '../src/components/machinePresentation.js';

const clock={serverTimeMs:1000000,monotonicAt:100};
const session={status:'active',expiresAt:1000000+270000,userId:'u'};
test('Machine accent precedence retains independent presence/session categories, including Offline active',()=>{
  const props={reliable:true,sessionReliable:true,clock,now:100};
  const near=machinePresentation({status:'offline'},session,{...props,pendingRenewal:true});assert.equal(near.presence,'offline');assert.equal(near.usage,'active');assert.equal(near.tone,'warning');
  const renewal=machinePresentation({status:'online'},{...session,expiresAt:2000000},{...props,pendingRenewal:true});assert.equal(renewal.tone,'renewal');assert.equal(renewal.usage,'active');
  const stale=machinePresentation({status:'online'},session,{...props,reliable:false,sessionReliable:false});assert.equal(stale.tone,'unknown');assert.equal(stale.usage,'unknown');
});
test('Expired, ended and idle remain distinct; reaching zero never invents Server expired status',()=>{
  const props={reliable:true,sessionReliable:true,clock,now:100};
  for(const status of ['expired','ended'])assert.equal(machinePresentation({status:'online'},{...session,status},props).usage,status);
  assert.equal(machinePresentation({status:'online'},null,props).usage,'idle');
  assert.equal(machinePresentation({status:'online'},{...session,expiresAt:1},props).usage,'active');
});
test('An unverified connection or session does not erase the independently known state', () => {
  const presence = machinePresentation({ status: 'online' }, session, { reliable: true, sessionReliable: false });
  assert.equal(presence.presence, 'online');
  assert.equal(presence.usage, 'unknown');
  const usage = machinePresentation({ status: 'unknown' }, session, { reliable: true, sessionReliable: true });
  assert.equal(usage.presence, 'unknown');
  assert.equal(usage.usage, 'active');
  assert.equal(usage.tone, 'unknown');
});
