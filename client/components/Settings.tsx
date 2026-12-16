'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { audio, type VolumeKind } from '../lib/audio';
import { avatarColor, initials } from '../lib/roles';
import { useGame } from '../store/gameStore';

export const NAME_KEY = 'mafia_player_name';
export const NAME_EVENT = 'mafia:name';

const subscribe = (fn: () => void) => audio.subscribe(fn);
const SERVER_SNAPSHOT = { master: 0.8, music: 0.7, sfx: 0.9, muted: false };
let cached = { ...SERVER_SNAPSHOT };
const snapshot = () => {
  const v = audio.volumes;
  if (cached.master !== v.master || cached.music !== v.music || cached.sfx !== v.sfx || cached.muted !== audio.muted) {
    cached = { ...v, muted: audio.muted };
  }
  return cached;
};

export function useAudioSettings() {
  return useSyncExternalStore(subscribe, snapshot, () => SERVER_SNAPSHOT);
}

const Gear = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
  </svg>
);

function Slider({ kind, label, value }: { kind: VolumeKind; label: string; value: number }) {
  const pct = Math.round(value * 100);
  return (
    <label className="vol-row">
      <span className="vol-label">{label}</span>
      <input
        type="range" min={0} max={100} step={1} value={pct}
        style={{ '--p': `${pct}%` } as React.CSSProperties}
        onChange={(e) => audio.setVolume(kind, Number(e.target.value) / 100)}
        onPointerUp={() => { audio.unlock(); audio.sfx(kind === 'music' ? 'turn' : 'click'); }}
        aria-label={`${label} volume`}
      />
      <span className="vol-val">{pct}</span>
    </label>
  );
}

const RULES: { title: string; body: string[] }[] = [
  {
    title: 'Getting started',
    body: [
      '4 to 20 players. Everyone gets a secret role at the start.',
      'There’s 1 Mafia member, 2 from 6 players and 3 from 12 players. Everyone else is on the town’s side.',
    ],
  },
  {
    title: 'Night',
    body: [
      'The Mafia pick someone to eliminate. If there’s more than one of them, they vote together.',
      'The Detective checks one player and finds out if they’re Mafia.',
      'The Doctor protects one player. If that’s who the Mafia went after, they survive.',
    ],
  },
  {
    title: 'Day',
    body: [
      'Everyone finds out what happened overnight, talks it over, then votes.',
      'The player with the most votes is out. If it’s a tie, nobody leaves.',
    ],
  },
  {
    title: 'Winning',
    body: [
      'The town wins when every Mafia member is out.',
      'The Mafia win once there are as many of them as there are town players.',
    ],
  },
];

function About() {
  const [open, setOpen] = useState(false);
  return (
    <div className="about">
      <button className="about-toggle" onClick={() => { audio.sfx('click'); setOpen(!open); }} aria-expanded={open}>
        <span>About &amp; how to play</span>
        <span className={`chev ${open ? 'up' : ''}`}>⌄</span>
      </button>
      {open && (
        <div className="about-body">
          <section>
            <h4>What is Mafia?</h4>
            <p>
              Mafia is a game of hidden roles. A few players are secretly in the Mafia and try to
              eliminate everyone else. The rest of the town has to figure out who they are and vote
              them out before it’s too late.
            </p>
          </section>
          {RULES.map((r) => (
            <section key={r.title}>
              <h4>{r.title}</h4>
              <ul>{r.body.map((line) => <li key={line}>{line}</li>)}</ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function SettingsPanel({ onClose }: { onClose: () => void }) {
  const v = useAudioSettings();
  const view = useGame((s) => s.view);
  const [name, setName] = useState(() => {
    try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
  });
  const shownName = view?.me.name ?? (name.trim() || 'Player');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const saveName = (n: string) => {
    setName(n);
    try { localStorage.setItem(NAME_KEY, n.trim()); } catch {}
    window.dispatchEvent(new CustomEvent(NAME_EVENT, { detail: n }));
  };

  return (
    <>
      <div className="sheet-backdrop settings-backdrop" onClick={onClose} />
      <div className="panel settings" role="dialog" aria-label="Settings">
        <div className="settings-head">
          <strong className="title-serif">Settings</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">✕</button>
        </div>

        <div className="profile">
          <span className="avatar" style={{ background: avatarColor(shownName), width: 52, height: 52, fontSize: 20 }}>{initials(shownName)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <span className="eyebrow">Player</span>
            {view ? (
              <p className="profile-name">{view.me.name}</p>
            ) : (
              <input className="field" value={name} maxLength={20} placeholder="Your name" onChange={(e) => saveName(e.target.value)} aria-label="Player name" />
            )}
          </div>
        </div>

        <div className="vol-group">
          <div className="vol-head">
            <span className="eyebrow">Music</span>
            <button
              className="switch" role="switch" aria-checked={!v.muted} aria-label="Music on"
              onClick={() => { audio.unlock(); audio.setMuted(!v.muted); }}
            />
          </div>
          <Slider kind="master" label="Master" value={v.master} />
          <Slider kind="music" label="Music" value={v.music} />
          <Slider kind="sfx" label="Effects" value={v.sfx} />
          <p className="hint" style={{ margin: 0, textAlign: 'left' }}>Sound effects stay on even when the music is off.</p>
        </div>

        <About />
      </div>
    </>
  );
}

export default function SettingsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="icon-btn" aria-label="Settings" onClick={() => { audio.unlock(); audio.sfx('click'); setOpen(true); }}>
        <Gear />
      </button>
      {open && <SettingsPanel onClose={() => setOpen(false)} />}
    </>
  );
}
