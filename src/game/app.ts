import * as THREE from 'three';
import { CONFIG, TEAMS } from '../config';
import { Controls } from '../input/controls';
import { createBludgerView, createQuaffleView, type BallView } from '../render/ballView';
import { ChaseCamera } from '../render/chaseCamera';
import { PitchView } from '../render/pitchView';
import { RiderView } from '../render/riderView';
import { Stage } from '../render/stage';
import { Wind } from '../render/wind';
import { aimOrigin, cancelActions } from '../sim/actions';
import { Brain } from '../sim/ai/brain';
import type { Bludger, Rider, RiderCommand, Role, World } from '../sim/types';
import { length, sub, type Vec3 } from '../sim/vec3';
import { createWorld, idle, stepWorld } from '../sim/world';
import { Hud } from '../ui/hud';
import { Menus } from '../ui/menus';
import { FixedStep } from './fixedStep';
import { loadSettings } from './settings';

type Mode = 'menu' | 'playing' | 'paused';

/** Owns the current mode and connects input, simulation, AI, rendering and menus. */
export class App {
  private mode: Mode = 'menu';
  private capturing = false;
  private readonly settings = loadSettings();
  private readonly stage: Stage;
  private readonly camera = new ChaseCamera();
  private readonly wind = new Wind();
  private readonly controls: Controls;
  private readonly hud: Hud;
  private readonly menus: Menus;
  private readonly clock = new FixedStep(CONFIG.sim.hz, CONFIG.sim.maxStepsPerFrame);
  private world!: World;
  private brain!: Brain;
  private pitchView!: PitchView;
  private quaffle!: BallView;
  private bludgers: BallView[] = [];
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
    this.stage.scene.add(this.wind.lines);
    this.controls = new Controls(canvas, this.settings);
    this.controls.onReleased = () => this.pause();
    this.hud = new Hud(this.settings, debug);
    this.menus = new Menus(this.settings, {
      start: () => void this.play(true),
      resume: () => void this.play(false),
      restart: () => void this.play(true),
      quit: () => this.quit(),
      worldChanged: () => this.resetWorld(),
    });
    ui.append(this.hud.root, this.menus.root);

    this.resetWorld();
    this.menus.show('start');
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
    const { team, role, difficulty, pitchScale } = this.settings;
    const newPitch = this.world?.pitch.scale !== pitchScale;
    this.world = createWorld(pitchScale, Math.floor(Math.random() * 2 ** 31), CONFIG.bludger.pace[difficulty]);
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
    this.stage.scene.add(this.quaffle.root, ...this.bludgers.map((v) => v.root), ...this.riders.map((v) => v.root));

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
    this.controls.aimAt(r.flight.yaw, r.flight.pitch);
    this.command = idle(r.flight.yaw, r.flight.pitch);
  }

  /** Switch position. Pressing the same position again moves to the next player in it. */
  private switchTo(role: Role): void {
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
    const { quaffle, bludgers } = this.world;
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
    const captured = await this.controls.capture();
    this.capturing = false;
    if (!captured) {
      this.menus.show(this.mode === 'menu' ? 'start' : 'pause', 'The browser did not hand over the mouse. Try again.');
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
    this.mode = 'paused';
    this.menus.show('pause');
  }

  private quit(): void {
    this.mode = 'menu';
    this.hud.root.hidden = true;
    this.resetWorld();
    this.menus.show('start');
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.25, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;

    // While paused the scene is still, so skip simulation and keep the last pose.
    if (this.mode !== 'paused') {
      this.time += dt;
      const alpha = this.clock.advance(dt, (step) => this.tick(step));
      for (const view of this.riders) view.update(alpha, this.time, dt);
      this.quaffle.update(alpha);
      for (const view of this.bludgers) view.update(alpha);
      this.updateCamera(dt);
    }
    this.stage.render(this.camera.camera, dt);
  }

  private tick(dt: number): void {
    const playing = this.mode === 'playing';
    if (playing) {
      if (this.controls.tapped('lockCamera')) this.locked = !this.locked;
      if (this.controls.tapped('playChaser')) this.switchTo('chaser');
      else if (this.controls.tapped('playBeater')) this.switchTo('beater');
      else if (this.controls.tapped('playKeeper')) this.switchTo('keeper');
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
    if (playing) this.hud.announce(events, this.world, riders[this.me]);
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
    this.camera.follow(at, me, aimYaw, aimPitch, this.controls.isHeld('lookBehind'), pitch, dt);
    camera.updateMatrixWorld();
    this.wind.update(at, me.flight.vel);
    this.stage.follow(camera, at);
    this.pitchView.update(at);
    this.hud.update({
      world: this.world, me, camera, quaffle: this.quaffle.root.position,
      bludgers: this.bludgers.map((v) => v.root.position), locked: this.locked, fps: this.fps,
      command: { ...this.command, aimYaw, aimPitch },
    });
  }
}
