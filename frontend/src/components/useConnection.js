import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { createConnectionController } from './connectionController.js';

export function useConnection(role, machineId, token = null, onAuthExpired) {
  const [view, setView] = useState({ connection: { status: 'connecting', transportConnected: false, message: 'Đang kết nối Server…' }, snapshot: null, sessionSnapshot: null, clock: null });
  const controllerRef = useRef(null), expiredRef = useRef(onAuthExpired);
  const identityRef = useRef(token);
  identityRef.current = token;
  expiredRef.current = onAuthExpired;
  const listeners = useRef(Object.fromEntries(['message:new','direct:new','announcement:new','order:changed','order:alert','extension:changed','notification:new','notification:read','agent:state','support:changed'].map(event => [event,new Set()])));
  const subscribe = useCallback((event, listener) => { listeners.current[event].add(listener); return () => listeners.current[event].delete(listener); }, []);
  const subscribeMessages = useCallback(listener => subscribe('message:new',listener),[subscribe]);
  const subscribeDirectMessages = useCallback(listener => subscribe('direct:new',listener),[subscribe]);
  const subscribeAnnouncements = useCallback(listener => subscribe('announcement:new',listener),[subscribe]);
  const subscribeOrders = useCallback(listener => subscribe('order:changed',listener),[subscribe]);
  const subscribeOrderAlerts = useCallback(listener => subscribe('order:alert', listener), [subscribe]);
  const subscribeExtensions = useCallback(listener => subscribe('extension:changed',listener),[subscribe]);
  const subscribeAgent = useCallback(listener => subscribe('agent:state', listener), [subscribe]);
  const subscribeSupport = useCallback(listener => subscribe('support:changed', listener), [subscribe]);
  const subscribeNotifications = useCallback((onNew, onRead) => {
    const removeNew = subscribe('notification:new', onNew), removeRead = subscribe('notification:read', onRead);
    return () => { removeNew(); removeRead(); };
  }, [subscribe]);
  useEffect(() => {
    setView({ connection: { status: 'connecting', transportConnected: false, message: 'Đang kết nối Server…' }, snapshot: null, sessionSnapshot: null, clock: null });
    const socket = io(import.meta.env.VITE_SERVER_URL || window.location.origin, {
      autoConnect: false, forceNew: true, auth: role === 'client' ? { role, machineId, token } : { role, token },
      reconnection: true, reconnectionDelay: 500, reconnectionDelayMax: 3000, timeout: 5000,
    });
    const controller = createConnectionController({ socket, onState: setView, onAuthExpired: () => { if (token) expiredRef.current?.(); } });
    controllerRef.current = controller;
    const handlers = Object.keys(listeners.current).filter(event => role === 'admin' || !['order:alert', 'agent:state'].includes(event)).map(event => {
      const handler = data => {
        if (identityRef.current !== token) return;
        for (const listener of listeners.current[event]) listener(data);
      };
      socket.on(event,handler); return [event,handler];
    });
    const visible = () => { if (document.visibilityState === 'visible') controller.sync(); };
    document.addEventListener('visibilitychange',visible);
    controller.start();
    return () => {
      document.removeEventListener('visibilitychange',visible);
      for (const [event,handler] of handlers) socket.off(event,handler);
      controller.dispose(); controllerRef.current = null;
    };
  }, [role,machineId,token]);
  const command = useCallback((event,payload) => controllerRef.current?.command(event,payload) ?? Promise.reject(new Error('Chưa kết nối Server.')),[]);
  const sync = useCallback(() => controllerRef.current?.sync(),[]);
  return { ...view, command, sync, subscribeMessages, subscribeDirectMessages, subscribeAnnouncements, subscribeOrders, subscribeOrderAlerts, subscribeExtensions, subscribeNotifications, subscribeAgent, subscribeSupport };
}
