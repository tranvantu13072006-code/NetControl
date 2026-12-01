import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoStep, describeDemoFailure } from '../tools/local-demo-diagnostics.mjs';

async function diagnose(stage, cause) {
  return demoStep(stage, () => { throw cause; }).catch(describeDemoFailure);
}

test('launcher keeps the component, allowed error code and port without echoing raw errors', async () => {
  const cause = Object.assign(new Error('password=test-secret'), { code: 'EADDRINUSE', port: 5270 });
  const message = await diagnose('Kiểm tra Backend HTTP', cause);
  assert.match(message, /Kiểm tra Backend HTTP \[EADDRINUSE\].*5270/);
  assert.doesNotMatch(message, /test-secret/);
});

test('launcher reports dependency and wrapped TLS failures without disclosing their paths', async () => {
  const missing = Object.assign(new Error('sensitive module path'), { code: 'ERR_MODULE_NOT_FOUND' });
  const refused = new TypeError('private details', { cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID' } });
  assert.match(await diagnose('Nạp Vite', missing), /ERR_MODULE_NOT_FOUND.*node_modules/);
  assert.match(await diagnose('Mở Windows Agent', refused), /ERR_TLS_CERT_ALTNAME_INVALID.*SAN/);
  const unexpected = await diagnose('Xác minh QA', new Error('token=test-secret'));
  assert.match(unexpected, /Xác minh QA \[DEMO_UNEXPECTED\]/);
  assert.doesNotMatch(unexpected, /test-secret/);
});

test('launcher preserves both the original startup failure and cleanup failure', async () => {
  const stopError = await demoStep('Dừng MariaDB QA', () => {
    throw new Error('DEMO_MARIADB_STOP_TIMEOUT');
  }).catch(error => error);
  const message = await diagnose('Mở MariaDB QA', new AggregateError([
    new Error('DEMO_MARIADB_BINARY_REQUIRED'), stopError,
  ]));
  assert.match(message, /Mở MariaDB QA \[DEMO_MARIADB_BINARY_REQUIRED\]/);
  assert.match(message, /Dừng MariaDB QA \[DEMO_MARIADB_STOP_TIMEOUT\]/);
});
