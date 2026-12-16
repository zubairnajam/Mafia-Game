'use client';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { Exit, SoundOff, SoundOn } from './Icons';
import SettingsButton, { useAudioSettings } from './Settings';

export function MuteButton() {
  const { muted } = useAudioSettings();
  return (
    <button
      className="icon-btn"
      aria-label={muted ? 'Turn music on' : 'Turn music off'}
      onClick={() => { audio.unlock(); audio.setMuted(!muted); }}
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
      <SettingsButton />
    </div>
  );
}
