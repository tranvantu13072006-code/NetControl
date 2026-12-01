import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionUrgency,sessionProgress,nextThresholdDelay} from '../src/components/sessionPresentation.js';
import {remainingSeconds} from '../src/components/sessionTime.js';
const clock={serverTimeMs:1000000,monotonicAt:100}, now=100;
const at=seconds=>({sessionId:'1',status:'active',expiresAt:clock.serverTimeMs+seconds*1000});
test('Thresholds distinguish more than 10, 10 and 5 minutes without changing deadlines',()=>{
 for(const [seconds,level] of [[601,null],[600,'soon'],[301,'soon'],[300,'critical'],[1,'critical'],[0,null]])assert.equal(sessionUrgency(at(seconds),clock,now,true),level);
});
test('Offline, missing clock and ended sessions never assert an urgent verified time',()=>{
 assert.equal(sessionUrgency(at(200),clock,now,false),null);
 assert.equal(sessionUrgency(at(200),null,now,true),null);
 assert.equal(sessionUrgency({...at(200),status:'expired'},clock,now,true),null);
});
test('Handoff keeps deadline and urgency; extension clears warning using the new deadline',()=>{
 const source={...at(250),machineId:'PC-01'},target={...source,machineId:'PC-03'};
 assert.equal(remainingSeconds(source,clock,now),remainingSeconds(target,clock,now));
 assert.equal(sessionUrgency(target,clock,now,true),'critical');
 assert.equal(sessionUrgency({...target,expiresAt:target.expiresAt+3600000},clock,now,true),null);
});
test('Warning follows the monotonic Server anchor even if wall-clock time is wrong',()=>{
 assert.equal(sessionUrgency(at(601),clock,now+1000,true),'soon');
 assert.equal(sessionUrgency(at(301),clock,now+1000,true),'critical');
});

test('Progress uses the full startedAt-to-current-deadline grant and survives handoff',()=>{
 const s={...at(600),startedAt:clock.serverTimeMs-600000};
 assert.equal(sessionProgress(s,clock,now,true),50);
 assert.equal(sessionProgress({...s,machineId:'PC-03'},clock,now,true),50);
 assert.equal(sessionProgress({...s,expiresAt:s.expiresAt+1200000},clock,now,true),75);
});
test('Progress is absent without trustworthy duration/clock or when Offline',()=>{
 const s={...at(600),startedAt:clock.serverTimeMs};
 assert.equal(sessionProgress(s,clock,now,false),null);
 assert.equal(sessionProgress({...s,startedAt:s.expiresAt},clock,now,true),null);
 assert.equal(sessionProgress({...s,startedAt:undefined},clock,now,true),null);
 assert.equal(sessionProgress(s,null,now,true),null);
});
test('Progress clamps at zero/100 using monotonic time, never changes the Session',()=>{
 const s={...at(600),startedAt:clock.serverTimeMs};const original={...s};
 assert.equal(sessionProgress(s,clock,now+700000,true),0);
 assert.equal(sessionProgress(s,clock,now-100,true),100);
 assert.deepEqual(s,original);
});
test('Central alerts schedule threshold boundaries rather than ticking the Dashboard',()=>{
 assert.equal(nextThresholdDelay({a:at(1200)},clock,now,true),600001);
 assert.equal(nextThresholdDelay({a:at(600)},clock,now,true),300001);
 assert.equal(nextThresholdDelay({a:at(300)},clock,now,true),300001);
 assert.equal(nextThresholdDelay({a:{...at(60),status:'ended'}},clock,now,true),null);
 assert.equal(nextThresholdDelay({a:at(600)},clock,now,false),null);
});
