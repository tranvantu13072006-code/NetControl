import test from 'node:test';
import assert from 'node:assert/strict';
import {durationBreakdown} from '../src/sessionFacts.js';
test('original, confirmed extension and total duration reconcile without changing any business formula',()=>{
  assert.deepEqual(durationBreakdown({startedAt:0,expiresAt:3600000,confirmedExtensionMinutes:30}),{originalMinutes:30,confirmedExtensionMinutes:30,totalAllocatedMinutes:60});
  assert.deepEqual(durationBreakdown({startedAt:0,expiresAt:1800000,confirmedExtensionMinutes:0}),{originalMinutes:30,confirmedExtensionMinutes:0,totalAllocatedMinutes:30});
  assert.equal(durationBreakdown({startedAt:0,expiresAt:1800000,confirmedExtensionMinutes:90}).originalMinutes,null);
  assert.equal(durationBreakdown({startedAt:0,expiresAt:1800000,confirmedExtensionMinutes:30}).originalMinutes,null);
});
