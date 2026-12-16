'use client';
import { useEffect, useState } from 'react';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { isMafiaRole, type RoomView } from '../lib/types';
import { roleMeta } from '../lib/roles';
import PlayingCard, { Crosshair } from './PlayingCard';

/** The cinematic moment on the affected player's card: gunshot, shield save or verdict stamp. */
function ActionStage({ effect, name }: { effect: 'kill' | 'save' | 'verdict'; name: string }) {
  return (
    <div className={`stage stage-${effect}`} aria-hidden>
      <div className="stage-card">
        <PlayingCard name={name} role={null} large />
        {effect !== 'verdict' && <span className="stage-aim"><Crosshair /></span>}
        {effect === 'kill' && (
          <>
            <span className="stage-gun">
              <svg viewBox="0 0 120 60">
                <path d="M6 14h78l6-6h10v10h14v10H62l-4 6H40l-6 22H14l6-26H6Z" fill="#1b1713" stroke="#c9b48c" strokeWidth="2" />
                <rect x="24" y="16" width="50" height="4" fill="#3a332b" />
                <circle cx="48" cy="30" r="3" fill="#c9b48c" />
              </svg>
            </span>
            <span className="stage-flash" />
            <span className="stage-hole h1" /><span className="stage-hole h2" />
            <span className="stage-splat" />
          </>
        )}
        {effect === 'save' && (
          <>
            <span className="stage-shield" />
            <span className="stage-plus p1">+</span><span className="stage-plus p2">+</span><span className="stage-plus p3">+</span>
          </>
        )}
        {effect === 'verdict' && <span className="stage-stamp">Voted out</span>}
      </div>
    </div>
  );
}

export function AnnouncementOverlay() {
  const a = useGame((s) => s.announcement);
  useEffect(() => {
    if (!a) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (a.effect === 'kill') {
      timers.push(setTimeout(() => {
        audio.sfx('gunshot');
        if (navigator.vibrate) navigator.vibrate([80, 40, 160]);
      }, 1150));
      timers.push(setTimeout(() => audio.sfx('death'), 1500));
    } else if (a.effect === 'save') {
      audio.sfx('tension');
      timers.push(setTimeout(() => audio.sfx('shield'), 1000));
    } else {
      audio.sfx(a.tone);
    }
    return () => timers.forEach(clearTimeout);
  }, [a]);
  if (!a) return null;
  return (
    <div className={`cinematic ${a.tone}`} key={a.id} role="alert" aria-live="assertive">
      {a.effect && (a.target || a.effect === 'save') && <ActionStage effect={a.effect} name={a.target?.name ?? '???'} />}
      <div className="cinematic-text" style={a.effect ? { animationDelay: a.effect === 'verdict' ? '0.4s' : '1.3s' } : undefined}>{a.text}</div>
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
