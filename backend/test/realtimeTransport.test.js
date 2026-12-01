// Real loopback HTTP/Socket.IO transport, fake auth/cache only. No database or application startup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { io as client } from 'socket.io-client';
import { setTimeout as delay } from 'node:timers/promises';
import { registerSessionSockets } from '../src/socket/sessions.js';
import { registerMachineSockets } from '../src/socket/machines.js';
import { createConnectionController } from '../../frontend/src/components/connectionController.js';

async function eventually(check) { for(let n=0;n<250;n++){if(check())return;await delay(20);}assert.fail('Isolated transport condition timed out'); }
test('Real Socket.IO: ready, DB fault, recovery, scoped snapshots and Backend restart preserve deadline', {timeout:15000}, async()=>{
 let server,io,port,boot=0,dbUnavailable=false,revision=7;
 const session=Object.freeze({sessionId:'test-1',userId:'1',status:'active',startedAt:Date.now()-100000,expiresAt:Date.now()+1800000});
 async function start(){
  server=createServer();io=new Server(server);const instance='isolated-boot-'+(++boot);
  io.use((s,next)=>{if(s.handshake.auth.token){s.data.token=s.handshake.auth.token;s.data.user={userId:'1',role:s.handshake.auth.role==='admin'?'admin':'customer'};}next();});
  const machines=registerMachineSockets(io,[{machineId:'PC-01',displayName:'Test PC'}],instance);
  const sessions={snapshot:()=>({revision,serverNow:Date.now(),sessions:{'PC-01':{...session}}}),isHealthy:()=>true,onChange:()=>{}};
  registerSessionSockets(io,sessions,{authenticate:async()=>{if(dbUnavailable)throw new Error('DB fault injection');return {userId:'1',role:'admin'};}},machines,{serverInstanceId:instance,checkDatabase:async()=>{if(dbUnavailable)throw new Error('DB fault injection');}});
  await new Promise(resolve=>server.listen(port||0,'127.0.0.1',resolve));port=server.address().port;
 }
 let controller,guest;
 try{
  await start();const socket=client('http://127.0.0.1:'+port,{autoConnect:false,forceNew:true,auth:{role:'admin',token:'test-token'},reconnectionDelay:30,reconnectionDelayMax:50});
  controller=createConnectionController({socket,onState:()=>{}});controller.start();await eventually(()=>controller.getState().connection.status==='ready');
  assert.equal(controller.getState().sessionSnapshot.sessions['PC-01'].expiresAt,session.expiresAt);assert.equal(controller.getState().snapshot.serverInstanceId,'isolated-boot-1');
  dbUnavailable=true;controller.sync();await eventually(()=>controller.getState().connection.status==='stale');assert.equal(controller.getState().connection.transportConnected,true);await assert.rejects(controller.command('session:end',{sessionId:'test-1'}),/chưa được xác minh/);
  dbUnavailable=false;controller.sync();await eventually(()=>controller.getState().connection.status==='ready');
  guest=client('http://127.0.0.1:'+port,{auth:{role:'client',machineId:'PC-01'},forceNew:true});await eventually(()=>guest.connected);
  const guestState=await guest.timeout(2000).emitWithAck('sessions:sync');assert.equal(guestState.sessions['PC-01'],null);
  const denial=await guest.timeout(2000).emitWithAck('session:start',{});assert.equal(denial.code,'FORBIDDEN');guest.disconnect();
  await new Promise(resolve=>io.close(resolve));await eventually(()=>controller.getState().connection.status!=='ready');revision=1;await start();
  await eventually(()=>controller.getState().connection.status==='ready');const state=controller.getState().sessionSnapshot;
  assert.equal(state.serverInstanceId,'isolated-boot-2');assert.equal(state.revision,1);assert.equal(state.sessions['PC-01'].expiresAt,session.expiresAt);assert.equal(state.sessions['PC-01'].startedAt,session.startedAt);
  assert.equal([...io.sockets.sockets.values()].filter(s=>s.data.role==='admin').length,1);
  assert([...io.sockets.sockets.values()].every(s=>s.listenerCount('sessions:sync')===1));
 }finally{controller?.dispose();guest?.disconnect();if(io)await new Promise(resolve=>io.close(resolve));}
});
