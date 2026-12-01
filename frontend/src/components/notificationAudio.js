const tones = {
  order: [[523, 0, .18], [784, .20, .23]],
  message: [[587, 0, .21]],
  pending: [[440, 0, .18], [659, .20, .24]],
  done: [[659, 0, .13], [880, .15, .17]],
  warning: [[392, 0, .20], [330, .23, .23]],
};

export function loadAudioPreferences(storage, key) {
  try {
    const value = JSON.parse(storage?.getItem(key) || '{}');
    return { enabled: value.enabled === true, volume: Number.isFinite(value.volume) ? Math.min(1, Math.max(0, value.volume)) : .55 };
  } catch { return { enabled: false, volume: .55 }; }
}

export async function unlockNotificationAudio(context, timeoutMs = 1400) {
  let timer;
  try {
    const resumed = await Promise.race([
      context.resume().then(() => true),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
    return resumed && context.state === 'running';
  } catch { return false; }
  finally { clearTimeout(timer); }
}

export function playNotificationTone(context, category, volume) {
  if (!context || context.state !== 'running' || volume <= 0) return false;
  const now = context.currentTime + .025;
  for (const [frequency, delay, length] of tones[category] ?? tones.message) {
    const oscillator = context.createOscillator(), gain = context.createGain();
    const start = now + delay, end = start + length;
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(.0001, start);
    const peak = Math.max(.0002, Math.min(1, volume) * .34);
    gain.gain.linearRampToValueAtTime(peak, start + .025);
    gain.gain.setValueAtTime(peak, end - .055);
    gain.gain.exponentialRampToValueAtTime(.0001, end);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(start);
    oscillator.stop(end + .01);
  }
  return true;
}

export function createNotificationSoundGate() {
  const states = new Map();
  return (storage, key, eventId, now) => {
    let stored;
    try { stored = JSON.parse(storage?.getItem(key) || '{}'); } catch { /* Use this tab's claims. */ }
    const local = states.get(key);
    const previous = [...new Set([...(Array.isArray(stored?.ids) ? stored.ids : []), ...(local?.ids ?? [])])];
    if (previous.includes(eventId)) return false;
    const at = Math.max(0, ...[local?.at, stored?.at].filter(value => Number.isFinite(value) && value <= now));
    const permitted = !at || now - at >= 1400;
    const next = { at: permitted ? now : at, ids: [...previous, eventId].slice(-100) };
    states.set(key, next);
    try { storage?.setItem(key, JSON.stringify(next)); } catch { /* Keep same-tab deduplication. */ }
    return permitted;
  };
}

export function coordinateNotificationSound({ locks, key, play, visible, signal }) {
  if (signal.aborted) return Promise.resolve();
  if (visible) return withLock();
  return new Promise(resolve => {
    const cancel = () => { clearTimeout(timer); resolve(); };
    // Give an active tab first refusal without silencing a site used only in the background.
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      void withLock().then(resolve, resolve);
    }, 250);
    signal.addEventListener('abort', cancel, { once: true });
  });

  async function withLock() {
    if (signal.aborted) return;
    if (locks?.request) {
      try { await locks.request(key, { signal }, play); }
      catch { if (!signal.aborted) play(); }
    } else play();
  }
}

export function availableAudioContext(ref, Audio) {
  if (!ref.current || ref.current.state === 'closed') ref.current = new Audio();
  return ref.current;
}

export function audioStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch { return null; }
}
