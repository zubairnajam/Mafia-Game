'use client';
import { useEffect, useRef } from 'react';
import type { SceneName } from '../lib/types';
import { SceneRenderer, detectQuality } from '../lib/sceneRenderer';

interface Props {
  scene: SceneName;
  /** Change this value to trigger a full-screen flash in `flashColor`. */
  flashKey?: number;
  flashColor?: string;
}

export default function SceneBackdrop({ scene, flashKey, flashColor = 'rgb(200,20,20)' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<SceneRenderer | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const quality = detectQuality();
    if (quality === 'low') document.documentElement.classList.add('low-fx');

    let r: SceneRenderer;
    try {
      r = new SceneRenderer(canvas, quality, reduced);
    } catch {
      return; // no canvas support: CSS fallback gradient stays visible
    }
    r.onDowngrade = () => document.documentElement.classList.add('low-fx');
    rendererRef.current = r;
    r.setScene(scene);
    r.start();

    let resizeT: ReturnType<typeof setTimeout>;
    const onResize = () => { clearTimeout(resizeT); resizeT = setTimeout(() => r.resize(), 150); };
    const onVis = () => (document.hidden ? r.stop() : r.start());
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      r.stop();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
      rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { rendererRef.current?.setScene(scene); }, [scene]);
  useEffect(() => { if (flashKey) rendererRef.current?.flash(flashColor); }, [flashKey, flashColor]);

  return (
    <>
      <div className="scene-fallback" aria-hidden />
      <canvas ref={canvasRef} className="scene-canvas" aria-hidden />
      <div className="vignette" aria-hidden />
    </>
  );
}
