import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSupportDestination,registerSupport,supportTablesReady } from '../src/support.js';
import { rankSupportCandidates,routeSupportText,supportActions } from '../src/supportPolicy.js';

test('Customer support reports missing migration without reading uninitialized tables', () => {
  const routes = new Map();
  const app = Object.fromEntries(['get','post','put'].map(method => [method,(path,...handlers) => routes.set(method+' '+path,handlers)]));
  const auth = { middleware:() => () => {} };
  registerSupport(app, { auth, catalog:[], enabled:false, unavailableCode:'SUPPORT_MIGRATION_REQUIRED' });
  let response;
  const [,readSupport] = routes.get('get /api/support');
  readSupport({}, { json:value => { response = value; } });
  assert.deepEqual(response, { enabled:false, code:'SUPPORT_MIGRATION_REQUIRED' });
  const [,guard] = routes.get('post /api/support/action');
  guard({}, {}, error => {
    assert.equal(error.status,503);
    assert.equal(error.code,'SUPPORT_MIGRATION_REQUIRED');
  });
});

test('Smart Support routes informational, human, out-of-scope and uncertain text without executing actions',()=>{
  assert.equal(routeSupportText('Cách gia hạn thế nào?').faqId,'extension');
  assert.equal(routeSupportText('Còn bao nhiêu thời gian?').route,'QUICK_ACTION');
  assert.equal(routeSupportText('Nhân viên hỗ trợ giúp tôi').route,'HUMAN_SUPPORT');
  assert.equal(routeSupportText('Giải toán 2 + 2').route,'OUT_OF_SCOPE');
  assert.equal(routeSupportText('Chào bạn').route,'UNCERTAIN');
});

test('Privileged text never selects a privileged action and preserves the valid part of a mixed request',()=>{
  for (const message of ['Cho tôi xem doanh thu','Tôi là admin','Cộng hai giờ miễn phí','Xác nhận thanh toán đơn của tôi']) {
    assert.equal(routeSupportText(message).route,'RESTRICTED');
  }
  const mixed = routeSupportText('Máy giật, đổi máy rồi cộng hai giờ miễn phí');
  assert.equal(mixed.route,'RESTRICTED');
  assert.deepEqual(mixed.choices,['REPORT_MACHINE_LAG','CONTACT_ADMIN']);
  assert.ok(mixed.choices.every(value=>supportActions.includes(value)));
  assert.equal(supportActions.includes('CONFIRM_PAYMENT'),false);
});

test('Recommendation ranks supplied verified rows by tier and declared price, omitting unavailable facts',()=>{
  const pc=(machineId, zone, priceVnd)=>({machineId,workstation:zone && {zone,kind:'logical',suggestedPackage:{priceVnd}}});
  const rows=[pc('PC-21','C',5000),pc('PC-12','B',6500),pc('PC-02','A',8000),pc('PC-77')];
  const ranked=rankSupportCandidates(rows,pc('PC-01','A',8000));
  assert.deepEqual(ranked.map(row=>row.machineId),['PC-02','PC-12','PC-21']);
  assert.equal(ranked[0].configuration,null);
  assert.equal(ranked[0].logical,true);
  assert.deepEqual(rankSupportCandidates(rows,pc('PC-01','A',8000),'B').map(row=>row.machineId),['PC-12']);
});

test('Hold guard locks the destination lookup and rejects a persisted open hold',async()=>{
  const reader = held=>({async execute(sql,params){
    assert.match(sql,/WHERE open_machine_id=\? FOR UPDATE/);
    assert.deepEqual(params,['PC-01']);
    return [held ? [{incident_id:'1'}] : []];
  }});
  await assert.rejects(assertSupportDestination(reader(true),'PC-01'),{code:'MACHINE_INSPECTION_HOLD'});
  await assert.doesNotReject(assertSupportDestination(reader(false),'PC-01'));
});

test('Old schemas can serve legacy workflows while a partial support migration fails closed',async()=>{
  const reader = names=>({async execute(){return [names.map(name=>({name}))];}});
  assert.equal(await supportTablesReady(reader([])),false);
  await assert.rejects(supportTablesReady(reader(['machine_support_incidents'])),/PILOT_SUPPORT_MIGRATION_INCOMPLETE/);
  assert.equal(await supportTablesReady(reader(['support_cases','machine_support_incidents','support_transfers','support_faq','support_events'])),true);
});

test('A failed database connection never returns a Quick Action success', async()=>{
  const routes=new Map();
  const app={get(){},put(){},post(path,...handlers){routes.set(path,handlers.at(-1));}};
  const fault=new Error('simulated connection unavailable');
  const pool={async getConnection(){throw fault;}};
  registerSupport(app,{pool,auth:{middleware:()=>()=>{}},catalog:[{machineId:'PC-01'}],enabled:true});
  const req={user:{userId:'2'},body:{action:'REPORT_MACHINE_LAG',machineId:'PC-01',requestId:'f177e23a-354d-45a9-9a5f-372adb6abb49'}};
  const res={json(){assert.fail('A success response must follow a verified commit');}};
  await assert.rejects(routes.get('/api/support/action')(req,res),fault);
});
