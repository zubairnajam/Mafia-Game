'use client';
import { useEffect, useState } from 'react';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { NIGHT, type RoomView, type SceneName } from '../lib/types';
import SceneBackdrop from '../components/SceneBackdrop';
import Landing from '../components/Landing';
import Lobby from '../components/Lobby';
import Game from '../components/Game';
import EndScreen from '../components/EndScreen';
import TopBar from '../components/TopBar';
import ChatDock from '../components/ChatDock';
import { AnnouncementOverlay, RoleReveal, Toasts, TurnPrompt } from '../components/Overlays';

/** Which live background + soundtrack fits the current moment. */
function sceneFor(view: RoomView | null): SceneName | null {
  if (!view || view.status === 'LOBBY') return 'menu';
  if (view.status === 'END') return view.winner === 'MAFIA' ? 'mafiaWin' : 'townWin';
  if (NIGHT.has(view.status)) return 'night';
  if (view.status === 'DAY') return 'day';
  return null; // RESOLVING keeps whatever scene we were in
}

function useScene(view: RoomView | null): SceneName {
  const [scene, setScene] = useState<SceneName>('menu');
  const next = sceneFor(view);
  if (next && next !== scene) setScene(next); // derived state, updated during render
  return next ?? scene;
}

export default function Home() {
  const connect = useGame((s) => s.connect);
  const view = useGame((s) => s.view);
  const resuming = useGame((s) => s.resuming);
  const announcement = useGame((s) => s.announcement);
  const scene = useScene(view);
  const flashKey = announcement?.tone === 'death' ? announcement.id : 0;

  useEffect(() => { connect(); }, [connect]);

  // Audio can only start after a user gesture (browser autoplay policy).
  useEffect(() => {
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => { audio.setScene(scene); }, [scene]);

  // Warm the card art cache as soon as the player is in a room, so the role reveal is instant.
  const inRoom = !!view;
  useEffect(() => {
    if (!inRoom) return;
    for (const r of ['mafia', 'civilian', 'doctor', 'detective']) new Image().src = `/cards/${r}.webp`;
  }, [inRoom]);

  let screen: React.ReactNode;
  if (!view) {
    screen = resuming
      ? <div className="boot"><div><div className="spinner" /><p className="title-serif" style={{ fontStyle: 'italic', color: 'var(--gold)' }}>Getting you back into your game…</p></div></div>
      : <Landing />;
  } else if (view.status === 'LOBBY') screen = <Lobby view={view} />;
  else if (view.status === 'END') screen = <EndScreen view={view} />;
  else screen = <Game view={view} />;

  return (
    <>
      <SceneBackdrop scene={scene} flashKey={flashKey} />
      <div className="app">
        <TopBar title={view && view.status !== 'LOBBY' ? <span className="eyebrow">Room {view.code}</span> : null} />
        {screen}
      </div>
      {view && view.status !== 'LOBBY' && view.status !== 'END' && <><TurnPrompt view={view} /><RoleReveal view={view} /></>}
      {view && <ChatDock view={view} />}
      <AnnouncementOverlay />
      <Toasts />
    </>
  );
}
