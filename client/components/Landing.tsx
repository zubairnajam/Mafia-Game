'use client';
import { useEffect, useState } from 'react';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { LinkedIn, Mark } from './Icons';
import PlayingCard from './PlayingCard';
import { NAME_EVENT, NAME_KEY } from './Settings';


export default function Landing() {
  const createRoom = useGame((s) => s.createRoom);
  const joinRoom = useGame((s) => s.joinRoom);
  const conn = useGame((s) => s.conn);

  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Browser-only storage/URL are read after mount so the static HTML hydrates cleanly.
    /* eslint-disable react-hooks/set-state-in-effect */
    try {
      setName(localStorage.getItem(NAME_KEY) || '');
      // Invite links: https://your.app/?room=ABCD
      const room = new URLSearchParams(location.search).get('room');
      if (room) { setTab('join'); setCode(room.toUpperCase().slice(0, 4)); }
    } catch {}
    /* eslint-enable react-hooks/set-state-in-effect */
    // Keep in sync with the name edited in Settings.
    const onName = (e: Event) => setName((e as CustomEvent<string>).detail);
    window.addEventListener(NAME_EVENT, onName);
    return () => window.removeEventListener(NAME_EVENT, onName);
  }, []);

  const canSubmit = name.trim().length > 0 && (tab === 'create' || code.length === 4) && !busy;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSubmit) return;
    audio.unlock();
    audio.sfx('click');
    try { localStorage.setItem(NAME_KEY, name.trim()); } catch {}
    setBusy(true);
    if (tab === 'create') await createRoom(name.trim());
    else await joinRoom(code, name.trim());
    setBusy(false);
  };

  return (
    <main className="menu">
      {/* Character cards flanking the title, like a game's main menu */}
      <div className="menu-side left" aria-hidden>
        <div className="hero-card back-row" style={{ '--d': '0.15s' } as React.CSSProperties}><PlayingCard name="The Civilian" role="CIVILIAN" large /></div>
        <div className="hero-card front-row" style={{ '--d': '0s' } as React.CSSProperties}><PlayingCard name="The Mafia" role="MAFIA" large /></div>
      </div>

      <div className="menu-center">
        <div className="sign" aria-label="Mafia">
          <span className="chain l" /><span className="chain r" />
          <div className="sign-board">
            <Mark className="sign-mark" aria-hidden />
            <h1>MAFIA</h1>
            <p>Trust no one</p>
          </div>
        </div>

        <form className="panel menu-form" onSubmit={submit}>
          <div className="tabs" role="tablist">
            {(['create', 'join'] as const).map((t) => (
              <button
                key={t} type="button" role="tab" className="tab" aria-selected={tab === t}
                onClick={() => { setTab(t); audio.unlock(); audio.sfx('click'); }}
              >
                {t === 'create' ? 'Create Room' : 'Join Room'}
              </button>
            ))}
          </div>
          <input
            id="name" className="field" placeholder="Your name" aria-label="Your name" autoComplete="nickname"
            maxLength={20} value={name} onChange={(e) => setName(e.target.value)} enterKeyHint="go"
          />
          {tab === 'join' && (
            <input
              id="code" className="field code" placeholder="CODE" aria-label="Room code" maxLength={4}
              autoCapitalize="characters" autoComplete="off" spellCheck={false} inputMode="text"
              value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              enterKeyHint="go" style={{ animation: 'rise .35s var(--ease) both' }}
            />
          )}
          <button className="play-btn" type="submit" disabled={!canSubmit || conn !== 'online'}>
            {conn !== 'online' ? 'Connecting…' : busy ? 'One moment…' : tab === 'create' ? 'Play' : 'Join'}
          </button>
          <p className="hint" style={{ margin: 0 }}>4 – 20 players · No account needed</p>
        </form>

        <a className="credit" href="https://www.linkedin.com/in/zubair-najam" target="_blank" rel="noopener noreferrer">
          <LinkedIn /> Built by Zubair Najam
        </a>
      </div>

      <div className="menu-side right" aria-hidden>
        <div className="hero-card back-row" style={{ '--d': '0.3s' } as React.CSSProperties}><PlayingCard name="The Doctor" role="DOCTOR" large /></div>
        <div className="hero-card front-row" style={{ '--d': '0.45s' } as React.CSSProperties}><PlayingCard name="The Detective" role="DETECTIVE" large /></div>
      </div>
    </main>
  );
}
