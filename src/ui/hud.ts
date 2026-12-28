import * as THREE from 'three';
import { CONFIG, TEAMS } from '../config';
import type { Settings } from '../game/settings';
import { keyName, type Action } from '../input/bindings';
import { choosePass, chooseWard, holds } from '../sim/actions';
import { chooseVictim } from '../sim/bludger';
import { distanceOutside } from '../sim/pitch';
import { isAstern, limits, maySteer, stoogers } from '../sim/referee';
import { rivalAlongside } from '../sim/snitch';
import type { GameEvent, Rider, RiderCommand, World } from '../sim/types';
import type { Vec3 } from '../sim/vec3';
import { el } from './dom';
import { FOULS } from './guide';

export interface HudFrame {
  world: World;
  me: Rider;
  command: RiderCommand;
  camera: THREE.PerspectiveCamera;
  /** Drawn position of the Quaffle, which is smoother than the simulated one. */
  quaffle: THREE.Vector3;
  bludgers: readonly THREE.Vector3[];
  snitch: THREE.Vector3;
  locked: boolean;
  fps: number;
}

const roleName = (r: Rider): string =>
  r.role === 'keeper' ? 'Keeper' : r.role === 'seeker' ? 'Seeker' : `${r.role === 'chaser' ? 'Chaser' : 'Beater'} ${r.slot + 1}`;

const distanceTo = (r: Rider, p: Vec3): number =>
  Math.hypot(p.x - r.flight.pos.x, p.y - r.flight.pos.y, p.z - r.flight.pos.z);

/** A ring around a ball in view, or an arrow at the screen edge when it is not. */
interface Marker {
  ring: HTMLElement;
  arrow: HTMLElement;
}

const createMarker = (kind: string): Marker => ({
  ring: el('div', { className: `ball ${kind}` }, el('span')),
  arrow: el('div', { className: `arrow ${kind}` }),
});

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
  private readonly snitch = createMarker('snitch');
  private readonly board: HTMLElement;
  private readonly objective = el('p', { className: 'objective' });
  /** Explains the latest foul while play is stopped. */
  private foul = '';
  private readonly cue = el('p', { className: 'cue' });
  private readonly banner = el('p', { className: 'banner' });
  private readonly warning = el('p', { className: 'warning' });
  private readonly hint = el('div', { className: 'hint-keys' });
  private readonly position = el('p', { className: 'position' });
  private readonly ball = createMarker('quaffle');
  private readonly bludgers = Array.from({ length: CONFIG.bludger.count }, () => createMarker('bludger'));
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
    this.board = el('div', { className: 'board' }, side(0), side(1), this.holder, this.cue);
    this.root = el('div', { className: 'hud', hidden: true },
      this.mate, ...[this.ball, ...this.bludgers, this.snitch].flatMap((m) => [m.ring, m.arrow]),
      el('div', { className: 'reticle' }), this.powerMeter,
      this.board, this.objective,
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
      else if (e.type === 'foul') {
        const by = w.riders[e.rider];
        const who = by.id === me.id ? 'you' : `${by.team === me.team ? 'your' : 'their'} ${roleName(by)}`;
        this.foul = `By ${who}: ${FOULS[e.foul].what}. Penalty to the ${TEAMS[by.team === 0 ? 1 : 0].name}.`;
        this.say(w, `${FOULS[e.foul].name}!`, CONFIG.referee.announce);
      } else if (e.type === 'penalty') {
        const taker = w.riders[e.taker];
        this.say(w, taker.id === me.id ? 'Your penalty: beat the Keeper!'
          : taker.team !== me.team && me.role === 'keeper' ? 'Save the penalty!' : `Penalty: ${taker.team === me.team ? 'your' : 'their'} ${roleName(taker)} shoots`, 2.6);
      } else if (e.type === 'penaltyMissed') this.say(w, 'Penalty missed', 1.6);
      else if (e.type === 'drill') this.say(w, e.success ? ['Good!', 'Nice one!', 'That’s it!'][w.practice!.done % 3] : 'Not this time', 1.2);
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
      } else if (e.type === 'knock') {
        const by = e.by === null ? null : w.riders[e.by];
        if (e.rider === me.id) this.say(w, 'A Bludger hit you!', 1.4);
        else if (by?.id === me.id) this.say(w, `You hit ${w.riders[e.rider].team === me.team ? 'your own' : 'their'} ${roleName(w.riders[e.rider])}!`, 1.6);
      } else if (e.type === 'bat' && (e.rider === me.id || (e.double && w.riders[e.rider].team === me.team && me.role === 'beater'))) {
        this.say(w, e.double ? 'Dopplebeater Defence!' : e.back ? 'Bludger Backbeat!' : e.clean ? 'Clean hit!' : 'Bludger hit', 1.2);
      } else if (e.type === 'snitchSeen' && me.role === 'seeker') {
        this.say(w, e.catchable ? 'The Snitch! Go!' : 'A glint of gold… too quick to catch yet', 2);
      } else if (e.type === 'snitchCaught') {
        const by = w.riders[e.rider];
        this.say(w, `${by.id === me.id ? 'You catch' : `The ${TEAMS[by.team].name} catch`} the Snitch! 150 points`, 99);
      } else if (e.type === 'feint') {
        const by = w.riders[e.rider];
        if (by.id === me.id) this.say(w, 'Wronski Feint: dive!', 1.4);
        else if (by.team !== me.team && me.role === 'seeker') this.say(w, 'Their Seeker dives!', 1.4);
      } else if (e.type === 'crash' && (e.rider === me.id || e.by === me.id)) {
        this.say(w, e.rider === me.id ? 'You hit the grass!' : 'Their Seeker fell for it and crashed!', 1.8);
      } else if (e.type === 'guard' && e.rider === me.id) {
        this.say(w, `Defending your ${roleName(w.riders[e.mate])}`, 1.3);
      } else if (e.type === 'fake' && e.rider === me.id) this.say(w, 'Fake shot', 0.9);
      else if (e.type === 'barge' && e.rider === me.id) this.say(w, 'Shoulder barge!', 0.9);
      else if (e.type === 'throw' && e.rider === me.id && e.kind === 'reverse') this.say(w, 'Reverse Pass', 1.2);
      else if (e.type === 'throw' && e.rider === me.id && e.kind === 'ploy') this.say(w, 'Porskoff Ploy', 1.2);
    }
  }

  update({ world: w, me, command, camera, quaffle, bludgers, snitch, locked, fps }: HudFrame): void {
    const q = w.quaffle;
    const mine = holds(w, me);
    this.scores.forEach((s, i) => setText(s, String(w.score[i])));
    setText(this.holder, this.holderText(w, me));
    setText(this.position, `${roleName(me)}${locked ? (mine ? ', camera lock waiting' : ', camera locked') : ''}`);

    const f = me.flight;
    this.stamina.style.transform = `scaleX(${f.stamina})`;
    this.staminaBar.classList.toggle('spent', f.exhausted);
    this.dodge.style.transform = `scaleX(${1 - f.dodgeCooldown / CONFIG.flight.dodgeCooldown})`;
    this.powerMeter.hidden = !me.act.charging;
    this.power.style.transform = `scaleX(${me.act.charge})`;

    const p = w.practice;
    this.board.hidden = p !== null;
    this.objective.hidden = p === null;
    if (p) setText(this.objective, `${{ chaser: 'Score past the Keeper', keeper: 'Save the shots', beater: 'Bat the Bludger into a rival', seeker: 'Catch the Snitch' }[p.role]}: ${p.done} of ${p.goal}`);

    const counting = w.phase === 'kickoff';
    this.banner.classList.toggle('count', counting);
    setText(this.banner, counting ? String(Math.ceil(w.phaseLeft)) : w.time < this.bannerUntil ? this.message : '');
    const danger = this.markBludgers(w, me, camera, bludgers);
    this.warning.classList.toggle('danger', danger !== '' && me.stunLeft === 0);
    // Give a fair chance to leave before Stooging is called.
    const crowding = me.role === 'chaser' && w.stooging[me.team] > 0.15 && !mine && stoogers(w, me.team).includes(me);
    const left = Math.max(0, limits(w).stoogingTime - w.stooging[me.team]);
    this.warning.classList.toggle('foul', w.phase === 'foul');
    setText(this.warning, w.phase === 'foul' ? this.foul
      : me.stunLeft > 0 ? 'Out of control' : danger ? danger
      : crowding ? `Two Chasers in the scoring area: leave it (${Math.ceil(left)})`
      : w.phase === 'penalty' && w.penalty?.taker === me.id ? `One shot, ${Math.ceil(w.penalty.left)} s`
      : me.act.feintLeft > 0 ? 'Dive steeply, then pull up before the grass'
      : distanceOutside(w.pitch, f.pos) > 0 ? 'You are out of bounds'
      : f.pos.y > CONFIG.pitch.softCeiling ? 'Too high: the broom won’t climb much further' : '');

    this.mark(this.ball, camera, quaffle, !mine);
    const show = w.phase === 'over' ? 'hidden' : w.snitch?.show ?? 'hidden';
    setText(this.cue, show === 'sighting' ? 'The Golden Snitch is out!' : show === 'glimpse' ? 'A glint of gold…' : '');
    this.mark(this.snitch, camera, snitch, me.role === 'seeker' && show !== 'hidden');
    this.ball.ring.hidden ||= p !== null && (p.role === 'beater' || p.role === 'seeker');
    this.ball.arrow.hidden ||= p !== null && (p.role === 'beater' || p.role === 'seeker');
    this.snitch.ring.classList.toggle('reach', distanceTo(me, snitch) < CONFIG.snitch.catchRadius + 0.6);
    const choice = mine && !me.act.charging && w.phase === 'play' ? choosePass(w, me, command) : null;
    if (me.role === 'beater') this.markBeater(w, me, command, camera);
    else this.markMate(camera, choice && choice.mate.flight.pos, choice?.kind === 'ploy' ? 'Drop' : choice?.kind === 'reverse' ? 'Reverse' : 'Pass');
    this.hint.hidden = !maySteer(w, me);
    this.updateHint(w, me, mine, command);
    if (this.showDebug) setText(this.debug, `${Math.round(fps)} fps, ${Math.round(Math.hypot(f.vel.x, f.vel.y, f.vel.z) * 3.6)} km/h`);
    // The marker waits quietly while the Quaffle is being awarded to someone.
    this.ball.ring.classList.toggle('reserved', q.reserved !== null);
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
    return `Quaffle: ${r.team === me.team ? 'your' : 'their'} ${roleName(r)}`;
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

  /** Mark the Bludgers that matter, and return a warning if one is coming for the player. */
  private markBludgers(w: World, me: Rider, camera: THREE.PerspectiveCamera, at: readonly THREE.Vector3[]): string {
    const beater = me.role === 'beater';
    let danger = false;
    w.bludgers.forEach((b, i) => {
      const distance = distanceTo(me, b.pos);
      const after = b.struckLeft > 0 ? b.prey : b.target;
      const hunting = b.restLeft === 0 && after === me.id && distance < CONFIG.bludger.warnRange && w.phase === 'play';
      danger ||= hunting && !beater;
      // Beaters need to find both; everyone else only needs to know about danger.
      this.mark(this.bludgers[i], camera, at[i], beater || hunting || distance < 20);
      const { ring, arrow } = this.bludgers[i];
      ring.classList.toggle('hunting', hunting);
      arrow.classList.toggle('hunting', hunting);
      ring.classList.toggle('reach', beater && distance < CONFIG.bludger.swingReach);
    });
    // Drills use fewer Bludgers, so put unused markers away.
    for (const { ring, arrow } of this.bludgers.slice(w.bludgers.length)) ring.hidden = arrow.hidden = true;
    if (!danger) return '';
    const key = (a: Action) => keyName(this.settings.bindings[a]);
    return `Bludger! Roll with ${key('dodgeLeft')} or ${key('dodgeRight')}, or hold ${key('sloth')} to hang`;
  }

  /** Show a Beater who a swing would go for, or who they would defend. */
  private markBeater(w: World, me: Rider, command: RiderCommand, camera: THREE.PerspectiveCamera): void {
    const swinging = me.act.charging || this.bludgerNear(w, me);
    const shown = swinging
      ? chooseVictim(w, me, command.behind ? command.aimYaw + Math.PI : command.aimYaw, command.behind ? 0 : command.aimPitch)
      : chooseWard(w, me, command);
    this.markMate(camera, shown && shown.flight.pos, swinging ? 'Target' : 'Defend');
  }

  private bludgerNear(w: World, me: Rider): boolean {
    return w.bludgers.some((b) => distanceTo(me, b.pos) < CONFIG.bludger.backbeatRange);
  }

  private mark({ ring, arrow }: Marker, camera: THREE.PerspectiveCamera, p: THREE.Vector3, wanted: boolean): void {
    const at = this.project(camera, p);
    ring.hidden = !wanted || !at.visible;
    arrow.hidden = !wanted || at.visible;
    if (!wanted) return;
    if (at.visible) {
      ring.style.transform = `translate(${at.x}px, ${at.y}px)`;
      setText(ring.firstElementChild!, `${Math.round(camera.position.distanceTo(p))} m`);
      return;
    }
    const dx = at.x - innerWidth / 2;
    const dy = at.y - innerHeight / 2;
    // Leave extra room at the top so the scoreboard never covers the arrow.
    const room = innerHeight / 2 - (dy < 0 ? 140 : 60);
    const k = Math.min((innerWidth / 2 - 60) / Math.max(1, Math.abs(dx)), room / Math.max(1, Math.abs(dy)));
    arrow.style.transform = `translate(${innerWidth / 2 + dx * k}px, ${innerHeight / 2 + dy * k}px) rotate(${Math.atan2(dy, dx)}rad)`;
  }

  private markMate(camera: THREE.PerspectiveCamera, pos: Vec3 | null, label: string): void {
    const at = pos && this.project(camera, { x: pos.x, y: pos.y + 1.6, z: pos.z });
    this.mate.hidden = !at?.visible;
    if (!at?.visible) return;
    this.mate.style.transform = `translate(${at.x}px, ${at.y}px)`;
    setText(this.mate, label);
  }

  /** Warn when a grab from here would be a foul. */
  private reachHint(w: World, me: Rider): string {
    const { holder } = w.quaffle;
    if (holder === null || w.riders[holder].team === me.team) return 'Reach to catch';
    const victim = w.riders[holder];
    const behind = w.fouls !== 'off' && distanceTo(me, victim.flight.pos) < 8 && isAstern(w, me, victim);
    return behind ? 'Get alongside to steal: a grab from behind is a foul' : 'Reach to steal';
  }

  /** What the two mouse buttons do right now, using the player's own keys. */
  private updateHint(w: World, me: Rider, mine: boolean, command: RiderCommand): void {
    const lines: [Action, string][] = me.role === 'seeker'
      ? [['main', 'Reach for the Snitch'], ['secondary', rivalAlongside(w, me) ? 'Shoulder the rival Seeker' : 'Wronski Feint']]
      : me.role === 'beater'
      ? [['main', me.act.charging ? 'Release to swing' : 'Hold, then release to swing'],
        ['secondary', this.bludgerNear(w, me) ? 'Bludger Backbeat' : 'Defend a teammate']]
      : me.act.charging
      ? [['main', 'Release to throw'], ['secondary', 'Fake the shot']]
      : mine
        ? [['main', me.role === 'keeper' ? 'Hold for a long throw' : 'Hold to shoot'],
          ['secondary', command.behind ? 'Reverse Pass' : command.climb > 0 ? 'Drop to a teammate below' : 'Pass']]
        : me.role === 'keeper'
          ? [['main', 'Dive'], ['secondary', 'Hold for Starfish and Stick']]
          : [['main', this.reachHint(w, me)], ['secondary', 'Shoulder barge']];
    // Each button and its trackpad key.
    const b = this.settings.bindings;
    const keys = (a: Action) => `${keyName(b[a])} or ${keyName(b[a === 'main' ? 'mainAlt' : 'secondaryAlt'])}`;
    const text = lines.map(([a, label]) => `${keys(a)}|${label}`).join('\n');
    if (this.hint.dataset.text === text) return;
    this.hint.dataset.text = text;
    this.hint.replaceChildren(...lines.flatMap(([a, label]) => [el('b', {}, keys(a)), el('span', {}, label)]));
  }
}

/** Avoid touching the page when nothing changed. */
function setText(node: Element, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}
