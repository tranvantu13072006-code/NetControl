// Real React components rendered in an isolated SSR fixture. This is NOT browser/viewport QA.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

test('SSR fixtures: clocks/status/notice/card preserve structure and expose honest verification states',async t=>{
  const vite=await createServer({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),plugins:[react()],logLevel:'error',server:{middlewareMode:true,host:'127.0.0.1',hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}});
  try{
    assert.equal(vite.httpServer,null);
    const {SessionClock}=await vite.ssrLoadModule('/src/components/SessionClock.jsx');
    const {ConnectionStatus}=await vite.ssrLoadModule('/src/components/ConnectionStatus.jsx');
    const {ConnectionNotice}=await vite.ssrLoadModule('/src/components/ConnectionNotice.jsx');
    const {MachineCard}=await vite.ssrLoadModule('/src/components/MachineCard.jsx');
    const clock={serverTimeMs:1000000,monotonicAt:performance.now()};
    const session={sessionId:'fixture',status:'active',userId:'1',username:'fixture-user',packageId:'1',packageName:'Fixture 30m',priceVnd:5000,startedAt:900000,expiresAt:2800000};
    const render=(Component,props)=>renderToStaticMarkup(createElement(Component,props));
    await t.test('Ready and routine syncing both keep digits, progress, clock dimensions class and local labels',()=>{
      const ready=render(SessionClock,{session,clock,reliable:true,showProgress:true});
      const sync=render(SessionClock,{session,clock,reliable:false,refreshing:true,showProgress:true});
      assert.match(ready,/data-snapshot-state="verified"/);assert.match(sync,/data-snapshot-state="previous"/);
      for(const html of [ready,sync]){assert.match(html,/>00:30:00</);assert.match(html,/<progress/);assert.match(html,/session-active/);}
      assert.match(sync,/Ước tính từ lần xác minh gần nhất/);assert.doesNotMatch(sync,/data-snapshot-state="verified"/);
    });
    await t.test('Initial sync/stale/offline do not render a verified countdown or progress',()=>{
      const html=render(SessionClock,{session,clock:null,reliable:false,showProgress:true});assert.match(html,/data-snapshot-state="unverified"/);assert.match(html,/>—</);assert.doesNotMatch(html,/<progress/);
    });
    await t.test('Sync control stays in the DOM for every state and exposes keyboard accessible aria-disabled',()=>{
      for(const status of ['connecting','connected','syncing','ready','stale','offline']){
        const html=render(ConnectionStatus,{connection:{status,transportConnected:!['offline','connecting'].includes(status)},onSync:()=>{}});
        assert.equal((html.match(/<button/g)||[]).length,1);assert.match(html,/Đồng bộ lại/);assert.match(html,new RegExp('aria-disabled="'+(!['ready','stale'].includes(status))+'"'));assert.match(html,/aria-live="polite"/);
      }
    });
    await t.test('Only stale and offline show a banner, with different recovery guidance',()=>{
      for (const status of ['connecting', 'connected', 'syncing', 'ready']) {
        assert.equal(render(ConnectionNotice, { connection: { status } }), '');
      }
      const stale = render(ConnectionNotice, { connection: { status: 'stale' } });
      const offline = render(ConnectionNotice, { connection: { status: 'offline' } });
      assert.match(stale, /connection-notice connection-stale.*role="note"|role="note".*connection-notice connection-stale/);
      assert.match(stale, /Đồng bộ lại/);
      assert.match(offline, /Mất kết nối Server/);
      assert.doesNotMatch(offline, /Đồng bộ lại/);
    });
    await t.test('Admin machine card keeps prior time during sync but end/transfer actions remain disabled',()=>{
      const html=render(MachineCard,{machine:{machineId:'PC-01',displayName:'Fixture PC',status:'online',customers:[]},reliable:true,session,clock,sessionReliable:false,refreshing:true,command:()=>assert.fail('No mutation in SSR'),customers:[],packages:[],machines:[],sessions:{'PC-01':session}});
      assert.match(html,/>00:30:00</);assert.match(html,/<button[^>]*disabled=""[^>]*>Kết thúc phiên/);assert.match(html,/data-snapshot-state="previous"/);
    });
  }finally{await vite.close();}
});
