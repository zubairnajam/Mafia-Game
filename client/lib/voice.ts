/**
 * Voice messages: record a short, heavily compressed clip and play clips one at a time.
 * Nothing here runs until someone taps the mic or a play button, and the browser's own
 * (off-main-thread) encoder and decoder do the work, so the game stays smooth.
 */
import { audio } from './audio';

export const MAX_SECONDS = 30;
const MAX_BYTES = 230 * 1024; // the server accepts 256 KB
const MAX_CACHED = 12;

export interface Clip { data: Blob; mime: string; duration: number; nonce: string }

export const canRecord = () =>
  typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

// Opus gives the smallest files; Safari versions without it record AAC in MP4.
const pickMime = () =>
  ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));

// ── recording ───────────────────────────────────────────────────────────────

let recording = false;

/** Starts straight away. `onDone` fires once, after stop() or when the limit is reached. */
export function record(on: { start: () => void; done: (clip: Clip) => void; error: (message: string) => void }) {
  let stream: MediaStream | null = null;
  let rec: MediaRecorder | null = null;
  let limit: ReturnType<typeof setTimeout> | undefined;
  let cancelled = false;

  const release = () => {
    clearTimeout(limit);
    stream?.getTracks().forEach((t) => t.stop()); // turns the phone's mic indicator off
    stream = null;
    recording = false;
    audio.setDuck(1);
    audio.unlock(); // iOS pauses other audio while the mic is open
  };
  const stop = () => { if (rec && rec.state !== 'inactive') rec.stop(); };

  (async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      stream = s;
      if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
      stopVoice();
      recording = true;
      audio.setDuck(0); // keep the soundtrack out of the recording
      const r = (rec = new MediaRecorder(s, { mimeType: pickMime(), audioBitsPerSecond: 24_000 }));
      const chunks: Blob[] = [];
      let size = 0;
      let startedAt = performance.now();
      r.onstart = () => { startedAt = performance.now(); on.start(); };
      r.ondataavailable = (e) => {
        if (!e.data.size) return;
        chunks.push(e.data);
        size += e.data.size;
        if (size > MAX_BYTES * 0.85) stop(); // some browsers ignore the bitrate we ask for
      };
      r.onerror = () => { cancelled = true; release(); on.error('Recording stopped unexpectedly. Please try again.'); };
      r.onstop = () => {
        const seconds = (performance.now() - startedAt) / 1000;
        release();
        if (cancelled) return;
        const mime = r.mimeType || 'audio/webm';
        const data = new Blob(chunks, { type: mime });
        if (seconds < 0.7 || !data.size) { on.error('That was too short. Record for at least a second.'); return; }
        if (data.size > MAX_BYTES) { on.error('That recording is too long. Try a shorter one.'); return; }
        on.done({ data, mime, duration: Math.min(MAX_SECONDS, Math.max(1, Math.round(seconds))), nonce: `${Date.now()}-${Math.random()}` });
      };
      r.start(1000);
      limit = setTimeout(stop, MAX_SECONDS * 1000);
    } catch (err) {
      release();
      if (cancelled) return;
      const name = (err as DOMException)?.name;
      on.error(
        name === 'NotAllowedError' ? 'The microphone is blocked. Allow it in your browser settings to send voice messages.'
          : name === 'NotFoundError' ? 'No microphone was found on this device.'
            : 'The microphone could not be started. Another app may be using it.',
      );
    }
  })();

  return {
    stop,
    cancel: () => {
      cancelled = true;
      if (rec && rec.state !== 'inactive') rec.stop();
      else if (stream) release();
    },
  };
}

// ── playback: one clip at a time ────────────────────────────────────────────

type Playback = { id: string; state: 'loading' | 'playing' } | null;
type Fetched = { mime?: string; data?: ArrayBuffer; error?: string };

let now: Playback = null;
let el: HTMLAudioElement | null = null;
let request = 0; // ignores a slow download if another clip was tapped meanwhile
const cache = new Map<string, string>(); // clip id -> object URL
const listeners = new Set<() => void>();
const set = (p: Playback) => { now = p; listeners.forEach((f) => f()); };

export const subscribeVoice = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const voiceState = (id: string) => (now?.id === id ? now.state : 'idle');

// Started inside the tap itself, so phones let the real clip play once it has downloaded.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

export function stopVoice() {
  request++;
  if (el) { el.onended = null; el.onerror = null; el.pause(); }
  if (now) set(null);
  if (!recording) audio.setDuck(1);
}

/** Returns a message to show if the clip could not be played. */
export async function playVoice(id: string, fetchClip: (id: string) => Promise<Fetched>): Promise<string | null> {
  if (recording) return null;
  stopVoice();
  const mine = request;
  el ??= new Audio();
  set({ id, state: 'loading' });

  let url = cache.get(id);
  if (!url) {
    el.src = SILENCE;
    el.play().catch(() => {});
    const res = await fetchClip(id);
    if (res.data) {
      url = URL.createObjectURL(new Blob([res.data], { type: res.mime }));
      cache.set(id, url);
      if (cache.size > MAX_CACHED) {
        const [oldest, oldUrl] = cache.entries().next().value!;
        cache.delete(oldest);
        URL.revokeObjectURL(oldUrl);
      }
    }
    if (mine !== request) return null;
    if (!url) { stopVoice(); return res.error ?? 'This voice message could not be loaded.'; }
  }

  el.src = url;
  el.volume = Math.min(1, audio.volumes.master ** 2 * 1.2);
  el.onended = stopVoice;
  audio.setDuck(0.12);
  try {
    await el.play();
    if (mine === request) set({ id, state: 'playing' });
    return null;
  } catch {
    if (mine !== request) return null;
    stopVoice();
    return 'This browser can’t play that voice message. Updating it should help.';
  }
}
