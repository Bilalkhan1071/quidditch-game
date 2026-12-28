import { CONFIG } from '../config';
import { speedOf } from '../sim/flight';
import type { GameEvent, Rider, World } from '../sim/types';
import { length, sub, type Vec3 } from '../sim/vec3';
import { Crowd } from './crowd';

const A = CONFIG.audio;

/** Every sound is synthesised here with Web Audio; there are no audio files. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  /** Continuous sounds, faded in and out as play changes. */
  private wind!: GainNode;
  private windTone!: BiquadFilterNode;
  private crowd!: Crowd;
  private whoosh!: GainNode;
  private shimmer!: GainNode;

  constructor(private volume: number) {}

  /** Browsers only allow sound after a click or key press, so call this from one. */
  start(): void {
    try {
      this.ctx ??= this.build();
      void this.ctx.resume();
    } catch {
      // No audio device or no support: the game is fully playable without it.
      this.ctx = null;
    }
  }

  /** Silence while paused or in menus. */
  stop(): void {
    void this.ctx?.suspend();
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.ctx) this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.03);
  }

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Adjust the continuous sounds. Call once per frame. */
  frame(w: World, me: Rider, dt: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const ease = (g: AudioParam, v: number) => g.setTargetAtTime(v, now, 0.08);
    const pace = Math.min(1, speedOf(me.flight) / CONFIG.flight.boostSpeed);
    ease(this.wind.gain, pace * pace * A.wind);
    ease(this.windTone.frequency, 300 + pace * 1100);
    this.crowd.frame(w, dt);
    const bludger = Math.min(...w.bludgers.map((b) => length(sub(b.pos, me.flight.pos))), Infinity);
    ease(this.whoosh.gain, w.phase === 'play' ? closeness(bludger, 26) * A.bludger : 0);
    const s = w.snitch;
    ease(this.shimmer.gain, s && s.show !== 'hidden' && w.phase === 'play' ? closeness(length(sub(s.pos, me.flight.pos)), 40) * A.snitch : 0);
  }

  /** Play whatever this tick's events call for. */
  play(events: readonly GameEvent[], w: World, me: Rider): void {
    if (!this.ctx) return;
    for (const e of events) {
      this.crowd.react(e, me.team);
      const at = 'rider' in e ? this.near(w.riders[e.rider].flight.pos, me) : 1;
      switch (e.type) {
        case 'release': this.whistle(1); break;
        case 'goal': this.bell(); break;
        case 'foul': this.whistle(2); break;
        case 'penalty': this.whistle(1); break;
        case 'out': this.whistle(1); break;
        case 'throw': this.swish(at * 0.5, 900); break;
        case 'catch': this.thud(at * 0.45, 190); break;
        case 'steal': this.thud(at * 0.6, 240); break;
        case 'save': case 'punch': this.thud(at * 0.7, 150); break;
        case 'barge': this.thud(at * 0.7, 110); break;
        case 'bat': this.crack(at * (e.double ? 1 : 0.75)); break;
        case 'knock': case 'crash': this.thud(at, 70); this.crack(at * 0.4); break;
        case 'dive': case 'feint': this.swish(at * 0.4, 500); break;
        case 'snitchSeen': this.chime([1568, 2093]); break;
        case 'snitchCaught': this.chime([1047, 1319, 1568, 2093]); break;
        case 'drill': if (e.success) this.chime([784, 1175]); break;
        default: break;
      }
    }
  }

  private near = (p: Vec3, me: Rider): number => closeness(length(sub(p, me.flight.pos)), A.hearing);

  private build(): AudioContext {
    const ctx = new AudioContext();
    this.master = new GainNode(ctx, { gain: this.volume });
    // Keeps a cheer, a whistle and a hit at once from distorting.
    this.master.connect(new DynamicsCompressorNode(ctx, { threshold: -14, ratio: 6 })).connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const loop = (filter: BiquadFilterNode): GainNode => {
      const gain = new GainNode(ctx, { gain: 0 });
      const source = new AudioBufferSourceNode(ctx, { buffer: this.noise, loop: true });
      source.connect(filter).connect(gain).connect(this.master);
      source.start();
      return gain;
    };
    this.windTone = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 300, Q: 0.7 });
    this.wind = loop(this.windTone);
    this.crowd = new Crowd(ctx, this.master);

    // A Bludger whooshes, tumbling as it flies; the Snitch's wings shimmer high.
    const rush = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 520, Q: 1.1 });
    this.whoosh = loop(rush);
    const tumble = new OscillatorNode(ctx, { frequency: 7 });
    tumble.connect(new GainNode(ctx, { gain: 260 })).connect(rush.frequency);
    tumble.start();
    this.shimmer = new GainNode(ctx, { gain: 0 });
    const wings = new GainNode(ctx, { gain: 0.5 });
    const beat = new OscillatorNode(ctx, { frequency: 24 });
    beat.connect(new GainNode(ctx, { gain: 0.5 })).connect(wings.gain);
    const tone = new OscillatorNode(ctx, { type: 'triangle', frequency: 3300 });
    tone.connect(wings).connect(this.shimmer).connect(this.master);
    beat.start();
    tone.start();
    return ctx;
  }

  /** A gain that rises quickly, fades out and disconnects with its source. */
  private envelope(volume: number, seconds: number, delay = 0, attack = 0.004): GainNode {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, volume), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    g.connect(this.master);
    return g;
  }

  private tone(type: OscillatorType, from: number, to: number, volume: number, seconds: number, delay = 0): OscillatorNode {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = new OscillatorNode(ctx, { type, frequency: from });
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + seconds);
    o.connect(this.envelope(volume, seconds, delay));
    o.start(t);
    o.stop(t + seconds);
    return o;
  }

  private burst(filter: BiquadFilterOptions, volume: number, seconds: number, attack = 0.004): BiquadFilterNode {
    const ctx = this.ctx!;
    const source = new AudioBufferSourceNode(ctx, { buffer: this.noise });
    const f = new BiquadFilterNode(ctx, filter);
    source.connect(f).connect(this.envelope(volume, seconds, 0, attack));
    source.start(ctx.currentTime, Math.random());
    source.stop(ctx.currentTime + seconds);
    return f;
  }

  private thud(volume: number, pitch: number): void {
    if (volume < 0.02) return;
    this.tone('sine', pitch, pitch * 0.45, volume * 0.8, 0.2);
    this.burst({ type: 'lowpass', frequency: 700 }, volume * 0.35, 0.08);
  }

  private crack(volume: number): void {
    if (volume < 0.02) return;
    this.burst({ type: 'bandpass', frequency: 1900, Q: 1.2 }, volume * 0.9, 0.09);
    this.tone('triangle', 720, 240, volume * 0.5, 0.1);
  }

  private swish(volume: number, pitch: number): void {
    if (volume < 0.02) return;
    const f = this.burst({ type: 'bandpass', frequency: pitch, Q: 1.6 }, volume, 0.28, 0.07);
    f.frequency.exponentialRampToValueAtTime(pitch * 2.4, this.ctx!.currentTime + 0.25);
  }

  private whistle(blasts: number): void {
    for (let i = 0; i < blasts; i++) {
      const delay = i * 0.26;
      const o = this.tone('square', 2350, 2300, 0.07, i === blasts - 1 ? 0.55 : 0.2, delay);
      // The pea in a referee's whistle makes it warble.
      const warble = new OscillatorNode(this.ctx!, { frequency: 32 });
      warble.connect(new GainNode(this.ctx!, { gain: 130 })).connect(o.frequency);
      warble.start();
      warble.stop(this.ctx!.currentTime + delay + 0.6);
    }
  }

  private bell(): void {
    for (const [pitch, volume] of [[523, 0.22], [1046, 0.1], [1412, 0.06]]) this.tone('sine', pitch, pitch * 0.995, volume, 1.5);
  }

  private chime(notes: number[]): void {
    notes.forEach((n, i) => this.tone('sine', n, n * 1.002, 0.12, 0.5, i * 0.08));
  }
}

/** 1 right here, fading to 0 at the given range. */
const closeness = (distance: number, range: number): number => Math.max(0, 1 - distance / range) ** 1.5;
