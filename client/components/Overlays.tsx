'use client';
import { useEffect, useState } from 'react';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { isMafiaRole, type RoomView } from '../lib/types';
import { roleMeta } from '../lib/roles';
import PlayingCard from './PlayingCard';

export function AnnouncementOverlay() {
  const a = useGame((s) => s.announcement);
  useEffect(() => {
    if (!a) return;
    audio.sfx(a.tone);
    if (a.tone === 'death' && navigator.vibrate) navigator.vibrate([60, 40, 120]);
  }, [a]);
  if (!a) return null;
  return (
    <div className={`cinematic ${a.tone}`} key={a.id} role="alert" aria-live="assertive">
      <div className="cinematic-text">{a.text}</div>
      <div className="cinematic-rule" style={{ animationDuration: `${a.durationMs}ms` }} />
    </div>
  );
}

/** Brief "your turn" card when a phase begins that this player must act in. */
export function TurnPrompt({ view }: { view: RoomView }) {
  const announcing = useGame((s) => !!s.announcement);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const { me, status, isActing } = view;
  const key = `${status}:${view.round}`;

  let text: string | null = null;
  if (me.isAlive && isActing) {
    if (status === 'MAFIA_TURN' && isMafiaRole(me.role)) text = 'Choose a target';
    if (status === 'DETECTIVE_TURN') text = 'Investigate someone';
    if (status === 'DOCTOR_TURN') text = 'Protect someone';
  }
  if (me.isAlive && status === 'DAY') text = 'Cast your vote';

  useEffect(() => {
    if (!text) return;
    audio.sfx('turn');
    if (navigator.vibrate) navigator.vibrate(40);
    const id = setTimeout(() => setDismissed(key), 2400);
    return () => clearTimeout(id);
  }, [key, text]);

  if (!text || announcing || dismissed === key) return null;
  return (
    <div className="turn-prompt" aria-live="polite">
      <div className="panel">
        <span className="eyebrow">Your turn</span>
        <strong>{text}</strong>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useGame((s) => s.toasts);
  return (
    <div className="toast-wrap" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
    </div>
  );
}

/** Dramatic card flip that tells each player their secret role when a match begins. */
export function RoleReveal({ view }: { view: RoomView }) {
  const matchKey = `${view.code}:${view.me.role}`;
  const [closed, setClosed] = useState<string | null>(null);
  const [flipped, setFlipped] = useState<string | null>(null);
  const show = view.round === 1 && view.status === 'MAFIA_TURN' && !!view.me.role && closed !== matchKey;

  useEffect(() => {
    if (!show) return;
    audio.sfx('night');
    const f = setTimeout(() => { setFlipped(matchKey); audio.sfx('turn'); }, 700);
    const c = setTimeout(() => setClosed(matchKey), 5200);
    return () => { clearTimeout(f); clearTimeout(c); };
  }, [show, matchKey]);

  if (!show) return null;
  const m = roleMeta(view.me.role);
  return (
    <div className="reveal-overlay" onClick={() => setClosed(matchKey)} role="dialog" aria-label={`Your role: ${m.label}`}>
      <div>
        <p className="eyebrow">Your secret role</p>
        <PlayingCard name={view.me.name} role={flipped === matchKey ? view.me.role : null} large />
        <h2 style={{ color: m.color }}>You are the {m.label}</h2>
        <p>{m.desc}</p>
        <p style={{ fontSize: 12, marginTop: 14 }}>Tap to continue</p>
      </div>
    </div>
  );
}
