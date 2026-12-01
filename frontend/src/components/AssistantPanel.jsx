import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {assistantRemaining} from './assistantPresentation.js';
import {VtuuMascot} from './VtuuMascot.jsx';
import {vtuuStageLabels,vtuuStageState} from './vtuuState.js';
import {catalogImageFor} from './productImages.js';
import {financeSeries,machineKpis} from './vtuuCards.js';
import {SpatialMap,SpatialDialog} from './SpatialMap.jsx';
import './assistant.css';

const allowed={customer:new Set(['messages','orders','extensions']),admin:new Set(['messages','orders','extensions','finance','sessions'])};
const quick={admin:['Toàn hệ thống có bao nhiêu máy?','Các phiên nào đang hoạt động?','Báo cáo tài chính hôm nay','Menu hiện tại'],customer:['Tôi còn mấy phút?','Còn trống bao nhiêu máy?','Cho tôi xem menu','Đổi máy thì phải làm sao?']};
const base=()=>import.meta.env.VITE_SERVER_URL||'';
const readMotion=()=>{try{return localStorage.getItem('netcontrol:vtuu:motion')!=='off';}catch{return true;}};
const newId=()=>crypto.randomUUID();
const initialVisibleMessages=100,maxStoredMessages=1000;

export function AssistantPanel({auth,connection,visible=true,navigate,onContact,revision}){
  const profile=auth.user.role;
  const [spatialCard,setSpatialCard]=useState(null);
  useEffect(()=>{if(!visible)setSpatialCard(null);},[visible]);
  const [meta,setMeta]=useState(null),[messages,setMessages]=useState([]),[text,setText]=useState(''),[pending,setPending]=useState(false),[resetting,setResetting]=useState(false);
  const [notice,setNotice]=useState(''),[stage,setStage]=useState(''),[operation,setOperation]=useState(null),[typing,setTyping]=useState(false),[motion,setMotion]=useState(readMotion),[immersive,setImmersive]=useState(false),[unread,setUnread]=useState(false),[pageVisible,setPageVisible]=useState(!document.hidden),[visibleMessages,setVisibleMessages]=useState(initialVisibleMessages),[historyTrimmed,setHistoryTrimmed]=useState(false);
  const workspace=useRef(null),composer=useRef(null),list=useRef(null),input=useRef(null),controller=useRef(null),busy=useRef(false),epoch=useRef(0),syncedToken=useRef(null),stick=useRef(true),typingTimer=useRef(null),stateTimer=useRef(null),revisionAtReply=useRef(null);
  const headers=useCallback(()=>({Authorization:'Bearer '+auth.token,'X-Netcontrol-Profile':profile}),[auth.token,profile]);

  useEffect(()=>{epoch.current++;controller.current?.abort();busy.current=false;setPending(false);setMessages([]);setVisibleMessages(initialVisibleMessages);setHistoryTrimmed(false);setNotice('');setMeta(null);syncedToken.current=null;},[auth.token]);
  useEffect(()=>{
    if(!visible)return;const abort=new AbortController();
    const sync=async()=>{
      if(syncedToken.current!==auth.token){const r=await fetch(base()+'/api/assistant/reset',{method:'POST',headers:headers(),signal:abort.signal});if(!r.ok)throw Error('Chưa mở được cuộc trò chuyện.');syncedToken.current=auth.token;}
      const r=await fetch(base()+'/api/assistant',{headers:headers(),signal:abort.signal});if(!r.ok)throw Error('Chưa tải được trạng thái trợ lý.');return r.json();
    };
    sync().then(value=>{if(!abort.signal.aborted){setMeta(value);setNotice('');}}).catch(e=>{if(!abort.signal.aborted)setNotice(e.message);});
    return()=>abort.abort();
  },[auth.token,headers,visible]);
  useEffect(()=>()=>{controller.current?.abort();clearTimeout(typingTimer.current);clearTimeout(stateTimer.current);},[]);
  useEffect(()=>{const change=()=>setPageVisible(!document.hidden);document.addEventListener('visibilitychange',change);return()=>document.removeEventListener('visibilitychange',change);},[]);
  useEffect(()=>{if(!visible&&immersive)setImmersive(false);},[visible,immersive]);
  useEffect(()=>{const onKey=e=>{if(e.key==='Escape'&&immersive)setImmersive(false);};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);},[immersive]);
  useLayoutEffect(()=>{if(!visible||immersive||!workspace.current)return;const el=workspace.current;let frame=0,ensureVisible=true;
    const update=()=>{frame=0;let rect=el.getBoundingClientRect();const height=window.visualViewport?.height??window.innerHeight,scale=el.offsetWidth?rect.width/el.offsetWidth:1;
      if(ensureVisible&&rect.top>height-220*scale-12){el.scrollIntoView({block:'start'});rect=el.getBoundingClientRect();}ensureVisible=false;
      el.style.setProperty('--vtuu-height',Math.max(220,(height-Math.max(0,rect.top)-12)/Math.max(.1,scale))+'px');};
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};const resize=()=>{ensureVisible=true;schedule();};
    frame=requestAnimationFrame(update);window.addEventListener('resize',resize);window.addEventListener('scroll',schedule,true);window.visualViewport?.addEventListener('resize',resize);
    return()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',resize);window.removeEventListener('scroll',schedule,true);window.visualViewport?.removeEventListener('resize',resize);};
  },[visible,immersive]);
  useLayoutEffect(()=>{if(!visible||!list.current)return;if(stick.current){list.current.scrollTop=messages.length?list.current.scrollHeight:0;setUnread(false);}else if(messages.length)setUnread(true);},[messages,stage,visible]);
  useLayoutEffect(()=>{const el=input.current;if(!el)return;el.style.height='auto';el.style.height=Math.min(el.scrollHeight,120)+'px';},[text]);
  function atBottom(){const el=list.current;if(!el)return;stick.current=el.scrollHeight-el.scrollTop-el.clientHeight<72;if(stick.current)setUnread(false);}
  function latest(){stick.current=true;if(list.current)list.current.scrollTop=messages.length?list.current.scrollHeight:0;setUnread(false);}
  function noteTyping(value){setText(value);setTyping(true);clearTimeout(typingTimer.current);typingTimer.current=setTimeout(()=>setTyping(false),1100);}
  function replace(id,patch){setMessages(old=>old.map(m=>m.id===id?{...m,...patch}:m));}
  function finishExpression(value){setOperation(value);clearTimeout(stateTimer.current);stateTimer.current=setTimeout(()=>setOperation(null),1800);}
  async function send(question=text){
    const value=question.trim();if(!value||busy.current||resetting||value.length>1200||!meta?.enabled)return;
    busy.current=true;setPending(true);setNotice('');setTyping(false);setStage('');setOperation('PROCESSING');
    const current=epoch.current,abort=new AbortController(),requestId=newId(),assistantId=newId();controller.current=abort;
    if(messages.length+2>maxStoredMessages)setHistoryTrimmed(true);
    setMessages(old=>[...old,{id:newId(),role:'user',text:value},{id:assistantId,role:'assistant',kind:'pending',question:value}].slice(-maxStoredMessages));setText('');
    try{
      const response=await fetch(base()+'/api/assistant/chat',{method:'POST',headers:{...headers(),'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify({text:value,requestId}),signal:AbortSignal.any([abort.signal,AbortSignal.timeout(20000)])});
      if(!response.ok){let detail;try{detail=await response.json();}catch{}const failure=Error(detail?.message||'Chưa hoàn tất câu hỏi. Bạn có thể thử lại hoặc liên hệ Admin.');failure.status=response.status;throw failure;}
      let reply=null;
      if(response.headers.get('content-type')?.includes('application/x-ndjson')&&response.body){
        const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
        for(;;){const {value:part,done}=await reader.read();buffer+=decoder.decode(part||new Uint8Array(),{stream:!done});if(buffer.length>2_000_000)throw Error('Câu trả lời quá lớn. Hãy thử câu hỏi ngắn hơn.');
          let end;while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!line)continue;const event=JSON.parse(line);
            if(event.type==='stage'&&vtuuStageLabels[event.stage]&&current===epoch.current){setStage(event.stage);setOperation(vtuuStageState[event.stage]);}
            else if(event.type==='result')reply=event.reply;
            else if(event.type==='error'){const failure=Error(event.message||'Chưa hoàn tất câu hỏi.');failure.status=event.status;throw failure;}
          }if(done)break;
        }
      }else reply=await response.json();
      if(!reply||typeof reply.text!=='string')throw Error('Kết nối kết thúc trước khi có câu trả lời. Hãy thử lại.');
      if(current!==epoch.current||abort.signal.aborted)return;
      revisionAtReply.current=revision;replace(assistantId,{kind:'answer',...reply,receivedAt:performance.now()});
      if(reply.text.length>180&&motion&&visible&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){clearTimeout(stateTimer.current);setOperation('RESPONDING');}
      else finishExpression(reply.serviceMode==='BASIC'&&meta.cloudFilteredIntentEnabled?'FALLBACK':reply.mode==='CLARIFICATION'?'NEEDS_CLARIFICATION':'SUCCESS');
    }catch(cause){if(current===epoch.current){const cancelled=abort.signal.aborted,refused=cause.status===403;
      const message=cancelled?'Đã dừng câu hỏi. Bạn có thể gửi lại khi sẵn sàng.':cause.name==='TimeoutError'?'VTuu chờ quá lâu. Bạn có thể thử lại hoặc nhắn Admin.':cause.message||'Chưa kết nối được trợ lý. Hãy thử lại.';
      replace(assistantId,{kind:cancelled?'cancelled':refused?'refusal':'error',text:message});finishExpression(refused?'NEEDS_CLARIFICATION':'ERROR');}}
    finally{if(current===epoch.current){busy.current=false;controller.current=null;setPending(false);setStage('');}}
  }
  async function reset(){
    epoch.current++;controller.current?.abort();busy.current=false;setPending(false);setResetting(true);setMessages([]);setVisibleMessages(initialVisibleMessages);setHistoryTrimmed(false);setText('');setNotice('');setOperation(null);stick.current=true;
    try{const r=await fetch(base()+'/api/assistant/reset',{method:'POST',headers:headers()});if(!r.ok)throw Error('Chưa tạo lại được cuộc trò chuyện.');syncedToken.current=auth.token;}
    catch(e){syncedToken.current=null;setNotice(e.message||'Chưa kết nối lại được trợ lý.');}finally{setResetting(false);}
  }
  function action(item){if(!allowed[profile]?.has(item.section))return;if(item.section==='messages'&&onContact)onContact();else navigate?.(item.section);}
  function toggleMotion(){setMotion(old=>{try{localStorage.setItem('netcontrol:vtuu:motion',old?'off':'on');}catch{}return !old;});}
  const welcome=!messages.length,status=!meta?'Đang kết nối':!meta.enabled?'Tạm thời chưa khả dụng':pending?(vtuuStageLabels[stage]||'Đang xử lý'):meta.serviceMode==='BASIC'?'Chế độ hỗ trợ cơ bản':'Sẵn sàng hỗ trợ';
  const mascot=<VtuuMascot workspaceRef={workspace} composerRef={composer} operation={operation} typing={typing} visible={visible&&!spatialCard} motion={motion} large={welcome}/>;
  return <section ref={workspace} className="assistant-panel surface" data-role={profile} data-immersive={immersive} data-active={visible&&pageVisible&&!spatialCard} data-motion={motion?'on':'off'} aria-label={profile==='admin'?'Trợ lý điều hành NetControl':'Trợ lý NetControl'}>
    <header className="assistant-header"><div className="vtuu-heading">{!welcome&&mascot}<div><span className="vtuu-kicker">NETCONTROL AI</span><h2>VTuu <span>✦</span></h2><p><i aria-hidden="true" className="vtuu-status-dot"/> {status}</p></div></div>
      <div className="vtuu-head-actions"><button type="button" onClick={reset} disabled={resetting} title="Bắt đầu cuộc trò chuyện mới" aria-label="Cuộc trò chuyện mới">＋<span> Mới</span></button><button type="button" onClick={()=>setImmersive(v=>!v)} aria-pressed={immersive} title={immersive?'Thu nhỏ':'Mở rộng'}>{immersive?'↙':'↗'}<span> {immersive?'Thu nhỏ':'Mở rộng'}</span></button>
        <button className="vtuu-motion-toggle" type="button" onClick={toggleMotion} aria-pressed={motion} aria-label={motion?'Tắt chuyển động VTuu':'Bật chuyển động VTuu'} title={motion?'Chuyển động đang bật':'Chuyển động đang tắt'}>◉<span> {motion?'Động':'Tĩnh'}</span></button><details className="vtuu-info"><summary aria-label="Thông tin trợ lý">i</summary><div><strong>VTuu chỉ đọc và hướng dẫn</strong><p>Admin thực hiện các thao tác và quyết định nghiệp vụ.</p><p>{meta?.cloudFilteredIntentEnabled?'Câu hỏi đã lọc và điều kiện hội thoại có thể được xử lý bởi dịch vụ AI bên ngoài. Dữ liệu trả về từ hệ thống và lịch sử nhắn nhân viên không được gửi đi.':'Hiện dùng hỗ trợ cơ bản tại máy.'} Tránh nhập thông tin cá nhân không cần thiết.</p><button type="button" onClick={toggleMotion} aria-pressed={!motion}>{motion?'Tắt chuyển động trang trí':'Bật chuyển động trang trí'}</button></div></details></div>
    </header>
    {notice&&<p className="vtuu-notice" role="alert">{notice}</p>}
    {historyTrimmed&&<p className="vtuu-notice" role="status">Cuộc trò chuyện chỉ giữ 1.000 tin gần nhất trong trình duyệt; các tin cũ hơn đã được xóa khỏi phiên này.</p>}
    {!connection.transportConnected&&<p className="vtuu-notice" role="status">Kết nối cập nhật đang gián đoạn. Hãy tra cứu lại để xác minh hiện trạng.</p>}
    <div className="vtuu-conversation" ref={list} onScroll={atBottom} role="log" aria-label="Hội thoại với VTuu" aria-live="polite" aria-relevant="additions">
      {welcome&&<div className="vtuu-welcome">{mascot}<div><span className="vtuu-pill">TRỢ LÝ CỦA BẠN</span><h3>Xin chào, mình là <em>VTuu.</em></h3><p>{profile==='admin'?'Cùng bạn nắm bắt tình hình phòng máy, phiên và báo cáo từ dữ liệu đã xác minh.':'Mình có thể giúp bạn xem phiên, tìm máy, tra menu và hướng dẫn liên hệ Admin.'}</p></div><div className="vtuu-welcome-quick">{quick[profile].map(q=><button key={q} type="button" onClick={()=>send(q)} disabled={pending||!meta?.enabled}>{q}<span>↗</span></button>)}</div></div>}
      {messages.length>visibleMessages&&<button className="vtuu-inline vtuu-history-more" type="button" onClick={()=>{stick.current=false;setVisibleMessages(count=>count+50);}}>Xem thêm tin nhắn trước ({messages.length-visibleMessages})</button>}
      {messages.slice(-visibleMessages).map(message=><article className={'vtuu-message '+message.role} key={message.id} data-kind={message.kind||'message'}>
        <div className="vtuu-message-avatar" aria-hidden="true">{message.role==='user'?'B':'✦'}</div><div className="vtuu-message-body"><div className="vtuu-message-title"><strong>{message.role==='user'?'Bạn':'VTuu'}</strong>{message.kind==='answer'&&message.serviceMode==='BASIC'&&meta?.cloudFilteredIntentEnabled&&<span className="vtuu-basic">Hỗ trợ cơ bản</span>}</div>
          {message.kind==='pending'?<div className="vtuu-pending" role="status"><span className="vtuu-pulse" aria-hidden="true"><i/><i/><i/></span>{vtuuStageLabels[stage]||'Đang gửi yêu cầu'}</div>:message.kind==='answer'?<VerifiedText text={message.text} animate={visible&&motion&&message.id===messages.at(-1)?.id&&performance.now()-message.receivedAt<1000} onComplete={()=>{if(message.id===messages.at(-1)?.id&&!pending)finishExpression(message.serviceMode==='BASIC'&&meta?.cloudFilteredIntentEnabled?'FALLBACK':message.mode==='CLARIFICATION'?'NEEDS_CLARIFICATION':'SUCCESS');}}/>:<p className="vtuu-text">{message.text}</p>}
          {message.kind==='answer'&&<><div className="vtuu-cards">{message.cards?.map((card,i)=>card.kind==='spatial'?<SpatialMap key={i} card={card} onExpand={setSpatialCard}/>:card.kind==='session'?<SessionCard key={i} card={card} reply={message} visible={visible}/>:<DataCard key={i} card={card}/>)}</div>
            {!!message.actions?.length&&<div className="vtuu-actions">{message.actions.filter(a=>allowed[profile]?.has(a.section)).map(a=><button type="button" key={a.section} onClick={()=>action(a)}>{a.label} ↗</button>)}</div>}
            {(message.sources?.length>0||message.knowledge?.length>0||message.privacyNotice)&&<details className="vtuu-source"><summary>Nguồn và thông tin</summary>{message.sources?.length>0&&<p>Dữ liệu tra cứu lúc {new Date(message.sources[0].asOf).toLocaleString('vi-VN')}{message.sources[0].paymentMode==='demo'?' · Thanh toán DEMO':''}. {messages.length>0&&revisionAtReply.current!==revision?'Thông tin có thể đã thay đổi.':''}</p>}{message.knowledge?.length>0&&<p>{message.knowledge.map(k=>k.title||k.id).join(' · ')}</p>}{message.privacyNotice&&<p>{message.privacyNotice}</p>}</details>}
          </>}
          {(message.kind==='error'||message.kind==='cancelled')&&<button className="vtuu-inline" type="button" onClick={()=>send(message.question)} disabled={pending}>Thử lại</button>}
          {message.kind==='answer'&&<button className="vtuu-inline" type="button" onClick={async()=>{try{await navigator.clipboard.writeText(message.text);setNotice('Đã sao chép câu trả lời.');}catch{setNotice('Không thể sao chép trên trình duyệt này.');}}}>Sao chép</button>}
        </div></article>)}
    </div>
    {unread&&<button className="vtuu-latest" type="button" onClick={latest}>Xuống tin mới ↓</button>}
    <div className="vtuu-footer" ref={composer}>
      {!welcome&&<div className="vtuu-quick" aria-label="Câu hỏi gợi ý">{quick[profile].map(q=><button type="button" key={q} onClick={()=>send(q)} disabled={pending||resetting||!meta?.enabled}>{q}</button>)}</div>}
      <form className="vtuu-composer" onSubmit={event=>{event.preventDefault();send();}}><label className="vtuu-sr" htmlFor={'assistant-input-'+profile}>Câu hỏi cho trợ lý</label>
        <textarea ref={input} id={'assistant-input-'+profile} rows={1} maxLength={1200} value={text} onChange={e=>noteTyping(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();send();}}} placeholder="Nhắn tin cho VTuu…" disabled={pending||resetting||!meta?.enabled}/>
        {pending?<button type="button" className="vtuu-send" onClick={()=>controller.current?.abort()} aria-label="Dừng câu hỏi">■</button>:<button className="vtuu-send" type="submit" disabled={!text.trim()||resetting||!meta?.enabled} aria-label="Gửi câu hỏi">↑</button>}
      </form><p className="vtuu-footnote">VTuu chỉ hỗ trợ tra cứu · Admin xử lý nghiệp vụ</p>
    </div>
    {spatialCard&&<SpatialDialog card={spatialCard} onClose={()=>setSpatialCard(null)}/>}
  </section>;
}

function VerifiedText({text,animate,onComplete}){
  const [length,setLength]=useState(()=>animate&&text.length>180?80:text.length),done=useRef(false),callback=useRef(onComplete);callback.current=onComplete;
  useEffect(()=>{if(done.current)return;const finish=()=>{done.current=true;setLength(text.length);callback.current?.();};if(!animate||text.length<=180||window.matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}let frame=0,start;
    const reveal=time=>{if(done.current)return;start??=time;const progress=Math.min(1,(time-start)/600);setLength(Math.min(text.length,80+Math.ceil((text.length-80)*progress)));if(progress<1)frame=requestAnimationFrame(reveal);else finish();};frame=requestAnimationFrame(reveal);return()=>cancelAnimationFrame(frame);
  },[text,animate]);
  return <><p className="vtuu-text" aria-label={text} aria-live="off">{text.slice(0,length)}</p>{length<text.length&&<button type="button" className="vtuu-inline" onClick={()=>{done.current=true;setLength(text.length);callback.current?.();}}>Hiển thị đầy đủ</button>}</>;
}

function SessionCard({card,reply,visible}){
  const [now,setNow]=useState(()=>performance.now());useEffect(()=>{if(!visible)return;setNow(performance.now());const timer=setInterval(()=>setNow(performance.now()),1000);return()=>clearInterval(timer);},[visible]);
  const left=assistantRemaining(card.session.expiresAt,reply.serverNow,reply.receivedAt,now);
  return <section className="vtuu-session"><span>◷ &nbsp; PHIÊN CỦA BẠN</span><strong>{left===null?'Chưa xác minh':`${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`}</strong><small>{card.session.machineId} · thời gian tính theo hạn máy chủ tại lần tra cứu</small></section>;
}
function DataCard({card}){
  const [expanded,setExpanded]=useState(false);if(!card.rows?.length||!card.columns?.length)return null;
  if(card.title==='Menu niêm yết')return <section className="vtuu-data"><h3>✦ &nbsp;{card.title}</h3><div className="vtuu-products">{card.rows.slice(0,expanded?40:4).map((r,i)=><div key={i}><img className="vtuu-product-image" src={catalogImageFor(r.name)} alt="" loading="lazy" onError={event=>{event.currentTarget.onerror=null;event.currentTarget.src='/menu/placeholder.svg';}}/><div><strong>{r.name}</strong><small>{r.category}</small></div><b>{r.price}</b></div>)}</div>{card.rows.length>4&&<button className="vtuu-inline" type="button" onClick={()=>setExpanded(!expanded)}>{expanded?'Thu gọn':`Xem thêm (${card.rows.length})`}</button>}<small>Giá niêm yết; chưa xác minh tồn kho.</small></section>;
  const kpis=card.title==='Số máy trong Main'?machineKpis(card.rows):null,series=card.title==='Tài chính theo ngày tạo'?financeSeries(card.rows):null,max=series?Math.max(...series.map(row=>row.value)):0;
  const rows=card.rows.slice(0,expanded?100:4);
  return <section className="vtuu-data"><h3>✦ &nbsp;{card.title}</h3>{kpis&&<div className="vtuu-kpis">{['Đã đăng ký','Trống có Client','Đang có phiên','Chờ kiểm tra'].map((label,i)=><div key={label}><small>{label}</small><strong>{kpis[i]}</strong></div>)}</div>}
    {series&&<div className="vtuu-chart" aria-label="Giá phiên ghi nhận theo ngày, chưa phải tiền thực thu"><strong>Giá phiên ghi nhận theo ngày</strong><small>Chưa phải tiền thực thu</small>{series.map(row=><div key={row.date}><span>{row.date}</span><i><b style={{width:(max?row.value/max*100:0)+'%'}}/></i><b>{row.display}</b></div>)}</div>}
    <div className="vtuu-table"><table><thead><tr>{card.columns.map(([key,title])=><th key={key}>{title}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{card.columns.map(([key])=><td key={key}>{row[key]??'Chưa ghi nhận'}</td>)}</tr>)}</tbody></table></div>{card.rows.length>4&&<button className="vtuu-inline" type="button" onClick={()=>setExpanded(!expanded)}>{expanded?'Thu gọn':`Xem thêm (${card.rows.length})`}</button>}</section>;
}

