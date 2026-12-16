'use client';
import { useRef } from 'react';
import { roleMeta } from '../lib/roles';

interface Props {
  name: string;
  role: string | null; // null = hidden → card back
  isMe?: boolean;
  dead?: boolean;
  away?: boolean;
  selectable?: boolean;
  selected?: boolean;
  votes?: number;
  index?: number;
  onClick?: () => void;
  large?: boolean;
  /** Live action overlay: mafia aiming, detective scanning, doctor guarding. */
  effect?: 'aim' | 'scan' | 'guard' | null;
  /** Detective's private finding about this player. */
  verdict?: 'mafia' | 'clear' | null;
}

export const Crosshair = () => (
  <svg viewBox="0 0 100 100" aria-hidden>
    <circle cx="50" cy="50" r="30" /><circle cx="50" cy="50" r="4" />
    <path d="M50 6v22M50 72v22M6 50h22M72 50h22" />
  </svg>
);

export const Magnifier = () => (
  <svg viewBox="0 0 100 100" aria-hidden>
    <circle cx="42" cy="42" r="24" fill="rgba(170,215,255,.25)" stroke="#e6f2ff" strokeWidth="7" />
    <path d="M60 60l22 22" stroke="#7a5230" strokeWidth="11" strokeLinecap="round" />
    <path d="M30 34a14 14 0 0 1 10-9" stroke="#fff" strokeWidth="4" fill="none" strokeLinecap="round" />
  </svg>
);

const ART: Record<string, string> = {
  MAFIA: '/cards/mafia.webp',
  GODFATHER: '/cards/mafia.webp',
  CIVILIAN: '/cards/civilian.webp',
  DOCTOR: '/cards/doctor.webp',
  DETECTIVE: '/cards/detective.webp',
};

const KIND: Record<string, string> = { GODFATHER: 'mafia', MAFIA: 'mafia', CIVILIAN: 'civilian', DOCTOR: 'doctor', DETECTIVE: 'detective' };

/** Role-specific living effects layered over the illustration. */
function Fx({ kind }: { kind: string }) {
  if (kind === 'mafia') return (<><i className="fx-smoke s1" /><i className="fx-smoke s2" /><i className="fx-smoke s3" /><i className="fx-ember" /></>);
  if (kind === 'civilian') return (<><i className="fx-lamp" /><i className="fx-steam s1" /><i className="fx-steam s2" /></>);
  if (kind === 'doctor') return (<><i className="fx-heal" /><svg className="fx-ecg" viewBox="0 0 100 20" preserveAspectRatio="none"><path d="M0 12h30l4-8 5 14 5-16 4 10h52" /></svg></>);
  if (kind === 'detective') return (<><i className="fx-glint" /><i className="fx-rain" /></>);
  return null;
}

/** A player as a vintage trading card: ornate back when the role is hidden, illustrated front when known. */
export default function PlayingCard({
  name, role, isMe, dead, away, selectable, selected, votes = 0, index = 0, onClick, large, effect, verdict,
}: Props) {
  const ref = useRef<HTMLButtonElement>(null);
  const m = roleMeta(role);
  const kind = (role && KIND[role]) || 'unknown';

  // Subtle 3D tilt that follows the pointer (desktop); touch devices get an idle sway instead.
  const onMove = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--tx', `${((e.clientY - r.top) / r.height - 0.5) * -10}deg`);
    ref.current.style.setProperty('--ty', `${((e.clientX - r.left) / r.width - 0.5) * 12}deg`);
  };
  const onLeave = () => {
    ref.current?.style.setProperty('--tx', '0deg');
    ref.current?.style.setProperty('--ty', '0deg');
  };

  return (
    <button
      ref={ref}
      type="button"
      className={[
        'pcard', `k-${kind}`, role && 'revealed', selectable && 'selectable', selected && 'selected',
        dead && 'dead', away && 'away', large && 'large',
      ].filter(Boolean).join(' ')}
      style={{ '--rc': m.color, animationDelay: `${index * 45}ms`, '--sway-delay': `${-index * 0.7}s` } as React.CSSProperties}
      onClick={selectable ? onClick : undefined}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      disabled={!selectable}
      aria-label={`${name}${isMe ? ' (you)' : ''}${role ? `, ${m.label}` : ''}${dead ? ', eliminated' : ''}`}
    >
      <span className="pcard-inner">
        {/* back */}
        <span className="pcard-face pcard-back">
          <span className="vframe">
            <span className="back-pattern" />
            <span className="back-emblem">
              <svg viewBox="0 0 64 64" aria-hidden><path d="M14 34c0-3 3-5 18-5s18 2 18 5l-3 2H17Z" /><path d="M20 30c1-9 5-15 12-15s11 6 12 15c-4-1-8-1.5-12-1.5S24 29 20 30Z" /><path d="M18 46l28-8M18 38l28 8" strokeWidth="4" stroke="currentColor" /></svg>
            </span>
            <span className="plaque name-plaque">{name}</span>
          </span>
        </span>
        {/* front */}
        <span className="pcard-face pcard-front">
          <span className="vframe">
            <span className="title-banner">{name}</span>
            <span className="art-window">
              {role && ART[role] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ART[role]} alt="" className="art-img" draggable={false} decoding="async" />
              )}
              <span className="fx"><Fx kind={kind} /></span>
              <span className="dust" />
            </span>
            <span className="plaque role-plaque">
              <span>{m.label}</span>
              <span className="plaque-glyph">{m.glyph}</span>
            </span>
          </span>
        </span>
      </span>
      {effect === 'aim' && !dead && <span className="act-fx fx-aim"><Crosshair /></span>}
      {effect === 'guard' && !dead && <span className="act-fx fx-guard" />}
      {effect === 'scan' && (
        <span className="act-fx fx-scan"><i className="scanline" /><span className="mag"><Magnifier /></span><b>Investigating…</b></span>
      )}
      {verdict && effect !== 'scan' && <span className={`inv-stamp ${verdict}`}>{verdict === 'mafia' ? 'Mafia' : 'Clear'}</span>}
      {isMe && <span className="you-tag">You</span>}
      {votes > 0 && <span className="vote-count">{votes}</span>}
      {selected && !dead && <span className="check">✓</span>}
      {away && !dead && <span className="away-tag">offline</span>}
      {dead && <span className="stamp">Eliminated</span>}
    </button>
  );
}
