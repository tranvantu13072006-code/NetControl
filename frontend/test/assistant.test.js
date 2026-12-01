import test from 'node:test';
import assert from 'node:assert/strict';
import {assistantRemaining,assistantProviderNotice} from '../src/components/assistantPresentation.js';
test('assistant countdown uses server time and elapsed monotonic time, independent of client wall clock',()=>{
  assert.equal(assistantRemaining(180000,60000,1000,1000),120);
  assert.equal(assistantRemaining(180000,60000,1000,62000),59);
});
test('assistant countdown clamps expiry without reviving a session or returning NaN',()=>{
  assert.equal(assistantRemaining(60000,60000,1000,2000),0);
  assert.equal(assistantRemaining(null,60000,1000,2000),null);
  assert.equal(assistantRemaining(180000,60000,1000,500),120);
});

test('Groq quota, model permission and sensitive input have distinct actionable fallback notices',()=>{
  assert.match(assistantProviderNotice('PROVIDER_HTTP_429'),/quota/);
  assert.match(assistantProviderNotice('GROQ_MODEL_PERMISSION_BLOCKED_PROJECT'),/quyền model/);
  assert.match(assistantProviderNotice('CLOUD_SENSITIVE_INPUT_BLOCKED'),/không gửi Groq/);
  assert.equal(assistantProviderNotice(null),'');
});
