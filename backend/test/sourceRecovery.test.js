import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionError } from '../src/db/sessions.js';
import { logicalSourceGuard } from '../src/sourceRecovery.js';
import { sessionOwnerConnection } from '../../shared/roomStatus.js';
import { rankSupportCandidates } from '../src/supportPolicy.js';

test('Another authenticated browser never reconnects the owner of the active session', () => {
  const session = {status:'active', userId:'12'};
  assert.equal(sessionOwnerConnection({status:'online',customers:[{userId:'13'}]},session,true),'disconnected');
  assert.equal(sessionOwnerConnection({status:'online',customers:[{userId:'12'}]},session,true),'connected');
  assert.equal(sessionOwnerConnection({status:'online',customers:[{userId:'12'}]},session,false),'unknown');
});

test('Recommendations keep disconnected machines in the candidate list and promote a ready owner destination', () => {
  const pc = (machineId, ready) => ({machineId,workstation:{zone:'A',kind:'logical'},
    destination:{ready,...(!ready && {code:'DESTINATION_OFFLINE'})}});
  const results=rankSupportCandidates([pc('PC-01',false),pc('PC-07',false),pc('PC-09',true)],pc('PC-06',false));
  assert.deepEqual(results.map(row=>[row.machineId,row.readiness,row.reasonCode]),
    [['PC-09','TRANSFER_READY',undefined],['PC-07','AVAILABLE_CANDIDATE','DESTINATION_OFFLINE'],['PC-01','AVAILABLE_CANDIDATE','DESTINATION_OFFLINE']]);
});

test('Offline logical recovery requires a matching incident and staff confirmation and rejects an enrolled source', async () => {
  const machine = {
    assertDestination: async()=>{throw new SessionError('DESTINATION_OFFLINE','offline');},
    workstationFor:()=>({kind:'logical'}),
  };
  const check=logicalSourceGuard(machine,{});
  const calls=[];
  let device=false, hold=false;
  const db={execute:async (sql,args)=>{
    calls.push([sql,args]);
    if(sql.includes('FROM agent_devices')) return [device ? [{}] : []];
    if(sql.includes('FROM machine_support_incidents')) return [hold ? [{}] : []];
    return [{}];
  }};
  const session={sessionId:'13',machineId:'PC-06',userId:'2'};
  await assert.rejects(check(db,session,'1',true,'operation'),{code:'SOURCE_RECOVERY_HOLD_REQUIRED'});
  hold=true;
  await assert.rejects(check(db,session,'1',false,'operation'),{code:'SOURCE_RECOVERY_CONFIRM_REQUIRED'});
  device=true;
  await assert.rejects(check(db,session,'1',true,'operation'),{code:'SOURCE_PHYSICAL_OFFLINE'});
  device=false;
  await check(db,session,'1',true,'operation');
  assert.equal(calls.filter(([sql])=>sql.includes('INSERT INTO support_events')).length,1);
  assert.deepEqual(calls.at(-1)[1].slice(0,3),['1','2','operation']);
});
