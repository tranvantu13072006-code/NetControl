import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './auth.js';
import { audioStorage, availableAudioContext, coordinateNotificationSound, createNotificationSoundGate, loadAudioPreferences, playNotificationTone, unlockNotificationAudio } from './notificationAudio.js';
import { describeNotification, enqueueNotification, isFreshNotification, mergeNotifications } from './notificationModel.js';

const empty = { durable: null, notifications: [], unread: 0, conversations: [], nextBefore: null };
export function useNotifications({ auth, connection, subscribeNotifications, quietSession = false }) {
  const scope = `netcontrol:notify:${auth.user.role}:${auth.user.userId}`;
  const [preferences, setPreferences] = useState(() => loadAudioPreferences(audioStorage(), scope));
  const [audioStatus, setAudioStatus] = useState('locked');
  const [filter, setFilter] = useState('all'), [history, setHistory] = useState(empty);
  const [live, setLive] = useState([]), [toasts, setToasts] = useState([]);
  const [recent, setRecent] = useState([]);
  const [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const context = useRef(null), alive = useRef(false), seen = useRef(new Set());
  const audioLifetime = useRef(null);
  const [claimSound] = useState(createNotificationSoundGate);
  const reading = useRef(new Set()), acknowledged = useRef(new Set());
  const loadVersion = useRef(0), reloadTimer = useRef(null), audioPreferences = useRef(preferences);
  const arrival = useRef(0), arrivals = useRef(new Map()), quiet = useRef(quietSession);
  audioPreferences.current = preferences;
  quiet.current = quietSession;

  function updateAudio(next) {
    audioPreferences.current = next;
    setPreferences(next);
    try { audioStorage()?.setItem(scope, JSON.stringify(next)); } catch { /* This tab still uses the preference. */ }
  }
  async function enableAudio(test = false) {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error('AUDIO_UNAVAILABLE');
      const audio = availableAudioContext(context, Audio);
      const resumed = await unlockNotificationAudio(audio); // Calls resume directly from the user gesture.
      if (!alive.current || audio !== context.current) return;
      if (!resumed) throw new Error('AUDIO_BLOCKED');
      if (!test) updateAudio({ ...audioPreferences.current, enabled: true });
      const played = playNotificationTone(audio, 'order', audioPreferences.current.volume);
      setAudioStatus(played ? (test ? 'tested' : 'ready') : 'silent');
    } catch { if (alive.current) setAudioStatus('blocked'); }
  }
  const alertSound = useCallback(event => {
    const prefs = audioPreferences.current;
    if (!prefs.enabled || !prefs.volume) return;
    const signal = audioLifetime.current?.signal;
    if (!signal || signal.aborted) return;
    if (context.current?.state !== 'running') { setAudioStatus('locked'); return; }
    const key = `${scope}:played`;
    const play = () => {
      if (signal.aborted || !alive.current || !audioPreferences.current.enabled || !audioPreferences.current.volume || context.current?.state !== 'running') return;
      try {
        if (claimSound(audioStorage(), key, event.eventId, Date.now())) {
          playNotificationTone(context.current, describeNotification(event).sound, audioPreferences.current.volume);
        }
      } catch { setAudioStatus('blocked'); }
    };
    void coordinateNotificationSound({ locks: navigator.locks, key, play, visible: document.visibilityState === 'visible', signal });
  }, [claimSound, scope]);

  const reconcile = useCallback(() => {
    clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => setRefresh(version => version + 1), 150);
  }, []);
  useEffect(() => {
    alive.current = true;
    const lifetime = new AbortController();
    audioLifetime.current = lifetime;
    const focused = () => { if (document.visibilityState === 'visible') reconcile(); };
    const storage = event => {
      if (event.key !== scope) return;
      const next = loadAudioPreferences(audioStorage(), scope);
      audioPreferences.current = next;
      setPreferences(next);
    };
    window.addEventListener('storage', storage);
    document.addEventListener('visibilitychange', focused);
    return () => {
      alive.current = false;
      lifetime.abort();
      clearTimeout(reloadTimer.current);
      window.removeEventListener('storage', storage);
      document.removeEventListener('visibilitychange', focused);
      const audio = context.current;
      context.current = null;
      void audio?.close().catch(() => {});
    };
  }, [reconcile, scope]);
  useEffect(() => {
    if (!preferences.enabled || ['ready', 'tested'].includes(audioStatus)) return;
    function detach() {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    }
    async function unlock(event) {
      if (!event.isTrusted || !audioPreferences.current.enabled || event.target?.closest?.('.notify-settings')) return;
      try {
        const Audio = window.AudioContext || window.webkitAudioContext;
        const audio = availableAudioContext(context, Audio);
        const ready = await unlockNotificationAudio(audio);
        if (alive.current && audio === context.current) setAudioStatus(ready ? 'ready' : 'blocked');
      } catch { if (alive.current) setAudioStatus('blocked'); }
    }
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return detach;
  }, [audioStatus, preferences.enabled]);
  useEffect(() => subscribeNotifications?.(event => {
    if (!event?.eventId || !describeNotification(event)) return;
    if (seen.current.has(event.eventId)) { if (event.id) reconcile(); return; }
    seen.current.add(event.eventId);
    if (seen.current.size > 1000) seen.current.delete(seen.current.values().next().value);
    // Old events can be recovered in history, without becoming new attention signals.
    arrivals.current.set(event.eventId, ++arrival.current);
    if (arrivals.current.size > 1000) arrivals.current.delete(arrivals.current.keys().next().value);
    setLive(previous => mergeNotifications(previous, [event]).slice(0, 100));
    setRecent(previous => mergeNotifications(previous, [event]).slice(0, 30));
    if (isFreshNotification(event, Date.now()) && !(quiet.current && ['session.near', 'session.expired'].includes(event.type))) {
      setToasts(queue => enqueueNotification(queue, event));
      alertSound(event);
    }
    if (event.id) reconcile();
  }, () => reconcile()), [alertSound, reconcile, subscribeNotifications]);

  const load = useCallback(async (before, signal) => {
    const version = ++loadVersion.current;
    const startedAt = arrival.current;
    setLoading(true);
    try {
      const data = await api(`/api/notifications?filter=${filter}${before ? `&before=${before}` : ''}`,
        { token: auth.token, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(7000)]) : AbortSignal.timeout(7000) });
      if (!alive.current || version !== loadVersion.current) return;
      setHistory(previous => ({ ...data, notifications: before ? mergeNotifications(previous.notifications, data.notifications) : data.notifications }));
      if (filter === 'all' && !before) setRecent(previous => mergeNotifications(previous, data.notifications).slice(0, 30));
      setLive(previous => previous.filter(item => !data.notifications.some(row => row.eventId === item.eventId) &&
        (!item.id || (arrivals.current.get(item.eventId) ?? 0) > startedAt)));
      setError('');
    } catch (cause) {
      if (!alive.current || signal?.aborted || version !== loadVersion.current) return;
      if (cause.code === 'UNAUTHENTICATED') auth.clear?.();
      else setError('Chưa đồng bộ được thông báo. Chọn Thử lại hoặc kiểm tra kết nối.');
    } finally { if (alive.current && version === loadVersion.current) setLoading(false); }
  }, [auth.clear, auth.token, filter]);
  useEffect(() => {
    if (!connection.transportConnected) { setToasts([]); return; }
    const controller = new AbortController();
    void load(null, controller.signal);
    return () => { loadVersion.current += 1; controller.abort(); };
  }, [connection.transportConnected, connection.generation, load, refresh]);

  const markRead = useCallback(async (keys, explicit = false) => {
    const pending = [...new Set(keys)].filter(key => !reading.current.has(key) && !acknowledged.current.has(key));
    if (!pending.length) return;
    if (history.durable === false) {
      pending.forEach(key => acknowledged.current.add(key));
      setLive(items => items.map(item => pending.includes(item.eventId) ? { ...item, readAt: Date.now() } : item));
      return;
    }
    if (!connection.transportConnected) return;
    pending.forEach(key => reading.current.add(key));
    try {
      const result = await api('/api/notifications/read', { token: auth.token, method: 'POST', body: { eventIds: pending }, signal: AbortSignal.timeout(7000) });
      if (!alive.current) return;
      (explicit ? result.eventIds : pending).forEach(key => acknowledged.current.add(key));
      setLive(items => items.map(item => result.eventIds.includes(item.eventId) ? { ...item, readAt: Date.now() } : item));
      if (result.eventIds.length) reconcile();
    } catch { if (alive.current && explicit) setError('Chưa lưu được trạng thái đã đọc. Hãy thử lại.'); }
    finally { pending.forEach(key => reading.current.delete(key)); }
  }, [auth.token, connection.transportConnected, history.durable, reconcile]);

  const filteredLive = live.filter(item => filter === 'all' || (filter === 'unread' && !item.readAt));
  // Persisted events may already be counted by a fetch even when the current filter/page hides them.
  const transientUnread = live.filter(item => !item.id && !item.readAt);
  const unread = history.unread + transientUnread.length;
  const unreadConversation = (type, id) => Number(history.conversations.find(row => row.type === type && row.conversationId === id)?.unread ?? 0)
    + transientUnread.filter(item => item.type === type && item.data.conversationId === id).length;
  const dismiss = useCallback(key => setToasts(queue => queue.filter(item => item.eventId !== key)), []);
  const unreadMessages = history.conversations.reduce((sum, row) => sum + Number(row.unread), 0) + transientUnread.filter(item => item.data.conversationId).length;
  return { ...history, filter, setFilter, notifications: mergeNotifications(filteredLive, history.notifications), unread, unreadConversation, unreadMessages,
    recent,
    toasts, dismiss, markRead, loading, error, reconcile,
    more: () => load(history.nextBefore), preferences, updateAudio, enableAudio, audioStatus };
}
