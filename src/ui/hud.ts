import * as THREE from 'three';
import { CONFIG, TEAMS } from '../config';
import type { Settings } from '../game/settings';
import { keyName, type Action } from '../input/bindings';
import { choosePass, holds } from '../sim/actions';
import { distanceOutside } from '../sim/pitch';
import type { GameEvent, Rider, RiderCommand, World } from '../sim/types';
import type { Vec3 } from '../sim/vec3';
import { el } from './dom';

export interface HudFrame {
  world: World;
  me: Rider;
  command: RiderCommand;
  camera: THREE.PerspectiveCamera;
  /** Drawn position of the Quaffle, which is smoother than the simulated one. */
  quaffle: THREE.Vector3;
  locked: boolean;
  fps: number;
}

/** In-match display. Reads the simulation, never changes it. */
export class Hud {
  readonly root: HTMLElement;
  private readonly scores = [el('b', {}, '0'), el('b', {}, '0')];
  private readonly holder = el('p', { className: 'holder' });
  private readonly stamina = el('i');
  private readonly staminaBar = el('div', { className: 'bar' }, this.stamina);
  private readonly dodge = el('i');
  private readonly power = el('i');
  private readonly powerMeter = el('div', { className: 'power' }, el('div', { className: 'bar' }, this.power));
  private readonly banner = el('p', { className: 'banner' });
  private readonly warning = el('p', { className: 'warning' });
  private readonly hint = el('div', { className: 'hint-keys' });
  private readonly position = el('p', { className: 'position' });
  private readonly ball = el('div', { className: 'ball' }, el('span'));
  private readonly arrow = el('div', { className: 'arrow' });
  private readonly mate = el('div', { className: 'mate' });
  private readonly debug = el('p', { className: 'debug' });
  private bannerUntil = 0;
  private readonly point = new THREE.Vector3();

  constructor(private readonly settings: Settings, private readonly showDebug: boolean) {
    const side = (i: 0 | 1) => {
      const badge = el('span', { className: 'badge' });
      badge.style.background = `#${TEAMS[i].primary.toString(16).padStart(6, '0')}`;
      return el('div', { className: `side side${i}` }, badge, el('span', {}, TEAMS[i].name), this.scores[i]);
    };
    this.banner.setAttribute('role', 'status');
    this.root = el('div', { className: 'hud', hidden: true },
      this.mate, this.ball, this.arrow,
      el('div', { className: 'reticle' }), this.powerMeter,
      el('div', { className: 'board' }, side(0), side(1), this.holder),
      this.banner, this.warning,
      el('div', { className: 'dials' },
        this.position,
        el('span', {}, 'Stamina'), this.staminaBar,
        el('span', {}, 'Barrel roll'), el('div', { className: 'bar small' }, this.dodge),
      ),
      this.hint, this.debug,
    );
  }

  /** Clear messages left over from an earlier match. */
  reset(): void {
    this.bannerUntil = 0;
  }

  /** Turn simulation events into short messages. */
  announce(events: readonly GameEvent[], w: World, me: Rider): void {
    for (const e of events) {
      if (e.type === 'release') this.say(w, 'Quaffle released!', 1.4);
      else if (e.type === 'goal') {
        const scorer = e.scorer === null ? null : w.riders[e.scorer];
        const own = scorer && scorer.team !== e.team;
        this.say(w, `${own ? 'Own goal' : 'Goal'}! 10 points to the ${TEAMS[e.team].name}`, 2.6);
      } else if (e.type === 'restart') this.say(w, `${e.team === me.team ? 'Your' : 'Their'} Keeper restarts play`, 1.8);
      else if (e.type === 'out') {
        this.say(w, `${e.carried ? 'Carried out of bounds' : 'Out of bounds'}: Quaffle to the ${TEAMS[e.to].name}`, 2.2);
      } else if (e.type === 'save') this.say(w, e.rider === me.id ? 'You saved it!' : 'Saved!', 1.4);
      else if (e.type === 'steal') {
        const by = w.riders[e.rider];
        this.say(w, by.id === me.id ? 'You stole the Quaffle!' : by.team === me.team ? 'Your team stole the Quaffle' : 'Quaffle stolen', 1.4);
      } else if (e.type === 'fake' && e.rider === me.id) this.say(w, 'Fake shot', 0.9);
      else if (e.type === 'barge' && e.rider === me.id) this.say(w, 'Shoulder barge!', 0.9);
      else if (e.type === 'throw' && e.rider === me.id && e.kind === 'reverse') this.say(w, 'Reverse Pass', 1.2);
      else if (e.type === 'throw' && e.rider === me.id && e.kind === 'ploy') this.say(w, 'Porskoff Ploy', 1.2);
    }
  }

  update({ world: w, me, command, camera, quaffle, locked, fps }: HudFrame): void {
    const q = w.quaffle;
    const mine = holds(w, me);
    this.scores.forEach((s, i) => setText(s, String(w.score[i])));
    setText(this.holder, this.holderText(w, me));
    setText(this.position, `${me.role === 'keeper' ? 'Keeper' : `Chaser ${me.slot + 1}`}${locked ? (mine ? ', camera lock waiting' : ', camera locked') : ''}`);

    const f = me.flight;
    this.stamina.style.transform = `scaleX(${f.stamina})`;
    this.staminaBar.classList.toggle('spent', f.exhausted);
    this.dodge.style.transform = `scaleX(${1 - f.dodgeCooldown / CONFIG.flight.dodgeCooldown})`;
    this.powerMeter.hidden = !me.act.charging;
    this.power.style.transform = `scaleX(${me.act.charge})`;

    const counting = w.phase === 'kickoff';
    this.banner.classList.toggle('count', counting);
    setText(this.banner, counting ? String(Math.ceil(w.phaseLeft)) : w.time < this.bannerUntil ? this.message : '');
    setText(this.warning, distanceOutside(w.pitch, f.pos) > 0 ? 'You are out of bounds'
      : f.pos.y > CONFIG.pitch.softCeiling ? 'Too high: the broom won’t climb much further' : '');

    this.markBall(camera, quaffle, mine);
    const choice = mine && !me.act.charging && w.phase === 'play' ? choosePass(w, me, command) : null;
    this.markMate(camera, choice && choice.mate.flight.pos, choice?.kind);
    this.updateHint(w, me, mine, command);
    if (this.showDebug) setText(this.debug, `${Math.round(fps)} fps, ${Math.round(Math.hypot(f.vel.x, f.vel.y, f.vel.z) * 3.6)} km/h`);
    // The marker waits quietly while the Quaffle is being awarded to someone.
    this.ball.classList.toggle('reserved', q.reserved !== null);
  }

  private message = '';
  private say(w: World, text: string, seconds: number): void {
    // Keep a goal on screen rather than letting a smaller message replace it.
    if (w.phase === 'goal' && w.time < this.bannerUntil && !/goal/i.test(text)) return;
    this.message = text;
    this.bannerUntil = w.time + seconds;
  }

  private holderText(w: World, me: Rider): string {
    const q = w.quaffle;
    if (q.reserved) return `Quaffle: waiting for the ${TEAMS[q.reserved.team].name}`;
    if (q.holder === null) return q.receiver === me.id ? 'Quaffle: coming to you!' : 'Quaffle: loose';
    if (q.holder === me.id) return 'Quaffle: you';
    const r = w.riders[q.holder];
    const who = r.role === 'keeper' ? 'Keeper' : `Chaser ${r.slot + 1}`;
    return `Quaffle: ${r.team === me.team ? 'your' : 'their'} ${who}`;
  }

  /** Screen position in pixels, and whether the point is actually in view. */
  private project(camera: THREE.PerspectiveCamera, p: Vec3): { x: number; y: number; visible: boolean } {
    this.point.set(p.x, p.y, p.z).applyMatrix4(camera.matrixWorldInverse);
    const behind = this.point.z > -0.1;
    this.point.applyMatrix4(camera.projectionMatrix);
    let { x, y } = this.point;
    if (behind) {
      // Points behind project upside down; flip and push them off screen.
      const n = Math.max(0.01, Math.hypot(x, y));
      x = (-x / n) * 2;
      y = (-y / n) * 2;
    }
    const visible = !behind && Math.abs(x) < 0.97 && Math.abs(y) < 0.95;
    return { x: (x + 1) * 0.5 * innerWidth, y: (1 - y) * 0.5 * innerHeight, visible };
  }

  private markBall(camera: THREE.PerspectiveCamera, p: THREE.Vector3, mine: boolean): void {
    const at = this.project(camera, p);
    this.ball.hidden = mine || !at.visible;
    this.arrow.hidden = mine || at.visible;
    if (mine) return;
    if (at.visible) {
      this.ball.style.transform = `translate(${at.x}px, ${at.y}px)`;
      setText(this.ball.firstElementChild!, `${Math.round(camera.position.distanceTo(p))} m`);
      return;
    }
    const dx = at.x - innerWidth / 2;
    const dy = at.y - innerHeight / 2;
    // Leave extra room at the top so the scoreboard never covers the arrow.
    const room = innerHeight / 2 - (dy < 0 ? 140 : 60);
    const k = Math.min((innerWidth / 2 - 60) / Math.max(1, Math.abs(dx)), room / Math.max(1, Math.abs(dy)));
    this.arrow.style.transform = `translate(${innerWidth / 2 + dx * k}px, ${innerHeight / 2 + dy * k}px) rotate(${Math.atan2(dy, dx)}rad)`;
  }

  private markMate(camera: THREE.PerspectiveCamera, pos: Vec3 | null, kind?: string): void {
    const at = pos && this.project(camera, { x: pos.x, y: pos.y + 1.6, z: pos.z });
    this.mate.hidden = !at?.visible;
    if (!at?.visible) return;
    this.mate.style.transform = `translate(${at.x}px, ${at.y}px)`;
    setText(this.mate, kind === 'ploy' ? 'Drop' : kind === 'reverse' ? 'Reverse' : 'Pass');
  }

  /** What the two mouse buttons do right now, using the player's own keys. */
  private updateHint(w: World, me: Rider, mine: boolean, command: RiderCommand): void {
    const lines: [Action, string][] = me.act.charging
      ? [['main', 'Release to throw'], ['secondary', 'Fake the shot']]
      : mine
        ? [['main', me.role === 'keeper' ? 'Hold for a long throw' : 'Hold to shoot'],
          ['secondary', command.behind ? 'Reverse Pass' : command.climb > 0 ? 'Drop to a teammate below' : 'Pass']]
        : me.role === 'keeper'
          ? [['main', 'Dive'], ['secondary', 'Hold for Starfish and Stick']]
          : [['main', w.quaffle.holder === null ? 'Reach to catch' : 'Reach to steal'], ['secondary', 'Shoulder barge']];
    const text = lines.map(([a, label]) => `${keyName(this.settings.bindings[a])}|${label}`).join('\n');
    if (this.hint.dataset.text === text) return;
    this.hint.dataset.text = text;
    this.hint.replaceChildren(...lines.flatMap(([a, label]) => [el('b', {}, keyName(this.settings.bindings[a])), el('span', {}, label)]));
  }
}

/** Avoid touching the page when nothing changed. */
function setText(node: Element, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}
