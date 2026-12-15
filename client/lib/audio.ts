/**
 * Procedural soundtrack + SFX, generated with the Web Audio API.
 * Zero bytes to download, so audio is "loaded" instantly on any device.
 *
 * - Browsers only allow audio after a user gesture: call `unlock()` from one.
 * - Each scene is a small graph of oscillators/noise feeding its own gain node;
 *   switching scenes cross-fades and tears the old graph down.
 * - Suspends when the tab is hidden to save battery.
 */
import type { SceneName, Tone } from './types';

type Voice = { out: GainNode; stop: () => void };
type Sfx = Tone | 'turn' | 'click' | 'vote' | 'chat';

const MUTE_KEY = 'mafia_muted';
const FADE = 1.6;

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private noiseBuf!: AudioBuffer;
  private current: { name: SceneName; voice: Voice } | null = null;
  private wanted: SceneName = 'menu';
  muted = false;

  constructor() {
    if (typeof window !== 'undefined') {
      try { this.muted = localStorage.getItem(MUTE_KEY) === '1'; } catch {}
    }
  }

  /** Must be called from a user gesture (tap/click/key). Safe to call repeatedly. */
  unlock() {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx({ latencyHint: 'playback' });
      const c = this.ctx;
      this.master = c.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      // Gentle limiter so layered SFX never clip on phone speakers.
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 6;
      this.master.connect(comp).connect(c.destination);
      this.musicBus = c.createGain(); this.musicBus.gain.value = 0.55; this.musicBus.connect(this.master);
      this.sfxBus = c.createGain(); this.sfxBus.gain.value = 0.8; this.sfxBus.connect(this.master);
      this.noiseBuf = this.makeNoise();
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) this.ctx.suspend();
        else this.ctx.resume();
      });
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (!this.current) this.playScene(this.wanted);
  }

  setMuted(m: boolean) {
    this.muted = m;
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch {}
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.1);
  }

  setScene(name: SceneName) {
    this.wanted = name;
    if (this.ctx && this.current?.name !== name) this.playScene(name);
  }

  private playScene(name: SceneName) {
    const c = this.ctx!;
    const now = c.currentTime;
    if (this.current) {
      const old = this.current.voice;
      old.out.gain.cancelScheduledValues(now);
      old.out.gain.setValueAtTime(old.out.gain.value, now);
      old.out.gain.linearRampToValueAtTime(0, now + FADE);
      setTimeout(() => old.stop(), FADE * 1000 + 200);
    }
    const voice = this.build(name);
    voice.out.gain.setValueAtTime(0, now);
    voice.out.gain.linearRampToValueAtTime(1, now + FADE);
    voice.out.connect(this.musicBus);
    this.current = { name, voice };
  }

  // ── building blocks ───────────────────────────────────────────────────────

  private makeNoise() {
    const c = this.ctx!;
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      // brown-ish noise: warmer than white, nicer for wind/rain
      b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = b * 3.5;
    }
    return buf;
  }

  private noise(out: AudioNode, { type = 'lowpass' as BiquadFilterType, freq = 800, q = 0.7, gain = 0.2 } = {}) {
    const c = this.ctx!;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(out);
    src.start();
    return { src, f, g };
  }

  private lfo(param: AudioParam, rate: number, depth: number) {
    const c = this.ctx!;
    const o = c.createOscillator(); o.frequency.value = rate;
    const g = c.createGain(); g.gain.value = depth;
    o.connect(g).connect(param); o.start();
    return o;
  }

  /** Sustained pad of several detuned oscillators through a lowpass. */
  private pad(out: AudioNode, notes: number[], { type = 'sawtooth' as OscillatorType, cutoff = 900, gain = 0.05 } = {}) {
    const c = this.ctx!;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = 0.5;
    const g = c.createGain(); g.gain.value = gain;
    f.connect(g).connect(out);
    const oscs: OscillatorNode[] = [];
    for (const n of notes) {
      for (const det of [-7, 7]) {
        const o = c.createOscillator(); o.type = type; o.frequency.value = mtof(n); o.detune.value = det;
        o.connect(f); o.start(); oscs.push(o);
      }
    }
    const setNotes = (ns: number[], at = c.currentTime, glide = 1.5) => {
      ns.forEach((n, i) => {
        oscs[i * 2]?.frequency.setTargetAtTime(mtof(n), at, glide / 3);
        oscs[i * 2 + 1]?.frequency.setTargetAtTime(mtof(n), at, glide / 3);
      });
    };
    return { oscs, f, g, setNotes };
  }

  /** A plucked / bell note. */
  private pluck(out: AudioNode, midi: number, { type = 'sine' as OscillatorType, dur = 1.8, gain = 0.12, at = 0 } = {}) {
    const c = this.ctx!;
    const t = c.currentTime + at;
    const o = c.createOscillator(); o.type = type; o.frequency.value = mtof(midi);
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = mtof(midi) * 2.01;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const g2 = c.createGain(); g2.gain.value = 0.25;
    o.connect(g); o2.connect(g2).connect(g); g.connect(out);
    o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }

  private boom(out: AudioNode, { freq = 55, dur = 2, gain = 0.5, at = 0 } = {}) {
    const c = this.ctx!;
    const t = c.currentTime + at;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(freq * 2.2, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.25);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.1);
  }

  private burst(out: AudioNode, { freq = 400, dur = 1.5, gain = 0.4, at = 0, type = 'lowpass' as BiquadFilterType } = {}) {
    const c = this.ctx!;
    const t = c.currentTime + at;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out); src.start(t); src.stop(t + dur + 0.1);
  }

  /** Runs `fn` repeatedly at a jittered interval until stopped. */
  private every(minMs: number, maxMs: number, fn: () => void) {
    let alive = true;
    let h: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (!alive) return;
      if (!document.hidden) fn();
      h = setTimeout(tick, minMs + Math.random() * (maxMs - minMs));
    };
    h = setTimeout(tick, minMs * 0.5);
    return () => { alive = false; clearTimeout(h); };
  }

  // ── scenes ────────────────────────────────────────────────────────────────

  private build(name: SceneName): Voice {
    const c = this.ctx!;
    const out = c.createGain();
    const stops: (() => void)[] = [];
    const nodes: AudioScheduledSourceNode[] = [];
    const keep = <T extends AudioScheduledSourceNode>(n: T) => { nodes.push(n); return n; };

    if (name === 'menu') {
      // Noir lounge: slow minor-chord progression, vinyl hiss, lonely piano notes.
      const prog = [[57, 60, 64, 67], [53, 57, 60, 64], [50, 53, 57, 60], [52, 56, 59, 62]];
      const p = this.pad(out, prog[0], { cutoff: 700, gain: 0.035 });
      p.oscs.forEach(keep);
      keep(this.lfo(p.f.frequency, 0.07, 250));
      let i = 0;
      stops.push(this.every(7000, 7000, () => { i = (i + 1) % prog.length; p.setNotes(prog[i]); }));
      keep(this.noise(out, { type: 'highpass', freq: 3500, gain: 0.012 }).src);
      const scale = [69, 72, 74, 76, 79, 81];
      stops.push(this.every(1800, 4200, () => this.pluck(out, scale[Math.floor(Math.random() * scale.length)], { type: 'triangle', gain: 0.05, dur: 2.4 })));
    }

    if (name === 'night') {
      // Low drone, wind and rain, sparse eerie bells, distant heartbeat.
      const p = this.pad(out, [33, 40, 45], { type: 'sawtooth', cutoff: 260, gain: 0.07 });
      p.oscs.forEach(keep);
      keep(this.lfo(p.f.frequency, 0.05, 120));
      const wind = this.noise(out, { type: 'bandpass', freq: 500, q: 0.8, gain: 0.09 });
      keep(wind.src); keep(this.lfo(wind.f.frequency, 0.08, 300)); keep(this.lfo(wind.g.gain, 0.11, 0.05));
      keep(this.noise(out, { type: 'highpass', freq: 5000, gain: 0.03 }).src); // rain hiss
      const bells = [69, 72, 75, 76, 81];
      stops.push(this.every(3500, 8000, () => this.pluck(out, bells[Math.floor(Math.random() * bells.length)], { gain: 0.045, dur: 4 })));
      stops.push(this.every(5200, 5200, () => {
        this.boom(out, { freq: 50, dur: 0.35, gain: 0.18 });
        this.boom(out, { freq: 48, dur: 0.4, gain: 0.13, at: 0.28 });
      }));
    }

    if (name === 'day') {
      // Warm major pad, gentle arpeggio, light birdsong.
      const prog = [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65]];
      const p = this.pad(out, prog[0], { type: 'triangle', cutoff: 1800, gain: 0.05 });
      p.oscs.forEach(keep);
      let i = 0; let step = 0;
      stops.push(this.every(6000, 6000, () => { i = (i + 1) % prog.length; p.setNotes(prog[i]); }));
      stops.push(this.every(420, 420, () => {
        const chord = prog[i];
        const n = chord[step % chord.length] + 12 * (step % 8 < 4 ? 1 : 2);
        step++;
        if (Math.random() < 0.75) this.pluck(out, n, { gain: 0.035, dur: 1.2 });
      }));
      stops.push(this.every(4000, 9000, () => {
        // birds: quick sine chirps
        for (let k = 0; k < 3; k++) {
          const t = c.currentTime + k * 0.12;
          const o = c.createOscillator(); const g = c.createGain();
          o.frequency.setValueAtTime(2800 + Math.random() * 800, t);
          o.frequency.exponentialRampToValueAtTime(4200 + Math.random() * 600, t + 0.08);
          g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.02, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
          o.connect(g).connect(out); o.start(t); o.stop(t + 0.12);
        }
      }));
      keep(this.noise(out, { type: 'bandpass', freq: 900, gain: 0.015 }).src); // soft air
    }

    if (name === 'mafiaWin') {
      // Ominous: deep drone + tritone, rolling thunder.
      const p = this.pad(out, [29, 35, 41], { type: 'sawtooth', cutoff: 380, gain: 0.08 });
      p.oscs.forEach(keep);
      keep(this.lfo(p.f.frequency, 0.12, 150));
      keep(this.noise(out, { type: 'highpass', freq: 4000, gain: 0.04 }).src);
      stops.push(this.every(5000, 10000, () => {
        this.burst(out, { freq: 260, dur: 3.5, gain: 0.45 });
        this.boom(out, { freq: 38, dur: 2.5, gain: 0.3 });
      }));
      stops.push(this.every(3000, 3000, () => this.pluck(out, [57, 56, 53, 52][Math.floor(Math.random() * 4)], { type: 'triangle', gain: 0.05, dur: 3 })));
    }

    if (name === 'townWin') {
      // Triumphant: rising major chords, bright arpeggio, shimmer.
      const prog = [[60, 64, 67, 72], [65, 69, 72, 77], [67, 71, 74, 79], [60, 64, 67, 76]];
      const p = this.pad(out, prog[0], { type: 'sawtooth', cutoff: 2200, gain: 0.035 });
      p.oscs.forEach(keep);
      let i = 0; let step = 0;
      stops.push(this.every(2400, 2400, () => { i = (i + 1) % prog.length; p.setNotes(prog[i], c.currentTime, 0.4); }));
      stops.push(this.every(200, 200, () => {
        const n = prog[i][step++ % 4] + 12;
        this.pluck(out, n, { gain: 0.04, dur: 0.9 });
      }));
      keep(this.noise(out, { type: 'highpass', freq: 7000, gain: 0.01 }).src);
    }

    return {
      out,
      stop: () => {
        stops.forEach((s) => s());
        nodes.forEach((n) => { try { n.stop(); } catch {} });
        out.disconnect();
      },
    };
  }

  // ── one-shot effects ──────────────────────────────────────────────────────

  sfx(kind: Sfx) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const o = this.sfxBus;
    switch (kind) {
      case 'death':
        this.boom(o, { freq: 42, dur: 3, gain: 0.7 });
        [45, 51, 46].forEach((n, i) => this.pluck(o, n + 12, { type: 'sawtooth', gain: 0.06, dur: 3, at: i * 0.02 }));
        break;
      case 'save':
        [72, 76, 79, 84].forEach((n, i) => this.pluck(o, n, { gain: 0.1, dur: 2, at: i * 0.09 }));
        break;
      case 'verdict':
        this.burst(o, { freq: 1200, dur: 0.12, gain: 0.6, type: 'bandpass' });
        this.boom(o, { freq: 70, dur: 1.2, gain: 0.6 });
        this.burst(o, { freq: 1200, dur: 0.12, gain: 0.5, type: 'bandpass', at: 0.35 });
        this.boom(o, { freq: 70, dur: 1.2, gain: 0.5, at: 0.35 });
        break;
      case 'split':
        [64, 63].forEach((n, i) => this.pluck(o, n, { type: 'triangle', gain: 0.09, dur: 1.4, at: i * 0.3 }));
        break;
      case 'tension': {
        const c = this.ctx; const t = c.currentTime;
        const osc = c.createOscillator(); osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(80, t); osc.frequency.exponentialRampToValueAtTime(320, t + 2.6);
        const f = c.createBiquadFilter(); f.frequency.value = 900;
        const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 1.8); g.gain.exponentialRampToValueAtTime(0.0001, t + 3);
        osc.connect(f).connect(g).connect(o); osc.start(t); osc.stop(t + 3.1);
        this.boom(o, { freq: 45, dur: 1.5, gain: 0.5, at: 2.6 });
        break;
      }
      case 'day':
        [67, 72, 76, 79].forEach((n, i) => this.pluck(o, n, { gain: 0.08, dur: 2.5, at: i * 0.12 }));
        break;
      case 'night':
        this.pluck(o, 45, { type: 'triangle', gain: 0.2, dur: 4 });
        this.pluck(o, 57, { gain: 0.08, dur: 4, at: 0.05 });
        break;
      case 'turn':
        [76, 83].forEach((n, i) => this.pluck(o, n, { gain: 0.12, dur: 1, at: i * 0.12 }));
        break;
      case 'vote':
        this.burst(o, { freq: 1500, dur: 0.08, gain: 0.35, type: 'bandpass' });
        this.boom(o, { freq: 90, dur: 0.3, gain: 0.3 });
        break;
      case 'chat':
        this.pluck(o, 88, { gain: 0.04, dur: 0.3 });
        break;
      case 'click':
        this.pluck(o, 84, { gain: 0.035, dur: 0.12 });
        break;
    }
  }
}

export const audio = new AudioEngine();
