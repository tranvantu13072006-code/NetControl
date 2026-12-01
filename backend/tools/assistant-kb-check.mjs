import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {knowledgeFor} from '../src/assistant/knowledge.js';
import {assistantPrincipal} from '../src/assistant/principal.js';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const read=path=>JSON.parse(readFileSync(join(repo,path),'utf8'));
const baseline=read('backend/src/assistant/kb/baseline.v1.json'),pending=read('backend/src/assistant/kb/pending-policies.v1.json');
assert.equal(baseline.entries.length,46);assert.equal(knowledgeFor(assistantPrincipal({role:'customer',userId:'1'})).length,42);
assert.equal(knowledgeFor(assistantPrincipal({role:'admin',userId:'2'})).length,46);
assert.equal(pending.entries.length,11);assert(pending.entries.every(p=>!p.enabled&&!p.retrievable&&p.decision===null));
assert.equal(baseline.sourceRepository.revision,'44b2f20116f37f0ddfe18e9db1cabe36549faed7');
assert(baseline.entries.every(e=>e.review.humanApproved===false));
console.log('MAIN_KB_VALID: 46 entries / 42 public / 11 disabled pending policies.');

