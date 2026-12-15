/**
 * Live animated backdrop drawn on a single <canvas> — the "live video" feel
 * with zero downloads. Five scenes, cross-faded:
 *   menu     — noir dusk city, drizzle, searchlight
 *   night    — moonlit storm, rain, fog, distant lightning
 *   day      — golden afternoon, clouds, drifting dust
 *   mafiaWin — blood moon, red lightning storm
 *   townWin  — sunrise with rotating rays and rising embers
 *
 * Performance strategy (runs smoothly on low-end Android):
 *  - Adaptive quality tier: fewer particles, DPR 1 and 30 fps on weak devices
 *  - All particles of a kind drawn in ONE path (one stroke/fill call)
 *  - Fog/cloud blobs are pre-rendered sprites (drawImage is cheap; gradients are not)
 *  - Pauses when the tab is hidden; static single frame for reduced-motion users
 */
import type { SceneName } from './types';

export type Quality = 'high' | 'low';

type RGB = [number, number, number];
interface Palette { top: RGB; mid: RGB; bottom: RGB }

const PALETTES: Record<SceneName, Palette> = {
  menu: { top: [9, 8, 18], mid: [28, 18, 30], bottom: [52, 30, 24] },
  night: { top: [3, 5, 14], mid: [9, 16, 36], bottom: [18, 26, 44] },
  day: { top: [34, 52, 78], mid: [120, 98, 76], bottom: [206, 140, 78] },
  mafiaWin: { top: [8, 0, 4], mid: [40, 2, 10], bottom: [70, 6, 10] },
  townWin: { top: [10, 24, 44], mid: [70, 72, 92], bottom: [232, 168, 96] },
};

const rgb = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

/** Deterministic PRNG so the skyline is identical across resizes. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Building { x: number; w: number; h: number; antenna: number }
interface Win { x: number; y: number; w: number; h: number; phase: number; speed: number; lit: number }
interface Drop { x: number; y: number; len: number; v: number }
interface Mote { x: number; y: number; r: number; vx: number; vy: number; phase: number }
interface Star { x: number; y: number; r: number; phase: number }

export class SceneRenderer {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private time = 0;
  private running = false;

  private from: SceneName = 'menu';
  private to: SceneName = 'menu';
  private mix = 1; // 0 → showing `from`, 1 → showing `to`

  private far: Building[] = [];
  private near: Building[] = [];
  private windows: Win[] = [];
  private rain: Drop[] = [];
  private motes: Mote[] = [];
  private stars: Star[] = [];
  private sprites = new Map<string, HTMLCanvasElement>();

  private lightning = { until: 0, next: 4, bolt: [] as [number, number][], color: 'rgba(220,230,255,' };
  private flashColor: string | null = null;
  private flashUntil = 0;

  constructor(private canvas: HTMLCanvasElement, private quality: Quality, private reducedMotion: boolean) {
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('2D canvas unsupported');
    this.ctx = ctx;
    this.resize();
  }

  // ── public API ───────────────────────────────────────────────────────────

  setScene(name: SceneName) {
    if (name === this.to) return;
    this.from = this.mix < 0.5 ? this.from : this.to;
    this.to = name;
    this.mix = this.reducedMotion ? 1 : 0;
    if (this.reducedMotion) this.renderStatic();
  }

  /** Screen-wide colored flash (e.g. red on a death). */
  flash(color: string) {
    if (this.reducedMotion) return;
    this.flashColor = color;
    this.flashUntil = this.time + 0.9;
  }

  start() {
    if (this.reducedMotion) { this.renderStatic(); return; }
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const frameBudget = this.quality === 'low' ? 1000 / 31 : 0;
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const elapsed = now - this.last;
      if (elapsed < frameBudget) return;
      const dt = Math.min(elapsed / 1000, 0.1);
      this.last = now;
      this.watchPerformance(elapsed);
      this.step(dt);
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** If a "high" device can't hold ~40fps for a few seconds, drop to "low" automatically. */
  private perf = { frames: 0, total: 0 };
  private watchPerformance(elapsedMs: number) {
    if (this.quality !== 'high' || elapsedMs > 500) return; // ignore tab-switch gaps
    this.perf.frames++;
    this.perf.total += elapsedMs;
    if (this.perf.frames < 180) return;
    const avg = this.perf.total / this.perf.frames;
    this.perf = { frames: 0, total: 0 };
    if (avg > 25) {
      this.quality = 'low';
      this.onDowngrade?.();
      this.resize();
      this.stop();
      this.start();
    }
  }
  onDowngrade?: () => void;

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  resize() {
    const maxDpr = this.quality === 'high' ? 1.75 : 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.build();
    if (this.reducedMotion) this.renderStatic();
  }

  // ── setup ────────────────────────────────────────────────────────────────

  private build() {
    const { w, h } = this;
    const rnd = mulberry32(1337);
    const scale = Math.max(0.7, Math.min(1.4, w / 1200));
    const layer = (minH: number, maxH: number, minW: number, maxW: number) => {
      const out: Building[] = [];
      let x = -20;
      while (x < w + 20) {
        const bw = (minW + rnd() * (maxW - minW)) * scale;
        out.push({ x, w: bw, h: h * (minH + rnd() * (maxH - minH)), antenna: rnd() < 0.18 ? 10 + rnd() * 30 : 0 });
        x += bw + rnd() * 6;
      }
      return out;
    };
    this.far = layer(0.2, 0.42, 40, 90);
    this.near = layer(0.1, 0.3, 50, 120);

    // Lit windows on the near layer
    const density = this.quality === 'high' ? 1 : 0.5;
    this.windows = [];
    for (const b of this.near) {
      const top = h - b.h;
      const cols = Math.max(1, Math.floor(b.w / 14));
      const rows = Math.floor(b.h / 18);
      for (let r = 1; r < rows; r++) for (let c = 0; c < cols; c++) {
        if (rnd() > 0.22 * density) continue;
        this.windows.push({
          x: b.x + 6 + c * ((b.w - 10) / cols), y: top + r * 18,
          w: 5 * scale, h: 7 * scale, phase: rnd() * 6.28, speed: 0.2 + rnd() * 1.5, lit: rnd(),
        });
      }
    }

    const area = (w * h) / (1280 * 720);
    const q = this.quality === 'high' ? 1 : 0.4;
    this.rain = Array.from({ length: Math.round(220 * area * q) + 30 }, () => this.newDrop(true));
    this.motes = Array.from({ length: Math.round(70 * area * q) + 12 }, () => ({
      x: Math.random() * w, y: Math.random() * h, r: 0.6 + Math.random() * 2,
      vx: (Math.random() - 0.5) * 8, vy: -4 - Math.random() * 14, phase: Math.random() * 6.28,
    }));
    this.stars = Array.from({ length: Math.round(130 * area * q) + 20 }, () => ({
      x: Math.random() * w, y: Math.random() * h * 0.55, r: Math.random() < 0.1 ? 1.4 : 0.8, phase: Math.random() * 6.28,
    }));
  }

  private newDrop(anywhere = false): Drop {
    return {
      x: Math.random() * (this.w + 200) - 100,
      y: anywhere ? Math.random() * this.h : -20 - Math.random() * 100,
      len: 10 + Math.random() * 18,
      v: 700 + Math.random() * 500,
    };
  }

  private sprite(color: string): HTMLCanvasElement {
    let s = this.sprites.get(color);
    if (s) return s;
    s = document.createElement('canvas');
    s.width = s.height = 128;
    const g = s.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, color.replace('ALPHA', '1'));
    grad.addColorStop(0.5, color.replace('ALPHA', '0.4'));
    grad.addColorStop(1, color.replace('ALPHA', '0'));
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    this.sprites.set(color, s);
    return s;
  }

  // ── simulation ──────────────────────────────────────────────────────────

  private step(dt: number) {
    this.time += dt;
    if (this.mix < 1) this.mix = Math.min(1, this.mix + dt / 1.6);

    const wind = this.to === 'mafiaWin' ? 260 : 120;
    for (const d of this.rain) {
      d.y += d.v * dt;
      d.x += wind * dt * 0.4;
      if (d.y > this.h + 20) Object.assign(d, this.newDrop());
    }
    for (const m of this.motes) {
      m.x += (m.vx + Math.sin(this.time + m.phase) * 6) * dt;
      m.y += m.vy * dt;
      if (m.y < -10) { m.y = this.h + 10; m.x = Math.random() * this.w; }
      if (m.x < -10) m.x = this.w + 10; else if (m.x > this.w + 10) m.x = -10;
    }

    // Lightning scheduler (night: rare & faint, mafiaWin: frequent & red)
    const stormy = this.to === 'night' || this.to === 'mafiaWin';
    if (stormy && this.time > this.lightning.next) {
      const red = this.to === 'mafiaWin';
      this.lightning.until = this.time + 0.45;
      this.lightning.next = this.time + (red ? 3 + Math.random() * 5 : 9 + Math.random() * 12);
      this.lightning.color = red ? 'rgba(255,90,70,' : 'rgba(210,225,255,';
      const pts: [number, number][] = [];
      let x = this.w * (0.15 + Math.random() * 0.7);
      let y = 0;
      while (y < this.h * 0.55) { pts.push([x, y]); x += (Math.random() - 0.5) * 60; y += 20 + Math.random() * 40; }
      this.lightning.bolt = pts;
    }
  }

  // ── drawing ─────────────────────────────────────────────────────────────

  private renderStatic() {
    this.mix = 1;
    this.step(0);
    this.draw();
  }

  private draw() {
    const { ctx } = this;
    ctx.globalAlpha = 1;
    if (this.mix < 1) {
      this.drawScene(this.from);
      ctx.globalAlpha = this.mix;
      this.drawScene(this.to);
      ctx.globalAlpha = 1;
    } else {
      this.drawScene(this.to);
    }

    if (this.flashColor && this.time < this.flashUntil) {
      ctx.globalAlpha = ((this.flashUntil - this.time) / 0.9) * 0.5;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.globalAlpha = 1;
    }
  }

  private drawScene(name: SceneName) {
    const base = this.ctx.globalAlpha;
    const p = PALETTES[name];
    this.sky(p, base);
    switch (name) {
      case 'menu':
        this.starsLayer(0.5, base);
        this.moon(this.w * 0.78, this.h * 0.2, 46, [240, 214, 150], base);
        this.searchlight(base);
        this.clouds('rgba(60,40,50,ALPHA)', 0.35, 0.18, base);
        this.skyline([22, 16, 22], [10, 8, 12], [255, 196, 110], 0.85, base);
        this.fog('rgba(120,90,80,ALPHA)', 0.18, base);
        this.rainLayer(0.45, 'rgba(200,190,220,', base);
        break;
      case 'night':
        this.starsLayer(1, base);
        this.moon(this.w * 0.72, this.h * 0.18, 52, [214, 226, 255], base);
        this.clouds('rgba(30,40,70,ALPHA)', 0.6, 0.22, base);
        this.lightningLayer(base, 0.5);
        this.skyline([14, 20, 36], [5, 7, 14], [255, 210, 130], 0.45, base);
        this.fog('rgba(90,110,150,ALPHA)', 0.22, base);
        this.rainLayer(1, 'rgba(170,190,230,', base);
        break;
      case 'day':
        this.sun(this.w * 0.25, this.h * 0.34, base, false);
        this.clouds('rgba(255,236,210,ALPHA)', 0.55, 0.25, base);
        this.skyline([92, 70, 62], [44, 32, 30], [0, 0, 0], 0, base);
        this.fog('rgba(255,210,160,ALPHA)', 0.16, base);
        this.motesLayer('rgba(255,226,160,', 0.7, base);
        break;
      case 'mafiaWin':
        this.moon(this.w * 0.7, this.h * 0.2, 60, [200, 30, 30], base);
        this.clouds('rgba(60,0,10,ALPHA)', 0.85, 0.2, base);
        this.lightningLayer(base, 1);
        this.skyline([24, 4, 8], [10, 0, 3], [255, 40, 30], 0.6, base);
        this.fog('rgba(120,10,20,ALPHA)', 0.3, base);
        this.rainLayer(1.3, 'rgba(255,150,150,', base);
        break;
      case 'townWin':
        this.sun(this.w * 0.5, this.h * 0.86, base, true);
        this.clouds('rgba(255,210,170,ALPHA)', 0.4, 0.18, base);
        this.skyline([40, 40, 54], [16, 18, 26], [255, 214, 130], 0.9, base);
        this.motesLayer('rgba(255,214,120,', 1, base);
        break;
    }
  }

  private sky(p: Palette, a: number) {
    const { ctx, w, h } = this;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, rgb(p.top));
    g.addColorStop(0.55, rgb(p.mid));
    g.addColorStop(1, rgb(p.bottom));
    ctx.globalAlpha = a;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  private starsLayer(intensity: number, a: number) {
    const { ctx, time } = this;
    ctx.fillStyle = '#fff';
    for (const s of this.stars) {
      ctx.globalAlpha = a * intensity * (0.35 + 0.65 * Math.abs(Math.sin(time * 0.8 + s.phase)));
      ctx.fillRect(s.x, s.y, s.r, s.r);
    }
    ctx.globalAlpha = a;
  }

  private moon(x: number, y: number, r: number, c: RGB, a: number) {
    const { ctx } = this;
    const glow = this.sprite(`rgba(${c[0]},${c[1]},${c[2]},ALPHA)`);
    const pulse = 1 + Math.sin(this.time * 0.6) * 0.04;
    ctx.globalAlpha = a * 0.35;
    ctx.drawImage(glow, x - r * 5 * pulse, y - r * 5 * pulse, r * 10 * pulse, r * 10 * pulse);
    ctx.globalAlpha = a;
    const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
    g.addColorStop(0, rgb([Math.min(255, c[0] + 40), Math.min(255, c[1] + 40), Math.min(255, c[2] + 40)]));
    g.addColorStop(1, rgb([c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = a * 0.18; ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.15, r * 0.18, 0, 6.28);
    ctx.arc(x + r * 0.25, y + r * 0.3, r * 0.12, 0, 6.28);
    ctx.arc(x + r * 0.1, y - r * 0.4, r * 0.08, 0, 6.28);
    ctx.fill();
    ctx.globalAlpha = a;
  }

  private sun(x: number, y: number, a: number, rays: boolean) {
    const { ctx, w, h, time } = this;
    if (rays) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(time * 0.05);
      ctx.fillStyle = 'rgba(255,220,140,1)';
      const n = 16;
      for (let i = 0; i < n; i++) {
        ctx.globalAlpha = a * (0.05 + 0.04 * Math.sin(time * 1.2 + i));
        ctx.beginPath();
        ctx.moveTo(0, 0);
        const a0 = (i / n) * Math.PI * 2;
        const L = Math.max(w, h) * 1.2;
        ctx.lineTo(Math.cos(a0) * L, Math.sin(a0) * L);
        ctx.lineTo(Math.cos(a0 + 0.12) * L, Math.sin(a0 + 0.12) * L);
        ctx.fill();
      }
      ctx.restore();
    }
    const glow = this.sprite('rgba(255,214,140,ALPHA)');
    const s = Math.min(w, h) * (rays ? 1.4 : 1.1);
    ctx.globalAlpha = a * 0.55;
    ctx.drawImage(glow, x - s / 2, y - s / 2, s, s);
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(255,240,200,0.95)';
    ctx.beginPath(); ctx.arc(x, y, Math.min(w, h) * 0.05, 0, 6.28); ctx.fill();
  }

  private searchlight(a: number) {
    const { ctx, w, h, time } = this;
    const ang = -Math.PI / 2 + Math.sin(time * 0.25) * 0.55;
    const x = w * 0.3; const y = h;
    const L = h * 1.3;
    ctx.globalAlpha = a * 0.07;
    ctx.fillStyle = '#ffe6b0';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang - 0.07) * L, y + Math.sin(ang - 0.07) * L);
    ctx.lineTo(x + Math.cos(ang + 0.07) * L, y + Math.sin(ang + 0.07) * L);
    ctx.fill();
    ctx.globalAlpha = a;
  }

  private clouds(color: string, alpha: number, yFrac: number, a: number) {
    const { ctx, w, h, time } = this;
    const spr = this.sprite(color);
    const count = this.quality === 'high' ? 7 : 4;
    ctx.globalAlpha = a * alpha;
    for (let i = 0; i < count; i++) {
      const speed = 6 + (i % 3) * 5;
      const cw = w * (0.35 + (i % 3) * 0.12);
      const span = w + cw;
      const x = ((i * 0.37 * span + time * speed) % span) - cw;
      const y = h * (yFrac * 0.4 + ((i * 0.23) % 1) * yFrac);
      ctx.drawImage(spr, x, y, cw, cw * 0.32);
    }
    ctx.globalAlpha = a;
  }

  private fog(color: string, alpha: number, a: number) {
    const { ctx, w, h, time } = this;
    const spr = this.sprite(color);
    ctx.globalAlpha = a * alpha;
    for (let i = 0; i < 4; i++) {
      const fw = w * 0.9;
      const x = ((i * w * 0.45 + time * (10 + i * 4)) % (w + fw)) - fw;
      ctx.drawImage(spr, x, h * 0.72 + Math.sin(time * 0.3 + i) * 10, fw, h * 0.35);
    }
    ctx.globalAlpha = a;
  }

  private skyline(farC: RGB, nearC: RGB, winC: RGB, winAlpha: number, a: number) {
    const { ctx, h, time } = this;
    ctx.globalAlpha = a;
    ctx.fillStyle = rgb(farC);
    ctx.beginPath();
    for (const b of this.far) {
      ctx.rect(b.x, h - b.h, b.w, b.h);
      if (b.antenna) ctx.rect(b.x + b.w / 2 - 1, h - b.h - b.antenna, 2, b.antenna);
    }
    ctx.fill();

    ctx.fillStyle = rgb(nearC);
    ctx.beginPath();
    for (const b of this.near) {
      ctx.rect(b.x, h - b.h, b.w, b.h);
      if (b.antenna) ctx.rect(b.x + b.w / 2 - 1, h - b.h - b.antenna, 2, b.antenna);
    }
    ctx.fill();

    if (winAlpha > 0) {
      ctx.fillStyle = rgb(winC);
      for (const wd of this.windows) {
        const flicker = 0.55 + 0.45 * Math.sin(time * wd.speed + wd.phase);
        const on = wd.lit > 0.25 ? 1 : flicker > 0.9 ? 1 : 0;
        if (!on) continue;
        ctx.globalAlpha = a * winAlpha * (0.5 + 0.5 * flicker);
        ctx.fillRect(wd.x, wd.y, wd.w, wd.h);
      }
      ctx.globalAlpha = a;
    }
  }

  private rainLayer(intensity: number, color: string, a: number) {
    const { ctx } = this;
    const n = Math.min(this.rain.length, Math.round(this.rain.length * intensity));
    ctx.globalAlpha = a;
    ctx.strokeStyle = color + (0.22 * Math.min(intensity, 1.2)) + ')';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const d = this.rain[i];
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.len * 0.15, d.y - d.len);
    }
    ctx.stroke();
  }

  private motesLayer(color: string, intensity: number, a: number) {
    const { ctx, time } = this;
    ctx.fillStyle = color + '1)';
    for (const m of this.motes) {
      ctx.globalAlpha = a * intensity * (0.25 + 0.5 * Math.abs(Math.sin(time * 1.3 + m.phase)));
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, 6.28);
      ctx.fill();
    }
    ctx.globalAlpha = a;
  }

  private lightningLayer(a: number, strength: number) {
    const L = this.lightning;
    if (this.time > L.until) return;
    const k = (L.until - this.time) / 0.45;
    const flick = k > 0.6 || (k > 0.25 && k < 0.4) ? 1 : 0.3;
    const { ctx, w, h } = this;
    ctx.globalAlpha = a * 0.22 * strength * k * flick;
    ctx.fillStyle = L.color + '1)';
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = a * strength * k * flick;
    ctx.strokeStyle = L.color + '1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    L.bolt.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.globalAlpha = a;
  }
}

/** Decide a quality tier from device hints; errs on the side of smoothness. */
export function detectQuality(): Quality {
  if (typeof navigator === 'undefined') return 'low';
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory || 4;
  if (nav.connection?.saveData) return 'low';
  if (cores <= 4 || mem <= 3) return 'low';
  return 'high';
}
