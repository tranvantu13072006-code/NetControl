import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createConnectionController, connectionLabel, FRESHNESS_LIMIT, SYNC_INTERVAL } from '../src/components/connectionController.js';

function fixture() {
  const events=new EventEmitter(), manager=new EventEmitter(), requests=[], states=[], timers=new Map();let time=100,id=0;
  const socket={connected:false,io:manager,on:(...args)=>events.on(...args),off:(...args)=>events.off(...args),connect(){this.connected=true;events.emit('connect');},disconnect(){this.connected=false;events.emit('disconnect','transport close');},timeout(){return {emit:(event,...args)=>requests.push({event,payload:args.length>1?args[0]:null,ack:args.at(-1)})};}};
  const controller=createConnectionController({socket,onState:s=>states.push(s),now:()=>time,every:(fn,delay)=>{timers.set(++id,{fn,delay,interval:true});return id;},cancelEvery:n=>timers.delete(n),later:(fn,delay)=>{timers.set(++id,{fn,delay});return id;},cancelLater:n=>timers.delete(n)});
  controller.start();
  const state=(revision=1,boot='boot-A')=>({revision,serverInstanceId:boot,serverNow:1000000,verified:true,sessions:{'PC-01':{sessionId:'1',startedAt:900000,expiresAt:2800000,status:'active'}}});
  return {controller,socket,events,manager,requests,states,timers,state,advance:n=>{time+=n;},view:()=>controller.getState(),sync:()=>requests.filter(r=>r.event==='sessions:sync').at(-1),ready(){this.sync().ack(null,state());}};
}
test('Normal connection passes connected/syncing before ready; snapshot and clock apply atomically',()=>{
  const f=fixture();assert.deepEqual(f.states.map(s=>s.connection.status),['connected','syncing']);assert.equal(f.view().clock,null);
  const s=f.state();f.advance(40);f.sync().ack(null,s);
  assert.equal(f.view().connection.status,'ready');assert.equal(f.view().clock.serverTimeMs,1000020);assert.equal(f.view().sessionSnapshot,s);assert.equal(s.sessions['PC-01'].expiresAt,2800000);f.controller.dispose();
});
test('Timeout marks transport-connected data stale and blocks session/order/renewal commands',async()=>{
  const f=fixture();f.sync().ack(new Error('timeout'));
  assert.equal(f.view().connection.status,'stale');assert.equal(f.view().connection.transportConnected,true);assert.equal(f.view().clock,null);
  const n=f.requests.length;for(const event of ['session:start','order:create','extension:confirm'])await assert.rejects(f.controller.command(event,{}),/chưa được xác minh/);assert.equal(f.requests.length,n);f.controller.dispose();
});
test('Database-unavailable acknowledgement becomes stale; manual sync can recover',()=>{
  const f=fixture();f.sync().ack(null,{code:'DATABASE_UNAVAILABLE'});assert.equal(f.view().connection.status,'stale');
  f.controller.sync();f.ready();assert.equal(f.view().connection.status,'ready');f.controller.dispose();
});
test('Unknown machine is an enrollment error and cannot show stale session data',()=>{
  const f=fixture(); f.ready();
  f.socket.connected=false;
  f.events.emit('connect_error',{data:{code:'UNKNOWN_MACHINE'}});
  const state=f.view();
  assert.equal(state.connection.status,'unregistered');
  assert.equal(connectionLabel(state.connection),'Máy chưa đăng ký');
  assert.equal(state.sessionSnapshot,null); assert.equal(state.clock,null); assert.equal(state.lastVerified,null);
  f.controller.dispose();
});
test('Reconnect drops old epoch acknowledgements and requires a fresh verification',()=>{
  const f=fixture(),old=f.sync();f.socket.disconnect();assert.equal(f.view().connection.status,'offline');
  f.manager.emit('reconnect_attempt');assert.match(connectionLabel(f.view().connection),/kết nối lại/);f.socket.connect();
  old.ack(null,f.state(999));assert.equal(f.view().connection.status,'syncing');assert.equal(f.view().clock,null);
  f.sync().ack(null,f.state(2));assert.equal(f.view().sessionSnapshot.revision,2);f.controller.dispose();
});
test('Backend restart adopts new boot with revision reset only on fresh connection',()=>{
  const f=fixture();f.sync().ack(null,f.state(100));f.socket.disconnect();f.socket.connect();f.sync().ack(null,f.state(1,'boot-B'));
  assert.equal(f.view().connection.status,'ready');assert.equal(f.view().sessionSnapshot.serverInstanceId,'boot-B');assert.equal(f.view().sessionSnapshot.revision,1);
  f.events.emit('sessions:state',f.state(1000,'boot-A'));assert.equal(f.view().sessionSnapshot.revision,1);f.controller.dispose();
});
test('Older push cannot overwrite a newer session snapshot or its clock',()=>{
  const f=fixture();f.ready();f.events.emit('sessions:state',f.state(4));const before=f.view();
  f.events.emit('sessions:state',f.state(2));assert.equal(f.view(),before);assert.equal(f.view().sessionSnapshot.revision,4);f.controller.dispose();
});
test('Delayed sync ack after newer push is rejected atomically and triggers only one bounded resync',()=>{
  const f=fixture();f.ready();f.controller.sync();const ack=f.sync();f.events.emit('sessions:state',f.state(5));ack.ack(null,f.state(2));
  assert.equal(f.view().sessionSnapshot.revision,5);assert.equal(f.view().clock,null);assert.equal(f.requests.length,3);
  f.sync().ack(null,f.state(5));assert.equal(f.view().connection.status,'ready');f.controller.dispose();
});
test('Repeated stale revision response does not loop or lower latest revision',()=>{
  const f=fixture();f.events.emit('sessions:state',f.state(9));f.sync().ack(null,f.state(1));f.sync().ack(null,f.state(2));
  assert.equal(f.requests.length,2);assert.equal(f.view().connection.status,'stale');assert.equal(f.view().sessionSnapshot.revision,9);f.controller.dispose();
});
test('Unverified push invalidates clock; later pushes alone cannot claim ready',()=>{
  const f=fixture();f.ready();f.events.emit('sessions:state',{...f.state(2),verified:false});assert.equal(f.view().connection.status,'stale');assert.equal(f.view().clock,null);
  f.events.emit('sessions:state',f.state(3));assert.equal(f.view().connection.status,'stale');assert.equal(f.view().clock,null);f.controller.dispose();
});
test('Malformed sync response and foreign boot never become ready',()=>{
  const f=fixture();f.sync().ack(null,{...f.state(),serverNow:NaN});assert.equal(f.view().connection.status,'stale');
  f.controller.sync();f.ready();f.controller.sync();f.sync().ack(null,f.state(9,'foreign'));assert.equal(f.view().connection.status,'stale');assert.equal(f.view().sessionSnapshot.serverInstanceId,'boot-A');f.controller.dispose();
});
test('Periodic/visibility/manual sync coalesce, keep original 60s interval and expire freshness',()=>{
  const f=fixture();f.controller.sync();f.controller.sync();assert.equal(f.requests.length,1);f.ready();
  assert([...f.timers.values()].some(t=>t.interval&&t.delay===SYNC_INTERVAL));
  const expiry=[...f.timers.values()].find(t=>!t.interval&&t.delay===FRESHNESS_LIMIT);expiry.fn();assert.equal(f.view().connection.status,'stale');f.controller.dispose();
});
test('Timeout of a session command resyncs without applying/retrying a deadline mutation',async()=>{
  const f=fixture();f.ready();const before=structuredClone(f.view().sessionSnapshot.sessions);const result=f.controller.command('session:end',{sessionId:'1'});f.requests.at(-1).ack(new Error('timeout'));
  await assert.rejects(result,/Kiểm tra trạng thái/);assert.equal(f.requests.filter(r=>r.event==='session:end').length,1);assert.deepEqual(f.view().sessionSnapshot.sessions,before);assert.equal(f.view().connection.status,'syncing');f.controller.dispose();
});
test('Old command ack across reconnect cannot claim successful result',async()=>{
  const f=fixture();f.ready();const result=f.controller.command('session:end',{}),request=f.requests.at(-1);f.socket.disconnect();f.socket.connect();request.ack(null,{ok:true,session:{}});await assert.rejects(result,/Kết nối đã thay đổi/);f.controller.dispose();
});
test('Dispose removes listeners/timers; delayed callbacks do not update a new account/page',()=>{
  const f=fixture(),request=f.sync();f.controller.dispose();const count=f.states.length;request.ack(null,f.state());assert.equal(f.states.length,count);assert.equal(f.timers.size,0);assert.equal(f.events.listenerCount('sessions:state'),0);assert.equal(f.manager.listenerCount('reconnect_attempt'),0);
});
test('Presence revisions are scoped and old presence cannot replace current snapshot',()=>{
  const f=fixture();f.ready();const state={serverInstanceId:'boot-A',revision:5,machines:[]};f.events.emit('machines:state',state);f.events.emit('machines:state',{...state,revision:2});assert.equal(f.view().snapshot,state);f.controller.dispose();
});
test('Presence buffered from a different boot is cleared when fresh sync verifies current boot',()=>{
 const f=fixture();f.events.emit('machines:state',{serverInstanceId:'old-boot',revision:99,machines:[]});f.ready();assert.equal(f.view().snapshot,null);assert.equal(f.view().connection.status,'ready');f.controller.dispose();
});
test('Connection UI labels distinguish ready, syncing, stale, offline and reconnecting',()=>{
  const labels=['connected','ready','syncing','stale','offline'].map(status=>connectionLabel({status}));assert.equal(new Set(labels).size,5);assert.match(connectionLabel({status:'connecting',reconnecting:true}),/kết nối lại/);
});
