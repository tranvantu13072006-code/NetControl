import {useEffect,useState} from 'react';
import {nextThresholdDelay} from './sessionPresentation.js';
// Wake at 10 min / 5 min / expiry boundaries, never every clock tick.
export function useSessionThresholds(sessions,clock,reliable) {
 const [revision,setRevision]=useState(0);
 useEffect(()=>{const delay=nextThresholdDelay(sessions,clock,performance.now(),reliable);if(delay===null)return;const timer=setTimeout(()=>setRevision(n=>n+1),delay);return()=>clearTimeout(timer);},[sessions,clock,reliable,revision]);
 return performance.now();
}
