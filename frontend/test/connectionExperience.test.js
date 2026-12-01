import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createConnectionController, sessionPresentation, FRESHNESS_LIMIT } from '../src/components/connectionController.js';
import { remainingSeconds } from '../src/components/sessionTime.js';

function fixture() {
  const bus = new EventEmitter(), requests = [], timers = new Map(); let time = 100, id = 0;
  const socket = { connected: false, io: new EventEmitter(), on: (...a) => bus.on(...a), off: (...a) => bus.off(...a),
    connect() { this.connected = true; bus.emit('connect'); }, disconnect() { this.connected = false; bus.emit('disconnect','transport close'); },
    timeout() { return { emit: (event,...args) => requests.push({ event, ack: args.at(-1) }) }; } };
  const controller = createConnectionController({ socket, onState: () => {}, now: () => time,
    every: (fn,delay) => { timers.set(++id,{fn,delay}); return id; }, cancelEvery: n => timers.delete(n),
    later: (fn,delay) => { timers.set(++id,{fn,delay}); return id; }, cancelLater: n => timers.delete(n) });
  const state = { serverInstanceId: 'isolated-UX', verified: true, revision: 1, serverNow: 1000000,
    sessions: { 'PC-01': { sessionId: '1', status: 'active', startedAt: 900000, expiresAt: 2800000 } } };
  controller.start();
  return { controller, socket, bus, requests, timers, state, advance: n => { time += n; }, now: () => time,
    ack: () => requests.at(-1).ack(null, structuredClone(state)),
    shown: () => sessionPresentation(controller.getState(),time) };
}
test('Periodic 60s sync retains an explicitly previous countdown, including 3s slow ack, but blocks mutation',async()=>{
  const f=fixture();try{f.ack();const original=f.state.sessions['PC-01'].expiresAt;f.advance(60000);
    [...f.timers.values()].find(t=>t.delay===60000).fn();
    assert.equal(f.controller.getState().connection.status,'syncing');assert.equal(f.controller.getState().clock,null);
    let shown=f.shown();assert(shown.refreshing);assert(shown.displayReliable);assert.equal(remainingSeconds(shown.sessionSnapshot.sessions['PC-01'],shown.clock,f.now()),1740);
    const count=f.requests.length;await assert.rejects(f.controller.command('session:end',{}),/chưa được xác minh/);assert.equal(f.requests.length,count);
    f.advance(3000);shown=f.shown();assert.equal(remainingSeconds(shown.sessionSnapshot.sessions['PC-01'],shown.clock,f.now()),1737);assert.equal(shown.sessionSnapshot.sessions['PC-01'].expiresAt,original);
    f.state.serverNow+=63000;f.ack();assert.equal(f.controller.getState().connection.status,'ready');assert(!f.shown().refreshing);
  }finally{f.controller.dispose();}
});
test('Initial syncing has no previous countdown and stale/offline never reuse its last estimate',()=>{
  const f=fixture();try{assert(!f.shown().displayReliable);f.ack();f.controller.sync();f.requests.at(-1).ack(new Error('timeout'));assert(!f.shown().displayReliable);assert.equal(f.shown().clock,null);
    f.controller.sync();assert(!f.shown().refreshing);f.ack();f.socket.disconnect();assert(!f.shown().displayReliable);f.socket.connect();assert(!f.shown().refreshing);
  }finally{f.controller.dispose();}
});
test('Previously verified display expires at the freshness limit even if browser timers are delayed',()=>{
  const f=fixture();try{f.ack();f.controller.sync();f.advance(FRESHNESS_LIMIT);assert(!f.shown().refreshing);assert(!f.shown().displayReliable);}finally{f.controller.dispose();}
});
test('A server push accepted while ready is retained for the next sync instead of reviving pre-handoff history',()=>{
  const f=fixture();try{f.ack();const moved={...f.state,revision:2,sessions:{'PC-01':null}};f.bus.emit('sessions:state',moved);f.controller.sync();assert.equal(f.shown().sessionSnapshot.sessions['PC-01'],null);assert.equal(f.shown().sessionSnapshot.revision,2);}finally{f.controller.dispose();}
});
test('Unverified push clears the presentation fallback and cannot silently restore a previous clock',()=>{
  const f=fixture();try{f.ack();f.bus.emit('sessions:state',{...f.state,revision:2,verified:false});f.controller.sync();assert(!f.shown().refreshing);assert.equal(f.controller.getState().lastVerified,null);}finally{f.controller.dispose();}
});
