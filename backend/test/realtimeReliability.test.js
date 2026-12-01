// Isolated socket-handler/session-manager tests: no config import, TCP listener or real database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerSessionSockets } from '../src/socket/sessions.js';
import { createSessionManager } from '../src/db/sessions.js';
import { AccessError } from '../src/auth.js';
function fixture({guest=false}={}) {
 const io=new EventEmitter(),socket=new EventEmitter();socket.data={role:guest?'client':'admin',machineId:'PC-01',...(guest?{}:{token:'test-only',user:{userId:'1'}})};socket.disconnect=()=>{socket.disconnected=true;};io.sockets={sockets:new Map([['1',socket]])};io.to=()=>({emit:()=>{}});
 let healthy=true,dbError=false,checks=0,publish;
 const value={sessionId:'1',userId:'1',startedAt:100,expiresAt:9999999,status:'active'};
 const sessions={snapshot:()=>({revision:1,serverNow:500,sessions:{'PC-01':{...value}}}),isHealthy:()=>healthy,onChange:fn=>{publish=fn;}};
 const auth={authenticate:async()=>{checks++;if(dbError)throw new Error('injected DB outage');return {role:'admin'};}};
 registerSessionSockets(io,sessions,auth,{}, {serverInstanceId:'test-boot',checkDatabase:async()=>{checks++;if(dbError)throw new Error('injected DB outage');}});io.emit('connection',socket);
 const sync=()=>new Promise(resolve=>socket.emit('sessions:sync',resolve));
 return {io,socket,sessions,auth,sync,value,setHealthy:v=>{healthy=v;},setDBError:v=>{dbError=v;},checks:()=>checks,publish:()=>publish()};
}
test('Sync verifies DB-backed authentication and returns boot/revision/timestamp without changing deadlines',async()=>{
 const f=fixture(),before={...f.value},reply=await f.sync();assert.equal(reply.serverInstanceId,'test-boot');assert.equal(reply.verified,true);assert.equal(reply.revision,1);assert.equal(reply.serverNow,500);assert.equal(f.checks(),1);assert.deepEqual(f.value,before);
});
test('Authenticated DB fault returns explicit unavailable; socket connection alone is insufficient',async()=>{
 const f=fixture();f.setDBError(true);assert.equal((await f.sync()).code,'DATABASE_UNAVAILABLE');assert.equal(f.socket.disconnected,undefined);
});
test('Guest sync also checks database availability and retains private session scope',async()=>{
 const f=fixture({guest:true});const reply=await f.sync();assert.equal(reply.sessions['PC-01'],null);assert.equal(f.checks(),1);f.setDBError(true);assert.equal((await f.sync()).code,'DATABASE_UNAVAILABLE');
});
test('Unhealthy cache cannot be acknowledged as verified even when SELECT/auth works',async()=>{
 const f=fixture();f.setHealthy(false);assert.equal((await f.sync()).code,'DATABASE_UNAVAILABLE');f.setHealthy(true);assert.equal((await f.sync()).verified,true);
});
test('Revoked authentication keeps the existing server-disconnect behavior',async()=>{
 const f=fixture();f.auth.authenticate=async()=>{throw new AccessError(401,'UNAUTHENTICATED','expired');};f.socket.emit('sessions:sync',()=>assert.fail('Must not acknowledge verified data'));await new Promise(resolve=>setImmediate(resolve));assert.equal(f.socket.disconnected,true);
});
test('Push envelopes include boot and cache health for both Admin and Client',()=>{
 const f=fixture({guest:true});let push;f.socket.on('sessions:state',state=>{push=state;});f.setHealthy(false);f.publish();assert.equal(push.verified,false);assert.equal(push.serverInstanceId,'test-boot');assert.equal(push.sessions['PC-01'],null);
});
test('Separate backend instances have distinct default boot IDs',async()=>{
 const ids=[];for(let n=0;n<2;n++){const io=new EventEmitter(),socket=new EventEmitter();io.sockets={sockets:new Map()};socket.data={role:'admin'};socket.on('sessions:state',s=>ids.push(s.serverInstanceId));registerSessionSockets(io,{snapshot:()=>({sessions:{}}),onChange:()=>{}},{},{});io.emit('connection',socket);}assert.notEqual(ids[0],ids[1]);
});
test('Session-manager recovery health is false after injected transaction failure and true after successful refresh',async t=>{
 t.mock.method(console,'error',()=>{});
 const writes=[];const connection={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}};
 const pool={execute:async(sql)=>{writes.push(sql);return [{affectedRows:0}];},query:async()=>[[]],getConnection:async()=>connection};
 const manager=await createSessionManager(pool,[{machineId:'PC-01'}]);try{assert.equal(manager.isHealthy(),true);let unverified=false;manager.onChange(()=>{if(!manager.isHealthy())unverified=true;});await assert.rejects(manager.applyExtension(async()=>{throw new Error('injected commit/read failure');}));assert.equal(manager.isHealthy(),false);assert(unverified);await manager.applyExtension(async()=>({applied:false}));assert.equal(manager.isHealthy(),true);assert.equal(writes.length,1);/* Only existing startup expireDue executed against fake pool. */}finally{await manager.close();}
});
test('Expected domain rejection does not mark the session cache unavailable',async t=>{
 t.mock.method(console,'error',()=>{});
 const connection={beginTransaction:async()=>{},rollback:async()=>{},release:()=>{}};
 const manager=await createSessionManager({execute:async()=>[{affectedRows:0}],query:async()=>[[]],getConnection:async()=>connection},[]);
 try{await assert.rejects(manager.applyExtension(async()=>{throw new AccessError(409,'EXTENSION_INELIGIBLE','expected rejection');}));assert.equal(manager.isHealthy(),true);}finally{await manager.close();}
});
