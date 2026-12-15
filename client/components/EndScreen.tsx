'use client';
import { useGame } from '../store/gameStore';
import { avatarColor, initials, roleMeta } from '../lib/roles';
import { isMafiaRole, type RoomView } from '../lib/types';
import { audio } from '../lib/audio';

export default function EndScreen({ view }: { view: RoomView }) {
  const returnToLobby = useGame((s) => s.returnToLobby);
  const leaveRoom = useGame((s) => s.leaveRoom);
  const mafiaWon = view.winner === 'MAFIA';
  const iWon = mafiaWon === isMafiaRole(view.me.role);
  const isHost = view.hostId === view.me.id;
  const accent = mafiaWon ? '#ff5a4a' : '#7ff0b0';

  return (
    <main className="end">
      <div className="panel end-card">
        <p className="eyebrow">— Game over —</p>
        <h1 style={{ color: accent, textShadow: `0 0 40px ${accent}55` }}>
          {mafiaWon ? 'The Mafia Prevails' : 'The Town Survives'}
        </h1>
        <p style={{ color: 'var(--muted)', fontStyle: 'italic', fontFamily: 'var(--serif)', margin: 0 }}>
          {mafiaWon ? 'Darkness has consumed the town.' : 'Justice has been served.'}
        </p>
        <span className="result-pill" style={{ color: iWon ? '#7ff0b0' : '#ff5a4a' }}>{iWon ? 'Victory' : 'Defeated'}</span>

        <div className="reveal">
          {view.players.map((p, i) => {
            const m = roleMeta(p.role);
            return (
              <div key={p.id} className="reveal-row" style={{ animationDelay: `${300 + i * 80}ms` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span className="avatar" style={{ background: avatarColor(p.name), opacity: p.isAlive ? 1 : 0.5 }}>{initials(p.name)}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: p.isAlive ? 'none' : 'line-through', color: p.isAlive ? 'var(--cream)' : 'var(--muted)' }}>
                    {p.name}{p.id === view.me.id && <span style={{ color: 'var(--muted)' }}> (you)</span>}
                  </span>
                </div>
                <span className="role-pill" style={{ color: m.color }}>{m.glyph} {m.label}</span>
              </div>
            );
          })}
        </div>

        <div className="end-actions">
          {isHost ? (
            <button className="btn btn-primary" onClick={() => { audio.sfx('click'); returnToLobby(); }}>Play Again</button>
          ) : (
            <div className="waiting"><span className="pulse" /> Host can start a rematch</div>
          )}
          <button className="btn" onClick={() => { audio.sfx('click'); leaveRoom(); }}>Leave Room</button>
        </div>
      </div>
    </main>
  );
}
