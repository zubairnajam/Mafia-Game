'use client';
import { useGame } from '../store/gameStore';
import { avatarColor, initials, roleMeta } from '../lib/roles';
import { audio } from '../lib/audio';
import { Copy } from './Icons';
import type { RoomView } from '../lib/types';

export default function Lobby({ view }: { view: RoomView }) {
  const startGame = useGame((s) => s.startGame);
  const updateSettings = useGame((s) => s.updateSettings);
  const toast = useGame((s) => s.toast);
  const removeOffline = useGame((s) => s.removeOffline);
  const isHost = view.hostId === view.me.id;
  const connected = view.players.filter((p) => p.connected).length;
  const enough = connected >= view.minPlayers;
  const total = view.players.length;
  const mafiaCount = total >= 12 ? 3 : total > 5 ? 2 : 1; // mirrors server Room.mafiaCountFor

  const share = async () => {
    audio.sfx('click');
    const url = `${location.origin}${location.pathname}?room=${view.code}`;
    const text = `Join my Mafia game! Code: ${view.code}`;
    try {
      if (navigator.share) { await navigator.share({ title: 'Mafia', text, url }); return; }
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast('Invite link copied!', 'good');
    } catch {}
  };

  const toggle = (key: 'hasDoctor' | 'hasDetective') => {
    audio.sfx('click');
    updateSettings({ [key]: !view.settings[key] });
  };

  return (
    <main className="lobby">
      <section style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
        <div className="panel">
          <p className="eyebrow">Room code</p>
          <div className="room-code">
            <span className="code">{view.code}</span>
            <button className="btn" onClick={share} aria-label="Share invite"><Copy width={16} /> Invite</button>
          </div>
          <p style={{ color: 'var(--muted)', fontSize: 13, margin: '6px 0 0' }}>Share this code with your crew.</p>
        </div>

        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="title-serif" style={{ fontSize: 18 }}>Players</span>
            <span className="badge">{view.players.length} / {view.maxPlayers}</span>
          </div>
          <ul className="player-list">
            {view.players.map((p, i) => (
              <li key={p.id} className="player-row" style={{ animationDelay: `${i * 40}ms` }}>
                <span className="avatar" style={{ background: avatarColor(p.name) }}>{initials(p.name)}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.name}
                  {p.id === view.me.id && <span style={{ color: 'var(--muted)', fontSize: 13 }}> · you</span>}
                </span>
                {p.id === view.hostId && <span className="badge">Host</span>}
                {!p.connected && <span className="offline-note">Offline</span>}
                {!p.connected && isHost && (
                  <button className="link-btn" onClick={() => removeOffline(p.id)} aria-label={`Remove ${p.name}`}>Remove</button>
                )}
                <span className={`dot ${p.connected ? '' : 'off'}`} title={p.connected ? 'Online' : 'Offline'} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
        <div className="panel">
          <h2 className="title-serif" style={{ fontSize: 26, fontStyle: 'italic', margin: '0 0 8px' }}>The Night Awaits</h2>
          <p style={{ color: 'var(--muted)', margin: '0 0 18px', fontSize: 14 }}>
            Roles are dealt in secret. The Mafia know each other. The town must root them out before it&apos;s too late.
          </p>
          {isHost ? (
            <>
              <button
                className="btn btn-primary btn-block"
                disabled={!enough}
                onClick={() => { audio.unlock(); audio.sfx('click'); startGame(); }}
              >
                Begin the Game
              </button>
              {!enough && (
                <p className="hint" style={{ marginTop: 10 }}>
                  Need {view.minPlayers - connected} more player{view.minPlayers - connected === 1 ? '' : 's'}
                </p>
              )}
            </>
          ) : (
            <div className="waiting"><span className="pulse" /> Waiting for the host to start…</div>
          )}
        </div>

        <div className="panel">
          <p className="eyebrow" style={{ margin: 0 }}>Roles this game</p>
          <div className="role-legend">
            {[
              ['MAFIA', `×${mafiaCount}`],
              ...(view.settings.hasDetective ? [['DETECTIVE', '']] : []),
              ...(view.settings.hasDoctor ? [['DOCTOR', '']] : []),
              ['CIVILIAN', ''],
            ].map(([role, count]) => {
              const m = roleMeta(role);
              return (
                <div key={role}>
                  <span style={{ color: m.color, textAlign: 'center' }}>{m.glyph}</span>
                  <strong style={{ fontWeight: 600 }}>{m.label} {count}</strong>
                  <span>{m.desc}</span>
                </div>
              );
            })}
          </div>
          <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 4 }}>
            {([['hasDetective', 'Detective'], ['hasDoctor', 'Doctor']] as const).map(([key, label]) => (
              <div className="toggle-row" key={key}>
                <span>Include {label}</span>
                <button
                  className="switch" role="switch" aria-checked={view.settings[key]} aria-label={`Include ${label}`}
                  disabled={!isHost} onClick={() => toggle(key)}
                />
              </div>
            ))}
            {!isHost && <p className="hint" style={{ marginTop: 6 }}>Only the host can change roles.</p>}
          </div>
        </div>
      </section>
    </main>
  );
}
