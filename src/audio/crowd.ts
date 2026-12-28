import { CONFIG } from '../config';
import { goalSide, type TeamId } from '../sim/pitch';
import { other, type GameEvent, type World } from '../sim/types';
import type { Clip, Recording } from './crowdWorker';
import { VOICE_RATE } from './voices';

const C = CONFIG.audio.crowd;

/** How gripping play is right now, 0 to 1. The crowd gets louder as this rises. */
export function tension(w: World): number {
  if (w.phase === 'penalty') return 0.8;
  if (w.phase !== 'play') return 0;
  let level = 0;
  const { holder } = w.quaffle;
  if (holder !== null) {
    const r = w.riders[holder];
    // How far a Chaser has come from halfway to the hoops they attack.
    const progress = (r.flight.pos.x * goalSide(other(r.team))) / w.pitch.hoopX;
    if (r.role === 'chaser') level = Math.max(0, Math.min(1, progress)) * 0.7;
    if (r.act.charging && r.role === 'chaser') level += 0.2;
  } else if (w.quaffle.flight === 'shot') level = 0.8;
  if (w.snitch?.show === 'sighting') level = Math.max(level, 0.75);
  return Math.min(1, level);
}

const LOOPS = ['murmur', 'roar', 'applause'] as const;
type Loop = (typeof LOOPS)[number];

/** The spectators: a constant murmur, a roar that follows play, and reactions to what happens. */
export class Crowd {
  private static readonly clips = new Map<Clip, AudioBuffer>();
  private static worker: Worker | null = null;

  /** Continuous sounds; each starts playing once its recording is ready. */
  private readonly loops: Record<Loop, GainNode>;
  private readonly playing = new Set<Loop>();
  /** Excitement left over from the last big moment; fades with time. */
  private cheering = 0;
  private clapping = 0;
  private nextChant: number = C.firstChant;

  constructor(private readonly ctx: AudioContext, private readonly out: AudioNode) {
    Crowd.prepare();
    const silent = () => {
      const gain = new GainNode(ctx, { gain: 0 });
      gain.connect(out);
      return gain;
    };
    this.loops = { murmur: silent(), roar: silent(), applause: silent() };
  }

  /** Start recording in the background. Safe to call more than once. */
  static prepare(): void {
    if (Crowd.worker) return;
    Crowd.worker = new Worker(new URL('./crowdWorker.ts', import.meta.url), { type: 'module' });
    Crowd.worker.onmessage = ({ data }: MessageEvent<Recording>) => {
      const buffer = new AudioBuffer({ length: data.left.length, numberOfChannels: 2, sampleRate: VOICE_RATE });
      buffer.copyToChannel(data.left, 0);
      buffer.copyToChannel(data.right, 1);
      Crowd.clips.set(data.clip, buffer);
    };
  }

  /** How many of the recordings are ready. */
  static get ready(): number {
    return Crowd.clips.size;
  }

  private startLoops(): void {
    for (const name of LOOPS) {
      const buffer = Crowd.clips.get(name);
      if (!buffer || this.playing.has(name)) continue;
      const source = new AudioBufferSourceNode(this.ctx, { buffer, loop: true });
      source.connect(this.loops[name]);
      source.start(0, Math.random() * 3);
      this.playing.add(name);
    }
  }

  /** Follow play. Call once per frame. */
  frame(w: World, dt: number): void {
    if (this.playing.size < LOOPS.length) this.startLoops();
    const now = this.ctx.currentTime;
    // Only a few people turn up to watch practice.
    const size = w.practice ? C.practiceShare : 1;
    const grip = tension(w);
    this.cheering = Math.max(0, this.cheering - dt / C.cheerSeconds);
    this.clapping = Math.max(0, this.clapping - dt / C.clapSeconds);
    this.loops.murmur.gain.setTargetAtTime(C.murmur * size * (1 + grip * 0.6), now, 0.4);
    // Rises quickly with a cheer and slowly with tension.
    this.loops.roar.gain.setTargetAtTime(C.roar * size * Math.min(1, grip * grip * 0.3 + this.cheering), now, this.cheering > 0.3 ? 0.12 : 0.6);
    this.loops.applause.gain.setTargetAtTime(C.applause * size * Math.min(1, this.clapping), now, 0.25);

    if (w.phase !== 'play' || w.practice) return;
    this.nextChant -= dt;
    // Chants belong to the quieter stretches.
    if (this.nextChant > 0 || grip > 0.6 || this.cheering > 0.2) return;
    this.nextChant = C.chantGap[0] + Math.random() * (C.chantGap[1] - C.chantGap[0]);
    this.chant(Math.random() < 0.5 ? 0 : 1);
  }

  react(e: GameEvent, myTeam: TeamId): void {
    switch (e.type) {
      case 'release': this.cheer(0.7); break;
      case 'goal':
        this.cheer(e.team === myTeam ? 1.5 : 1);
        this.clapping = 1.2;
        if (e.team !== myTeam) this.once('aww', 0.5);
        // The scoring side starts up a song soon after.
        this.nextChant = 3.5;
        break;
      case 'save': this.once('ooh', 1); this.clapping = Math.max(this.clapping, 0.8); break;
      case 'steal': this.cheer(0.35); break;
      case 'knock': case 'crash': this.once('ooh', 0.8); break;
      case 'foul': this.once('aww', 1); break;
      case 'penaltyMissed': this.once('aww', 0.9); break;
      case 'snitchSeen': this.once('ooh', e.catchable ? 1 : 0.6); if (e.catchable) this.cheer(0.4); break;
      case 'snitchCaught': this.cheer(2.4); this.clapping = 2; break;
      case 'drill': if (e.success) this.clapping = 0.8; break;
      default: break;
    }
  }

  private cheer(strength: number): void {
    this.cheering = Math.min(2.4, Math.max(this.cheering, strength));
  }

  private lastGasp = -9;
  private once(clip: 'ooh' | 'aww', volume: number): void {
    // Several things can happen at once; one reaction is enough.
    if (this.ctx.currentTime - this.lastGasp < 1.2) return;
    this.lastGasp = this.ctx.currentTime;
    this.playClip(clip, volume * C.gasp, 0);
  }

  /** Sung from the end of the stadium where that team's supporters sit. */
  private chant(team: TeamId): void {
    this.playClip(team === 0 ? 'chant0' : 'chant1', C.chant, team === 0 ? -0.45 : 0.45);
  }

  private playClip(clip: Clip, volume: number, pan: number): void {
    const buffer = Crowd.clips.get(clip);
    if (!buffer) return;
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: 0.96 + Math.random() * 0.08 });
    source.connect(new GainNode(this.ctx, { gain: volume })).connect(new StereoPannerNode(this.ctx, { pan })).connect(this.out);
    source.start();
  }
}
