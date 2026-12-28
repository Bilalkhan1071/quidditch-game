import * as THREE from 'three';
import { CONFIG, TEAMS } from '../config';
import { Crowd } from '../audio/crowd';
import { Sound } from '../audio/sound';
import { Controls } from '../input/controls';
import { createBludgerView, createQuaffleView, SnitchView, type BallView } from '../render/ballView';
import { ChaseCamera } from '../render/chaseCamera';
import { PitchView } from '../render/pitchView';
import { RefereeView } from '../render/refereeView';
import { RiderView } from '../render/riderView';
import { Stage } from '../render/stage';
import { Wind } from '../render/wind';
import { aimOrigin, cancelActions } from '../sim/actions';
import { Brain } from '../sim/ai/brain';
import { createPractice } from '../sim/practice';
import { maySteer } from '../sim/referee';
import type { Bludger, Rider, RiderCommand, Role, World } from '../sim/types';
import { length, sub, type Vec3 } from '../sim/vec3';
import { createWorld, idle, stepWorld } from '../sim/world';
import { Hud } from '../ui/hud';
import { Menus } from '../ui/menus';
import { FixedStep } from './fixedStep';
import { loadSettings } from './settings';

type Mode = 'menu' | 'playing' | 'paused' | 'results';

/** Owns the current mode and connects input, simulation, AI, rendering and menus. */
export class App {
  private mode: Mode = 'menu';
  private capturing = false;
  private readonly settings = loadSettings();
  private readonly stage: Stage;
  private readonly camera = new ChaseCamera();
  private readonly wind = new Wind();
  private readonly sound: Sound;
  private readonly referee = new RefereeView();
  /** A full match, or a drill for one position. */
  private session: 'match' | 'practice' = 'match';
  private readonly controls: Controls;
  private readonly hud: Hud;
  private readonly menus: Menus;
  private readonly clock = new FixedStep(CONFIG.sim.hz, CONFIG.sim.maxStepsPerFrame);
  private world!: World;
  private brain!: Brain;
  private pitchView!: PitchView;
  private quaffle!: BallView;
  private bludgers: BallView[] = [];
  private snitch!: SnitchView;
  /** Seconds since the Snitch was caught. */
  private sinceOver = 0;
  private tally = { goals: 0, steals: 0, saves: 0, hits: 0 };
  private riders: RiderView[] = [];
  /** Which rider the player controls. */
  private me = 0;
  private command: RiderCommand = idle();
  private locked = false;
  /** The Bludger a locked Beater is watching. */
  private watched: Bludger | null = null;
  private lastFrame = 0;
  /** Seconds of animation time; stands still while paused. */
  private time = 0;
  private fps = 60;

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    const debug = new URLSearchParams(location.search).has('debug');
    this.stage = new Stage(canvas);
    this.stage.scene.add(this.wind.lines, this.referee.root);
    this.sound = new Sound(this.settings.volume);
    this.controls = new Controls(canvas, this.settings);
    this.controls.onReleased = () => this.pause();
    this.hud = new Hud(this.settings, debug);
    this.menus = new Menus(this.settings, {
      start: () => {
        this.session = 'match';
        void this.play(true);
      },
      practise: () => {
        this.session = 'practice';
        void this.play(true);
      },
      volumeChanged: () => this.sound.setVolume(this.settings.volume),
      resume: () => void this.play(false),
      restart: () => void this.play(true),
      quit: () => this.quit(),
      worldChanged: () => this.resetWorld(),
    });
    ui.append(this.hud.root, this.menus.root);

    this.resetWorld();
    this.menus.show('start');
    Crowd.prepare();
    this.stage.resize(this.camera.camera);
    addEventListener('resize', () => this.stage.resize(this.camera.camera));
    // Hook for the browser smoke test.
    if (debug) Object.assign(window, { quidditch: this });
    requestAnimationFrame((t) => {
      this.lastFrame = t;
      this.frame(t);
    });
  }

  private resetWorld(): void {
    const { team, role, difficulty, pitchScale, fouls } = this.settings;
    const seed = Math.floor(Math.random() * 2 ** 31);
    const newPitch = this.world?.pitch.scale !== pitchScale;
    this.world = this.session === 'practice'
      ? createPractice(role, team, pitchScale, seed, difficulty)
      : createWorld(pitchScale, seed, difficulty, fouls);
    this.menus.practising = this.session === 'practice';
    this.referee.root.visible = this.session === 'match';
    if (newPitch) {
      this.pitchView?.dispose();
      this.pitchView = new PitchView(this.world.pitch);
      this.stage.scene.add(this.pitchView.group);
    }
    // The chosen difficulty applies to opponents; teammates stay the same.
    const mate = CONFIG.ai.teammateLevel;
    this.brain = new Brain(team === 0 ? [mate, difficulty] : [difficulty, mate]);

    for (const view of this.riders) view.dispose();
    this.riders = this.world.riders.map((r) => new RiderView(TEAMS[r.team], r));
    this.quaffle?.dispose();
    this.quaffle = createQuaffleView(this.world.quaffle.pos);
    for (const view of this.bludgers) view.dispose();
    this.bludgers = this.world.bludgers.map((b) => createBludgerView(b.pos));
    this.snitch?.dispose();
    this.snitch = new SnitchView(this.world.quaffle.pos);
    this.sinceOver = 0;
    this.tally = { goals: 0, steals: 0, saves: 0, hits: 0 };
    this.stage.scene.add(this.quaffle.root, this.snitch.root, ...this.bludgers.map((v) => v.root), ...this.riders.map((v) => v.root));

    this.locked = false;
    this.watched = null;
    this.hud.reset();
    // Start as the middle Chaser, who lines up closest to the Quaffle.
    const slot = role === 'chaser' ? 1 : 0;
    this.takeControl(this.world.riders.find((r) => r.team === team && r.role === role && r.slot === slot)!);
    this.clock.reset();
  }

  private takeControl(r: Rider): void {
    // Drop half-finished actions on both sides, so the swap never throws the Quaffle.
    cancelActions(this.world.riders[this.me]);
    cancelActions(r);
    this.me = r.id;
    this.world.player = r.id;
    this.controls.aimAt(r.flight.yaw, r.flight.pitch);
    this.command = idle(r.flight.yaw, r.flight.pitch);
  }

  /** Switch position. Pressing the same position again moves to the next player in it. */
  private switchTo(role: Role): void {
    // Drills are for one position, and a penalty is between the two riders already chosen.
    if (this.world.practice || this.world.phase === 'penalty') return;
    const now = this.world.riders[this.me];
    const options = this.world.riders.filter((r) => r.team === now.team && r.role === role);
    if (now.role === role) {
      const next = options[(options.indexOf(now) + 1) % options.length];
      if (next !== now) this.takeControl(next);
      return;
    }
    const toBall = (r: Rider) => length(sub(r.flight.pos, this.world.quaffle.pos));
    this.takeControl(options.reduce((a, b) => (toBall(b) < toBall(a) ? b : a)));
  }

  /** Where the ball for this position is, or null if there is nothing to watch right now. */
  private lockTarget(me: Rider): Vec3 | null {
    const { quaffle, bludgers, snitch } = this.world;
    if (me.role === 'seeker') return snitch && snitch.show !== 'hidden' ? snitch.pos : null;
    // The lock waits while you carry the Quaffle, so you can aim freely.
    if (me.role !== 'beater') return quaffle.holder === me.id ? null : quaffle.pos;
    const away = (b: Bludger) => length(sub(b.pos, me.flight.pos));
    // Change Bludger only when another is clearly closer, so the view does not flicker.
    for (const b of bludgers) if (!this.watched || away(b) < away(this.watched) - 8) this.watched = b;
    // While winding up, let go so the swing can be aimed.
    return me.act.charging ? null : this.watched?.pos ?? null;
  }

  private async play(fresh: boolean): Promise<void> {
    // Taking the pointer can be retried for a second or two; ignore extra clicks meanwhile.
    if (this.capturing) return;
    this.capturing = true;
    this.sound.start();
    const captured = await this.controls.capture();
    this.capturing = false;
    if (!captured) {
      this.sound.stop();
      const screen = ({ menu: 'start', playing: 'pause', paused: 'pause', results: 'results' } as const)[this.mode];
      this.menus.show(screen, 'The browser did not hand over the mouse. Try again.');
      return;
    }
    if (fresh) this.resetWorld();
    // Buttons were released when the game paused; do not treat that as letting go of a shot.
    else cancelActions(this.world.riders[this.me]);
    this.mode = 'playing';
    this.menus.show('none');
    this.hud.root.hidden = false;
  }

  private pause(): void {
    if (this.mode !== 'playing') return;
    if (this.world.result) return this.showResults();
    if (this.world.phase === 'over') return this.showDrill();
    this.mode = 'paused';
    this.sound.stop();
    this.menus.show('pause');
  }

  private showResults(): void {
    const { result, riders, score, time } = this.world;
    if (!result) return;
    this.sound.stop();
    // Change mode first, so letting go of the mouse does not count as pausing.
    this.mode = 'results';
    this.controls.release();
    this.hud.root.hidden = true;
    const { goals, steals, saves, hits } = this.tally;
    const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : []);
    this.menus.showResults({
      score, winner: result.winner, seconds: time, caughtByMe: result.caughtBy === this.me,
      myTeam: riders[this.me].team, snitchTeam: riders[result.caughtBy].team,
      mine: [...count(goals, 'goal'), ...count(steals, 'steal'), ...count(saves, 'save'), ...count(hits, 'Bludger hit')],
    });
  }

  private showDrill(): void {
    const { role, goal, missed } = this.world.practice!;
    this.mode = 'results';
    this.sound.stop();
    this.controls.release();
    this.hud.root.hidden = true;
    const what = { chaser: ['goals', 'misses'], keeper: ['saves', 'goals let in'], beater: ['hits', 'misses'], seeker: ['catches', 'misses'] }[role];
    this.menus.showDrill({
      title: 'Practice done',
      text: `${goal} ${what[0]}${missed ? `, with ${missed} ${what[1]}` : ''}. Go again, or take it into a match.`,
    });
  }

  /** Remember what the player did, whichever positions they played. */
  private countMine(): void {
    for (const e of this.world.events) {
      if (e.type === 'goal' && e.scorer === this.me && e.team === this.world.riders[this.me].team) this.tally.goals++;
      if (e.type === 'steal' && e.rider === this.me) this.tally.steals++;
      if (e.type === 'save' && e.rider === this.me) this.tally.saves++;
      if (e.type === 'knock' && e.by === this.me && this.world.riders[e.rider].team !== this.world.riders[this.me].team) this.tally.hits++;
    }
  }

  private quit(): void {
    this.mode = 'menu';
    this.session = 'match';
    this.hud.root.hidden = true;
    this.resetWorld();
    this.menus.show('start');
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.25, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;

    // Behind a pause or the results the scene is still, so skip simulation and keep the last pose.
    if (this.mode === 'menu' || this.mode === 'playing') {
      this.time += dt;
      const alpha = this.clock.advance(dt, (step) => this.tick(step));
      for (const view of this.riders) view.update(alpha, this.time, dt);
      this.quaffle.update(alpha);
      this.referee.update(alpha, this.time, dt);
      for (const view of this.bludgers) view.update(alpha);
      this.snitch.update(alpha);
      this.snitch.flutter(this.world.snitch !== null && this.world.snitch.show !== 'hidden', this.time);
      this.updateCamera(dt);
      this.finish(dt);
    }
    this.stage.render(this.camera.camera, dt);
  }

  /** After the catch, hold for a moment, then show the results (or start another exhibition). */
  private finish(dt: number): void {
    if (this.world.phase !== 'over') return;
    this.sinceOver += dt;
    if (this.sinceOver < CONFIG.camera.resultsDelay * (this.world.practice ? 0.5 : 1)) return;
    if (this.world.practice) this.showDrill();
    else if (this.mode === 'playing') this.showResults();
    else this.resetWorld();
  }

  private tick(dt: number): void {
    const playing = this.mode === 'playing';
    if (playing) {
      if (this.controls.tapped('lockCamera')) this.locked = !this.locked;
      if (this.controls.tapped('playChaser')) this.switchTo('chaser');
      else if (this.controls.tapped('playBeater')) this.switchTo('beater');
      else if (this.controls.tapped('playKeeper')) this.switchTo('keeper');
      else if (this.controls.tapped('playSeeker')) this.switchTo('seeker');
    }
    // Behind the menu, AI plays both sides as an exhibition.
    const commands = this.brain.commands(this.world, playing ? this.me : null, dt);
    if (playing) {
      this.command = this.controls.command();
      commands.set(this.me, this.command);
    }
    stepWorld(this.world, commands, dt);
    const { riders, quaffle, bludgers, events } = this.world;
    for (const r of riders) this.riders[r.id].capture(r, quaffle.holder === r.id);
    this.quaffle.capture(quaffle.pos);
    bludgers.forEach((b, i) => this.bludgers[i].capture(b.pos));
    this.referee.capture(quaffle.pos, this.world.pitch.halfWidth, dt);
    const { snitch } = this.world;
    if (snitch) {
      if (events.some((e) => e.type === 'snitchSeen')) this.snitch.snap(snitch.pos);
      else this.snitch.capture(snitch.pos);
    }
    if (!playing) return;
    // Moved to a mark: face the way the rider now faces, not where the mouse was pointing.
    if (events.some((e) => e.type === 'setPiece' || (e.type === 'penalty' && maySteer(this.world, riders[this.me])))) {
      this.controls.aimAt(riders[this.me].flight.yaw, 0);
    }
    this.sound.play(events, this.world, riders[this.me]);
    this.countMine();
    this.hud.announce(events, this.world, riders[this.me]);
  }

  private updateCamera(dt: number): void {
    const { pitch, riders } = this.world;
    const me = riders[this.me];
    const at = this.riders[this.me].root.position;
    const camera = this.camera.camera;
    if (this.mode === 'menu') {
      this.camera.orbit(this.time, pitch);
      this.wind.lines.visible = false;
      this.stage.follow(camera, new THREE.Vector3());
      // Far from any rider, so the boundary curtain stays hidden.
      this.pitchView.update({ x: 0, y: -1000, z: 0 });
      return;
    }
    const target = this.locked ? this.lockTarget(me) : null;
    if (target) {
      const d = sub(target, aimOrigin(me));
      if (length(d) > 2) this.controls.track(Math.atan2(d.z, d.x), Math.atan2(d.y, Math.hypot(d.x, d.z)), dt);
    }
    const { aimYaw, aimPitch } = this.controls;
    // Watch a penalty that is between two other riders from behind the one taking it.
    const { penalty, phase } = this.world;
    const taker = phase === 'penalty' && penalty && !maySteer(this.world, me) ? riders[penalty.taker] : null;
    if (taker) this.camera.follow(this.riders[taker.id].root.position, taker, taker.flight.yaw, taker.flight.pitch * 0.5, false, pitch, dt);
    else this.camera.follow(at, me, aimYaw, aimPitch, this.controls.isHeld('lookBehind'), pitch, dt);
    camera.updateMatrixWorld();
    this.sound.frame(this.world, me, dt);
    this.wind.update(at, me.flight.vel);
    this.stage.follow(camera, at);
    this.pitchView.update(at);
    this.hud.update({
      world: this.world, me, camera, quaffle: this.quaffle.root.position,
      bludgers: this.bludgers.map((v) => v.root.position), snitch: this.snitch.root.position, locked: this.locked, fps: this.fps,
      command: { ...this.command, aimYaw, aimPitch },
    });
  }
}
