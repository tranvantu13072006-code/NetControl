import {useEffect,useRef,useState} from 'react';
import {vtuuState} from './vtuuState.js';
import './vtuu-mascot.css';

// Separate HTML layers are composited independently: pointer motion does not
// mutate SVG paths or React state on every event. No pointer data leaves here.
export function VtuuMascot({workspaceRef,composerRef,operation,typing,visible,motion,large=false,sleepAfter=45000}){
  const mascot=useRef(null),greetingTimer=useRef(null),hold=useRef(0),decorRef=useRef('IDLE'),[decoration,setDecoration]=useState('IDLE');
  const activeState=vtuuState(operation,typing,decoration);
  useEffect(()=>{
    const area=workspaceRef.current,face=mascot.current;if(!area||!face||!visible)return;
    const gaze=face.querySelector('.vtuu-gaze'),head=face.querySelector('.vtuu-head-turn'),body=face.querySelector('.vtuu-robot');
    const media=window.matchMedia('(prefers-reduced-motion: reduce)');
    let inView=true,frame=0,frameTimer=0,sleepTimer=0,wakeTimer=0,lastActivity=Date.now(),rect,workspace,lastFrame=0,current={x:0,y:0},target={x:0,y:0};
    const canMove=()=>motion&&!media.matches&&inView&&!document.hidden;
    const measure=()=>{rect=face.getBoundingClientRect();workspace=area.getBoundingClientRect();};
    const apply=()=>{gaze.style.transform='translate3d('+(current.x*7).toFixed(2)+'px,'+(current.y*5).toFixed(2)+'px,0)';head.style.transform='rotate('+(current.x*7).toFixed(2)+'deg)';body.style.transform='translate3d('+(current.x*3).toFixed(2)+'px,0,0)';};
    const draw=time=>{frame=0;if(!canMove())return;lastFrame=time;current.x+=(target.x-current.x)*.48;current.y+=(target.y-current.y)*.48;apply();if(Math.abs(target.x-current.x)>.006||Math.abs(target.y-current.y)>.006)request();};
    // One coalesced frame per 50ms. Do not wake at the monitor's 144Hz merely
    // to discover that a throttled frame is not due yet.
    const request=()=>{if(canMove()&&!frame&&!frameTimer)frameTimer=setTimeout(()=>{frameTimer=0;if(canMove())frame=requestAnimationFrame(draw);},Math.max(0,50-(performance.now()-lastFrame)));};
    const setDecor=value=>{if(Date.now()<hold.current)return;if(decorRef.current!==value){decorRef.current=value;setDecoration(value);}};
    const wake=()=>{lastActivity=Date.now();if(decorRef.current==='SLEEPING'){setDecor('WAKING');clearTimeout(wakeTimer);wakeTimer=setTimeout(()=>setDecor('IDLE'),650);}};
    const sleep=()=>{clearTimeout(sleepTimer);sleepTimer=setTimeout(()=>{if(Date.now()-lastActivity>=sleepAfter)setDecor('SLEEPING');sleep();},Math.max(1000,sleepAfter-(Date.now()-lastActivity)));};
    const pointer=e=>{wake();if(e.pointerType==='touch'||!canMove())return;if(!rect||!workspace)measure();const dx=e.clientX-(rect.left+rect.width/2),dy=e.clientY-(rect.top+rect.height/2);
      target={x:Math.max(-1,Math.min(1,dx/Math.max(100,workspace.width*.45))),y:Math.max(-1,Math.min(1,dy/Math.max(100,workspace.height*.45)))};
      setDecor(face.contains(e.target)?'HOVER':Math.hypot(dx,dy)<Math.max(rect.width,rect.height)*1.6?'CURIOUS':'IDLE');request();};
    const leave=()=>{target={x:0,y:0};setDecor('IDLE');request();};
    const visibility=()=>{face.dataset.paused=String(!canMove());if(!canMove()){clearTimeout(frameTimer);frameTimer=0;cancelAnimationFrame(frame);frame=0;current={x:0,y:0};apply();}else{measure();request();}};
    measure();visibility();sleep();
    area.addEventListener('pointermove',pointer);area.addEventListener('pointerenter',measure);area.addEventListener('pointerleave',leave);area.addEventListener('keydown',wake);
    window.addEventListener('resize',measure);window.addEventListener('scroll',measure,true);document.addEventListener('visibilitychange',visibility);media.addEventListener?.('change',visibility);
    const ro=new ResizeObserver(measure);ro.observe(area);ro.observe(face);
    const io=new IntersectionObserver(entries=>{inView=entries[0]?.isIntersecting??true;face.dataset.inview=String(inView);visibility();});io.observe(face);
    return()=>{clearTimeout(frameTimer);clearTimeout(sleepTimer);clearTimeout(wakeTimer);cancelAnimationFrame(frame);area.removeEventListener('pointermove',pointer);area.removeEventListener('pointerenter',measure);area.removeEventListener('pointerleave',leave);area.removeEventListener('keydown',wake);window.removeEventListener('resize',measure);window.removeEventListener('scroll',measure,true);document.removeEventListener('visibilitychange',visibility);media.removeEventListener?.('change',visibility);ro.disconnect();io.disconnect();};
  },[workspaceRef,visible,motion,sleepAfter]);
  useEffect(()=>{if(!typing||!motion||!visible||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;const el=mascot.current;if(el&&composerRef.current){const r=composerRef.current.getBoundingClientRect(),m=el.getBoundingClientRect();el.querySelector('.vtuu-gaze').style.transform='translate3d(0,'+(r.top>m.top?5:-4)+'px,0)';}},[typing,motion,visible,composerRef]);
  useEffect(()=>()=>clearTimeout(greetingTimer.current),[]);
  function greet(){hold.current=Date.now()+1600;decorRef.current='GREETING';setDecoration('GREETING');clearTimeout(greetingTimer.current);greetingTimer.current=setTimeout(()=>{hold.current=0;decorRef.current='IDLE';setDecoration('IDLE');},1600);}
  return <button ref={mascot} type="button" className={'vtuu-mascot '+(large?'vtuu-large':'vtuu-compact')} data-state={activeState} data-motion={motion?'on':'off'} data-paused={!visible} onClick={greet} aria-label="Chào VTuu" title="Chạm để chào VTuu">
    <span className="vtuu-float"><span className="vtuu-breathe"><span className="vtuu-robot">
      <span className="vtuu-arm vtuu-arm-left"/><span className="vtuu-arm vtuu-arm-right"/>
      <span className="vtuu-body"><span>V</span><i/></span>
      <span className="vtuu-head-turn"><span className="vtuu-head">
        <span className="vtuu-antenna"/><span className="vtuu-ear vtuu-ear-left"/><span className="vtuu-ear vtuu-ear-right"/>
        <span className="vtuu-face"><span className="vtuu-scan"/><span className="vtuu-brows"/>
          <span className="vtuu-gaze"><span className="vtuu-eyes"><i className="vtuu-eye left"/><i className="vtuu-eye right"/></span></span>
          <span className="vtuu-mouth"/><span className="vtuu-cheeks"/>
        </span>
      </span></span>
      <span className="vtuu-emote" aria-hidden="true">{activeState==='NEEDS_CLARIFICATION'?'?':activeState==='SLEEPING'?'z':activeState==='ERROR'?'!':activeState==='SUCCESS'?'✦':activeState==='FALLBACK'?'⌂':''}</span>
    </span></span></span><span className="vtuu-shadow"/><span className="vtuu-sr">VTuu</span>
  </button>;
}





