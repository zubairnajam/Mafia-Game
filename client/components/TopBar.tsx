'use client';
import { useEffect, useState } from 'react';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { Exit, SoundOff, SoundOn } from './Icons';

export function MuteButton() {
  const [muted, setMuted] = useState(false);
  // Saved preference is read after mount so the static HTML hydrates cleanly.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMuted(audio.muted), []);
  return (
    <button
      className="icon-btn"
      aria-label={muted ? 'Unmute sound' : 'Mute sound'}
      onClick={() => { audio.unlock(); audio.setMuted(!muted); setMuted(!muted); }}
    >
      {muted ? <SoundOff /> : <SoundOn />}
    </button>
  );
}

export default function TopBar({ title }: { title?: React.ReactNode }) {
  const conn = useGame((s) => s.conn);
  const view = useGame((s) => s.view);
  const leaveRoom = useGame((s) => s.leaveRoom);

  const leave = () => {
    const inGame = view && view.status !== 'LOBBY' && view.status !== 'END' && view.me.isAlive;
    const msg = inGame ? 'Leave the game? You will be removed from this match.' : 'Leave this room?';
    if (confirm(msg)) leaveRoom();
  };

  return (
    <div className="topbar">
      {view && (
        <button className="icon-btn" aria-label="Leave room" onClick={leave}><Exit /></button>
      )}
      <div className="spacer">{title}</div>
      {conn === 'offline' && <span className="conn-pill"><span className="pulse" style={{ background: 'var(--red)' }} /> Reconnecting…</span>}
      <MuteButton />
    </div>
  );
}
