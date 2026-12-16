'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useGame } from '../store/gameStore';
import { MAX_SECONDS, playVoice, record, stopVoice, subscribeVoice, voiceState, type Clip } from '../lib/voice';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export const MicIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor" /><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5v3" />
  </svg>
);
export const SendIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M3 20.5v-6.2L13 12 3 9.7V3.5L22 12Z" /></svg>
);

/** A voice message inside a chat bubble. The audio is only downloaded on the first tap. */
export function VoiceNote({ id, duration, from }: { id: string; duration: number; from: string }) {
  const state = useSyncExternalStore(subscribeVoice, () => voiceState(id), () => 'idle' as const);
  const getVoice = useGame((s) => s.getVoice);
  const toast = useGame((s) => s.toast);

  const toggle = async () => {
    if (state !== 'idle') { stopVoice(); return; }
    const problem = await playVoice(id, getVoice);
    if (problem) toast(problem, 'bad');
  };

  return (
    <button type="button" className={`vn ${state}`} onClick={toggle} aria-label={`${state === 'idle' ? 'Play' : 'Stop'} voice message from ${from}, ${duration} seconds`}>
      <span className="vn-btn" aria-hidden>
        {state === 'loading' ? <i className="vn-spin" /> : (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">{state === 'playing' ? <path d="M3 3h10v10H3z" /> : <path d="M4 2v12l10-6z" />}</svg>
        )}
      </span>
      {/* CSS moves the bar, so playing a clip causes no re-renders */}
      <span className="vn-bar" aria-hidden><i style={{ animationDuration: `${duration}s` }} /></span>
      <span className="vn-time">{clock(duration)}</span>
    </button>
  );
}

/** Replaces the text box while recording: bin on the left, timer, send on the right. */
export function VoiceRecorder({ onClose }: { onClose: () => void }) {
  const sendVoice = useGame((s) => s.sendVoice);
  const toast = useGame((s) => s.toast);
  const [phase, setPhase] = useState<'asking' | 'recording' | 'ready' | 'sending'>('asking');
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<ReturnType<typeof record> | null>(null);
  const clip = useRef<Clip | null>(null);
  const sendWhenDone = useRef(false);
  const alive = useRef(true);

  const send = async (c: Clip) => {
    setPhase('sending');
    const res = await sendVoice(c);
    if (!alive.current) return;
    if (res.error) setPhase('ready'); // keep the recording so they can try again
    else onClose();
  };
  // The recorder outlives individual renders, so it calls the latest handlers through a ref.
  const handlers = useRef({ send, onClose, toast });
  useEffect(() => { handlers.current = { send, onClose, toast }; });

  useEffect(() => {
    alive.current = true;
    const r = record({
      start: () => setPhase('recording'),
      done: (c) => {
        clip.current = c;
        setSeconds(c.duration);
        if (sendWhenDone.current) handlers.current.send(c);
        else setPhase('ready'); // reached the time limit
      },
      error: (message) => { handlers.current.toast(message, 'bad'); handlers.current.onClose(); },
    });
    recorder.current = r;
    return () => { alive.current = false; r.cancel(); };
  }, []);

  useEffect(() => {
    if (phase !== 'recording') return;
    const from = performance.now();
    const t = setInterval(() => setSeconds(Math.min(MAX_SECONDS, Math.floor((performance.now() - from) / 1000))), 250);
    return () => clearInterval(t);
  }, [phase]);

  const submit = () => {
    if (clip.current) { send(clip.current); return; }
    sendWhenDone.current = true;
    recorder.current?.stop();
  };

  return (
    <div className="cp-form vr">
      <button type="button" className="vr-bin" onClick={onClose} disabled={phase === 'sending'} aria-label="Delete recording">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5" /></svg>
      </button>
      <div className="vr-status" role="status">
        {phase === 'recording' && <i className="vr-dot" aria-hidden />}
        <span>{phase === 'asking' ? 'Starting microphone…' : phase === 'recording' ? 'Recording' : phase === 'ready' ? 'Ready to send' : 'Sending…'}</span>
        {phase !== 'asking' && <b aria-hidden>{clock(seconds)}{phase === 'recording' && <small> / {clock(MAX_SECONDS)}</small>}</b>}
      </div>
      <button type="button" className="cp-send" onClick={submit} disabled={phase === 'asking' || phase === 'sending'} aria-label="Send voice message"><SendIcon /></button>
    </div>
  );
}
