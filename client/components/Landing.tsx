'use client';
import { useEffect, useState } from 'react';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { LinkedIn, Mark } from './Icons';

const NAME_KEY = 'mafia_player_name';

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
    <main className="landing">
      <form className="panel landing-card" onSubmit={submit} style={{ animation: 'rise .7s var(--ease) both' }}>
        <div className="logo">
          <Mark className="logo-mark" aria-hidden />
          <h1>MAFIA</h1>
          <p>A game of deception &amp; trust</p>
        </div>

        <div className="tabs" role="tablist" style={{ marginBottom: 18 }}>
          {(['create', 'join'] as const).map((t) => (
            <button
              key={t} type="button" role="tab" className="tab" aria-selected={tab === t}
              onClick={() => { setTab(t); audio.unlock(); audio.sfx('click'); }}
            >
              {t === 'create' ? 'Create Room' : 'Join Room'}
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gap: 14 }}>
          <div>
            <label className="label" htmlFor="name">Your alias</label>
            <input
              id="name" className="field" placeholder="e.g. Vito" autoComplete="nickname"
              maxLength={20} value={name} onChange={(e) => setName(e.target.value)} enterKeyHint="go"
            />
          </div>
          {tab === 'join' && (
            <div style={{ animation: 'rise .35s var(--ease) both' }}>
              <label className="label" htmlFor="code">Room code</label>
              <input
                id="code" className="field code" placeholder="····" maxLength={4}
                autoCapitalize="characters" autoComplete="off" spellCheck={false} inputMode="text"
                value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                enterKeyHint="go"
              />
            </div>
          )}
          <button className="btn btn-primary btn-block" type="submit" disabled={!canSubmit || conn !== 'online'}>
            {conn !== 'online' ? 'Connecting…' : busy ? 'One moment…' : tab === 'create' ? 'Open the Room' : 'Enter the Room'}
          </button>
        </div>

        <p className="hint">4 – 20 players · No account needed</p>

        <a className="credit" href="https://www.linkedin.com/in/zubair-najam" target="_blank" rel="noopener noreferrer">
          <LinkedIn /> Built by Zubair Najam
        </a>
      </form>
    </main>
  );
}
