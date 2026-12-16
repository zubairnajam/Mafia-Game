/**
 * Procedural soundtrack + SFX with the Web Audio API — zero downloads.
 *
 * Music is beat-driven (dark trap / mystery lo-fi) and scheduled on the AUDIO clock
 * with a look-ahead step sequencer, so timing stays tight even when the UI thread is
 * busy (setTimeout-timed notes drift and sound sloppy).
 *
 * Buses: master → (music, sfx), plus a shared reverb send for space.
 * Volumes persist in localStorage. Browsers only allow audio after a user gesture,
 * so call `unlock()` from one (safe to call repeatedly).
 */
import type { SceneName, Tone } from './types';

export type Sfx = Tone | 'turn' | 'click' | 'vote' | 'chat' | 'gunshot' | 'shield' | 'scan';
export type VolumeKind = 'master' | 'music' | 'sfx';

const VOL_KEY = 'mafia_volumes_v1';
const MUTE_KEY = 'mafia_muted';
const FADE = 1.2;
const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

type Scene = { out: GainNode; stop: () => void };

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private reverb!: ConvolverNode;
  private noiseBuf!: AudioBuffer;
  private current: { name: SceneName; scene: Scene } | null = null;
  private wanted: SceneName = 'menu';
  private listeners = new Set<() => void>();
  private duck = 1;
  muted = false;
  volumes: Record<VolumeKind, number> = { master: 0.85, music: 0.75, sfx: 0.9 };

  constructor() {
    if (typeof window === 'undefined') return;
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
      const v = JSON.parse(localStorage.getItem(VOL_KEY) || 'null');
      if (v) this.volumes = { ...this.volumes, ...v };
    } catch {}
  }

  /** For React: re-render when mute/volume changes. */
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private notify() { this.listeners.forEach((f) => f()); }

  unlock() {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const c = (this.ctx = new Ctx({ latencyHint: 'interactive' }));
      // Signal chain: music/sfx buses → mix → limiter → MASTER volume → speakers.
      // Master sits AFTER the limiter, otherwise the limiter would undo volume changes.
      const mix = c.createGain();
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -12; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
      this.master = c.createGain();
      mix.connect(comp).connect(this.master).connect(c.destination);
      this.musicBus = c.createGain(); this.musicBus.connect(mix);
      this.sfxBus = c.createGain(); this.sfxBus.connect(mix);
      this.noiseBuf = this.makeNoise();
      this.reverb = c.createConvolver();
      this.reverb.buffer = this.makeImpulse(2.8);
      const wet = c.createGain(); wet.gain.value = 0.35;
      this.reverb.connect(wet).connect(mix);
      this.applyVolumes(true);
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) this.ctx.suspend(); else this.ctx.resume();
      });
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); // iOS also has an 'interrupted' state
    if (!this.current) this.playScene(this.wanted);
  }

  // ── volume / mute ───────────────────────────────────────────────────────

  private applyVolumes(instant = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // Ears hear loudness logarithmically: a squared curve makes every slider step audible.
    const curve = (v: number) => v * v;
    const set = (g: GainNode, v: number) => (instant ? g.gain.setValueAtTime(v, t) : g.gain.setTargetAtTime(v, t, 0.03));
    set(this.master, curve(this.volumes.master) * 1.2);
    // "Mute" silences the music only: sound effects always stay on.
    set(this.musicBus, this.muted ? 0 : curve(this.volumes.music) * 0.7 * this.duck);
    set(this.sfxBus, curve(this.volumes.sfx));
  }

  setVolume(kind: VolumeKind, v: number) {
    this.volumes = { ...this.volumes, [kind]: Math.max(0, Math.min(1, v)) };
    try { localStorage.setItem(VOL_KEY, JSON.stringify(this.volumes)); } catch {}
    this.applyVolumes();
    this.notify();
  }

  /** Lower the music while a voice message records (0) or plays; 1 = normal. */
  setDuck(level: number) {
    if (this.duck === level) return;
    this.duck = level;
    this.applyVolumes();
  }

  setMuted(m: boolean) {
    this.muted = m;
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch {}
    this.applyVolumes();
    this.notify();
  }

  setScene(name: SceneName) {
    this.wanted = name;
    if (this.ctx && this.current?.name !== name) this.playScene(name);
  }

  private playScene(name: SceneName) {
    const c = this.ctx!;
    const now = c.currentTime;
    if (this.current) {
      const old = this.current.scene;
      old.out.gain.cancelScheduledValues(now);
      old.out.gain.setValueAtTime(old.out.gain.value, now);
      old.out.gain.linearRampToValueAtTime(0, now + FADE);
      setTimeout(() => old.stop(), FADE * 1000 + 300);
    }
    const scene = this.build(name);
    scene.out.gain.setValueAtTime(0, now);
    scene.out.gain.linearRampToValueAtTime(1, now + FADE);
    scene.out.connect(this.musicBus);
    this.current = { name, scene };
  }

  // ── DSP helpers ─────────────────────────────────────────────────────────

  private makeNoise() {
    const c = this.ctx!;
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  private makeImpulse(seconds: number) {
    const c = this.ctx!;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  private distortion(amount: number) {
    const c = this.ctx!;
    const ws = c.createWaveShaper();
    const n = 1024;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / n) * 2 - 1; curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x)); }
    ws.curve = curve;
    return ws;
  }

  /** Envelope helper: quick attack, exponential decay. */
  private env(g: GainNode, t: number, peak: number, dur: number, attack = 0.004) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  private send(node: AudioNode, amount: number) {
    const g = this.ctx!.createGain(); g.gain.value = amount;
    node.connect(g).connect(this.reverb);
  }

  // ── instruments (all take an absolute audio-clock time) ─────────────────

  private kick(out: AudioNode, t: number, gain = 0.9) {
    const c = this.ctx!;
    const o = c.createOscillator(); const g = c.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    this.env(g, t, gain, 0.35);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.4);
  }

  /** Long gliding 808 bass. */
  private bass808(out: AudioNode, t: number, midi: number, dur: number, gain = 0.55, glideFrom?: number) {
    const c = this.ctx!;
    const o = c.createOscillator(); o.type = 'sine';
    const f = mtof(midi);
    if (glideFrom) { o.frequency.setValueAtTime(mtof(glideFrom), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.08); }
    else o.frequency.setValueAtTime(f, t);
    const drive = this.distortion(3);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.setValueAtTime(gain, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(drive).connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
  }

  private noiseHit(out: AudioNode, t: number, { type = 'highpass' as BiquadFilterType, freq = 8000, q = 0.7, gain = 0.2, dur = 0.05 } = {}) {
    const c = this.ctx!;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); this.env(g, t, gain, dur, 0.001);
    s.connect(f).connect(g).connect(out); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.02);
    return g;
  }

  private hat(out: AudioNode, t: number, gain = 0.12, open = false) {
    this.noiseHit(out, t, { freq: 8500, gain, dur: open ? 0.18 : 0.035 });
  }

  private clap(out: AudioNode, t: number, gain = 0.35) {
    for (let i = 0; i < 3; i++) this.noiseHit(out, t + i * 0.011, { type: 'bandpass', freq: 1500, q: 1.2, gain: gain * (i === 2 ? 1 : 0.6), dur: i === 2 ? 0.16 : 0.02 });
    const tail = this.noiseHit(out, t + 0.022, { type: 'bandpass', freq: 1500, q: 1, gain: gain * 0.4, dur: 0.3 });
    this.send(tail, 0.6);
  }

  private snare(out: AudioNode, t: number, gain = 0.3) {
    this.noiseHit(out, t, { type: 'bandpass', freq: 2200, q: 0.8, gain, dur: 0.16 });
    const c = this.ctx!; const o = c.createOscillator(); const g = c.createGain();
    o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    this.env(g, t, gain * 0.8, 0.12); o.connect(g).connect(out); o.start(t); o.stop(t + 0.15);
  }

  /** Bell / pluck with optional vibrato; sent to reverb for that eerie space. */
  private bell(out: AudioNode, t: number, midi: number, { gain = 0.1, dur = 1.2, type = 'sine' as OscillatorType, wet = 0.5, vibrato = 0 } = {}) {
    const c = this.ctx!;
    const o = c.createOscillator(); o.type = type; o.frequency.value = mtof(midi);
    const o2 = c.createOscillator(); o2.frequency.value = mtof(midi) * 3.01;
    const g = c.createGain(); this.env(g, t, gain, dur, 0.003);
    const g2 = c.createGain(); g2.gain.value = 0.18;
    if (vibrato) {
      const l = c.createOscillator(); l.frequency.value = 5.5; const lg = c.createGain(); lg.gain.value = vibrato;
      l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + dur);
    }
    o.connect(g); o2.connect(g2).connect(g); g.connect(out);
    this.send(g, wet);
    o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }

  /** Soft chord stab (electric-piano-ish). */
  private keys(out: AudioNode, t: number, notes: number[], { gain = 0.05, dur = 1.6 } = {}) {
    const c = this.ctx!;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1800;
    const g = c.createGain(); this.env(g, t, gain, dur, 0.01);
    const trem = c.createOscillator(); trem.frequency.value = 4; const tg = c.createGain(); tg.gain.value = gain * 0.3;
    trem.connect(tg).connect(g.gain); trem.start(t); trem.stop(t + dur);
    f.connect(g).connect(out); this.send(g, 0.4);
    for (const n of notes) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = mtof(n); o.detune.value = (Math.random() - 0.5) * 8;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
  }

  /** Sustained pad that ducks on every kick (sidechain pump). Returns a chord setter + duck(). */
  private pad(out: AudioNode, notes: number[], { type = 'sawtooth' as OscillatorType, cutoff = 900, gain = 0.04 } = {}) {
    const c = this.ctx!;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = 0.6;
    const g = c.createGain(); g.gain.value = gain;
    f.connect(g).connect(out); this.send(g, 0.5);
    const oscs: OscillatorNode[] = [];
    for (const n of notes) for (const det of [-9, 9]) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = mtof(n); o.detune.value = det;
      o.connect(f); o.start(); oscs.push(o);
    }
    return {
      oscs, filter: f,
      setNotes: (ns: number[], t: number) => ns.forEach((n, i) => {
        oscs[i * 2]?.frequency.setTargetAtTime(mtof(n), t, 0.08);
        oscs[i * 2 + 1]?.frequency.setTargetAtTime(mtof(n), t, 0.08);
      }),
      duck: (t: number, depth = 0.25) => {
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(gain * depth, t);
        g.gain.linearRampToValueAtTime(gain, t + 0.28);
      },
    };
  }

  private drone(out: AudioNode, midi: number, gain = 0.05, cutoff = 300) {
    const c = this.ctx!;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff;
    const g = c.createGain(); g.gain.value = gain;
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(midi);
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = mtof(midi - 12);
    const l = c.createOscillator(); l.frequency.value = 0.07; const lg = c.createGain(); lg.gain.value = cutoff * 0.5;
    l.connect(lg).connect(f.frequency);
    o.connect(f); o2.connect(f); f.connect(g).connect(out);
    [o, o2, l].forEach((x) => x.start());
    return [o, o2, l];
  }

  private wind(out: AudioNode, gain = 0.03) {
    const c = this.ctx!;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600; f.Q.value = 0.6;
    const l = c.createOscillator(); l.frequency.value = 0.09; const lg = c.createGain(); lg.gain.value = 350;
    l.connect(lg).connect(f.frequency);
    const g = c.createGain(); g.gain.value = gain;
    s.connect(f).connect(g).connect(out); s.start(); l.start();
    return [s, l];
  }

  /**
   * Look-ahead step sequencer on the audio clock.
   * Calls onStep(step, time) for each 16th note, ~120ms ahead of time.
   */
  private sequencer(bpm: number, onStep: (step: number, t: number, stepDur: number) => void, swing = 0) {
    const c = this.ctx!;
    const stepDur = 60 / bpm / 4;
    let step = 0;
    let next = c.currentTime + 0.1;
    const tick = () => {
      while (next < c.currentTime + 0.12) {
        const sw = step % 2 === 1 ? stepDur * swing : 0;
        onStep(step, next + sw, stepDur);
        next += stepDur;
        step++;
      }
    };
    tick();
    const id = setInterval(tick, 25);
    return () => clearInterval(id);
  }

  // ── scenes ──────────────────────────────────────────────────────────────

  private build(name: SceneName): Scene {
    const c = this.ctx!;
    const out = c.createGain();
    const nodes: AudioScheduledSourceNode[] = [];
    const stops: (() => void)[] = [];
    const keep = (...n: AudioScheduledSourceNode[]) => nodes.push(...n);

    if (name === 'menu') {
      // Dark trap, 140 BPM half-time, A minor. 4-bar loop.
      const roots = [33, 29, 31, 28]; // A, F, G, E (808)
      const chords = [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 56, 59]];
      const melody = [76, 72, 74, 71, 69, 72, 71, 67]; // haunting bell motif
      const p = this.pad(out, chords[0], { cutoff: 700, gain: 0.03 });
      keep(...p.oscs);
      stops.push(this.sequencer(140, (s, t, d) => {
        const bar = Math.floor(s / 16) % 4; const i = s % 16;
        if (i === 0) p.setNotes(chords[bar], t);
        if (i === 0 || i === 10 || (bar === 3 && i === 13)) { this.kick(out, t, 0.8); p.duck(t); }
        if (i === 0) this.bass808(out, t, roots[bar], d * 9, 0.5);
        if (i === 10) this.bass808(out, t, roots[bar] + (bar === 3 ? 3 : 0), d * 6, 0.45, roots[bar] + 7);
        if (i === 8) this.clap(out, t, 0.32);
        // hats: 8ths, with 1/32 rolls at the end of bar 2 and 4
        if (i % 2 === 0) this.hat(out, t, i % 4 === 0 ? 0.08 : 0.05);
        if ((bar === 1 || bar === 3) && i >= 12) { this.hat(out, t + d / 2, 0.05); }
        if (i === 14 && bar === 2) this.hat(out, t, 0.06, true);
        if (i % 4 === 0 && (bar < 2 || i < 12)) this.bell(out, t, melody[(bar * 4 + i / 4) % melody.length], { gain: 0.05, dur: 1.4 });
      }));
      const vinyl = c.createBufferSource(); vinyl.buffer = this.noiseBuf; vinyl.loop = true;
      const vf = c.createBiquadFilter(); vf.type = 'highpass'; vf.frequency.value = 5000;
      const vg = c.createGain(); vg.gain.value = 0.006;
      vinyl.connect(vf).connect(vg).connect(out); vinyl.start(); keep(vinyl);
    }

    if (name === 'night') {
      // Suspense: ticking clock, heartbeat 808, music-box melody. 90 BPM, D minor.
      keep(...this.drone(out, 38, 0.045, 260), ...this.wind(out, 0.035));
      const box = [74, 77, 81, 80, 77, 74, 73, 69];
      stops.push(this.sequencer(90, (s, t, d) => {
        const bar = Math.floor(s / 16) % 4; const i = s % 16;
        if (i % 4 === 0) this.noiseHit(out, t, { type: 'bandpass', freq: i % 8 === 0 ? 3200 : 2400, q: 8, gain: 0.12, dur: 0.03 }); // tick-tock
        if (i === 0 || i === 3) this.kick(out, t, i === 0 ? 0.55 : 0.4); // heartbeat
        if (i === 0) this.bass808(out, t, bar === 3 ? 37 : 38, d * 14, 0.28);
        if (i % 2 === 0 && (bar === 1 || bar === 3)) this.bell(out, t, box[(i / 2) % box.length], { gain: 0.045, dur: 1.6, vibrato: 3, wet: 0.8 });
        if (bar === 3 && i === 8) this.noiseHit(out, t, { type: 'lowpass', freq: 900, gain: 0.08, dur: 1.8 }); // rising whoosh
      }));
    }

    if (name === 'day') {
      // Mystery lo-fi hip-hop, 84 BPM with swing. Cm9 - Abmaj7 - Fm9 - G7b9
      const chords = [[60, 63, 67, 70, 74], [56, 60, 63, 67], [53, 56, 60, 63, 67], [55, 59, 62, 65, 68]];
      const bassline = [36, 32, 29, 31];
      stops.push(this.sequencer(84, (s, t, d) => {
        const bar = Math.floor(s / 16) % 4; const i = s % 16;
        if (i === 0 || i === 7 || i === 10) this.kick(out, t, 0.6);
        if (i === 4 || i === 12) this.snare(out, t, 0.22);
        if (i % 2 === 0) this.hat(out, t, 0.04 + (i % 4 === 2 ? 0.02 : 0));
        if (i === 0) this.keys(out, t, chords[bar], { gain: 0.04, dur: d * 14 });
        if (i === 0 || i === 10) this.bass808(out, t, bassline[bar] + (i === 10 ? 7 : 0), d * 5, 0.3);
        if (i === 14 && bar % 2 === 1) this.bell(out, t, chords[bar][chords[bar].length - 1] + 12, { gain: 0.03, dur: 1, wet: 0.7 });
      }, 0.18));
      keep(...this.wind(out, 0.01));
    }

    if (name === 'mafiaWin') {
      // Heavy, menacing trap: distorted 808s, dark choir pad, thunder.
      const p = this.pad(out, [45, 48, 51], { cutoff: 600, gain: 0.05 });
      keep(...p.oscs);
      stops.push(this.sequencer(140, (s, t, d) => {
        const bar = Math.floor(s / 16) % 2; const i = s % 16;
        if (i === 0 || i === 3 || i === 10) { this.kick(out, t, 0.9); p.duck(t, 0.15); }
        if (i === 0 || i === 10) this.bass808(out, t, bar ? 32 : 33, d * 6, 0.6);
        if (i === 8) this.clap(out, t, 0.4);
        if (i % 2 === 0 || (bar && i > 11)) this.hat(out, t, 0.06);
        if (i === 0 && bar === 0) this.noiseHit(out, t, { type: 'lowpass', freq: 300, gain: 0.35, dur: 2.5 }); // thunder
      }));
    }

    if (name === 'townWin') {
      // Uplifting future-bass: pumping major chords, bright plucks, claps.
      const chords = [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 67]];
      const p = this.pad(out, chords[0], { cutoff: 2600, gain: 0.04 });
      keep(...p.oscs);
      stops.push(this.sequencer(150, (s, t) => {
        const bar = Math.floor(s / 16) % 4; const i = s % 16;
        if (i === 0) p.setNotes(chords[bar], t);
        if (i % 4 === 0) { this.kick(out, t, 0.7); p.duck(t, 0.1); }
        if (i === 4 || i === 12) this.clap(out, t, 0.3);
        if (i % 2 === 1) this.hat(out, t, 0.05);
        if (i % 2 === 0) this.bell(out, t, chords[bar][(i / 2) % 4] + 12, { gain: 0.04, dur: 0.4, type: 'triangle', wet: 0.3 });
      }));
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

  // ── one-shot effects ────────────────────────────────────────────────────

  sfx(kind: Sfx) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const o = this.sfxBus;
    const t = this.ctx.currentTime + 0.01;
    switch (kind) {
      case 'gunshot': {
        // crack + body + room tail
        const crack = this.noiseHit(o, t, { type: 'highpass', freq: 1200, gain: 0.9, dur: 0.12 });
        this.send(crack, 0.9);
        this.kick(o, t, 1);
        this.noiseHit(o, t + 0.02, { type: 'lowpass', freq: 700, gain: 0.5, dur: 0.6 });
        break;
      }
      case 'death':
        this.bass808(o, t, 26, 2.2, 0.6, 38);
        this.bell(o, t, 50, { gain: 0.12, dur: 3, type: 'sawtooth', wet: 0.8 });
        break;
      case 'shield':
        [72, 79, 84, 88].forEach((n, i) => this.bell(o, t + i * 0.06, n, { gain: 0.1, dur: 1.6, wet: 0.7 }));
        this.noiseHit(o, t, { type: 'bandpass', freq: 4000, q: 2, gain: 0.15, dur: 0.6 });
        break;
      case 'save':
        [72, 76, 79, 84].forEach((n, i) => this.bell(o, t + i * 0.09, n, { gain: 0.09, dur: 1.8 }));
        break;
      case 'scan':
        for (let i = 0; i < 6; i++) this.bell(o, t + i * 0.12, 88 + (i % 2) * 5, { gain: 0.04, dur: 0.15, type: 'square', wet: 0.2 });
        break;
      case 'verdict':
        this.kick(o, t, 1); this.clap(o, t, 0.5);
        this.kick(o, t + 0.35, 0.9); this.clap(o, t + 0.35, 0.4);
        this.bass808(o, t + 0.35, 31, 1.4, 0.5);
        break;
      case 'split':
        [64, 63].forEach((n, i) => this.bell(o, t + i * 0.3, n, { gain: 0.08, dur: 1.2, type: 'triangle' }));
        break;
      case 'tension': {
        const c = this.ctx; const osc = c.createOscillator(); osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(70, t); osc.frequency.exponentialRampToValueAtTime(400, t + 2.4);
        const f = c.createBiquadFilter(); f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(3000, t + 2.4);
        const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.1, t + 2.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
        osc.connect(f).connect(g).connect(o); osc.start(t); osc.stop(t + 2.7);
        this.noiseHit(o, t, { type: 'bandpass', freq: 1200, gain: 0.06, dur: 2.4 });
        this.kick(o, t + 2.5, 1); this.bass808(o, t + 2.5, 26, 1.5, 0.6);
        break;
      }
      case 'day':
        [67, 72, 76, 79].forEach((n, i) => this.bell(o, t + i * 0.1, n, { gain: 0.07, dur: 2 }));
        break;
      case 'night':
        this.bass808(o, t, 26, 2.5, 0.5);
        this.bell(o, t, 62, { gain: 0.08, dur: 3, vibrato: 4, wet: 0.9 });
        break;
      case 'turn':
        [79, 86].forEach((n, i) => this.bell(o, t + i * 0.1, n, { gain: 0.1, dur: 0.7 }));
        break;
      case 'vote':
        this.kick(o, t, 0.6); this.noiseHit(o, t, { type: 'bandpass', freq: 2000, gain: 0.3, dur: 0.06 });
        break;
      case 'chat':
        this.bell(o, t, 91, { gain: 0.04, dur: 0.25, wet: 0.2 });
        break;
      case 'click':
        this.bell(o, t, 86, { gain: 0.03, dur: 0.1, wet: 0 });
        break;
    }
  }
}

export const audio = new AudioEngine();
