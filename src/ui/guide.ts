import { CONFIG } from '../config';
import { keyName, type Action, type Bindings } from '../input/bindings';
import type { FoulName } from '../sim/types';
import { el } from './dom';

interface RoleGuide {
  name: string;
  count: string;
  switchKey: Action;
  job: string;
  moves: [keys: (Action | string)[], what: string][];
}

/** What each position is for, and what its buttons do. Keep in step with src/sim/actions.ts. */
const ROLES: RoleGuide[] = [
  {
    name: 'Chaser', count: '3 per team', switchKey: 'playChaser',
    job: `Score with the red Quaffle. Every throw through one of the other team’s three hoops is worth ${CONFIG.match.goalPoints} points.`,
    moves: [
      [['main'], 'With the Quaffle: hold to charge a shot, release to throw. Without it: reach to catch or steal'],
      [['secondary'], 'With the Quaffle: pass to the marked teammate. Without it: shoulder barge a rival beside you'],
      [['main', 'secondary'], 'Fake the shot, by pressing the second while charging'],
      [['lookBehind', 'secondary'], 'Reverse Pass over your shoulder'],
      [['climb', 'secondary'], 'Porskoff Ploy: climb, then drop it to a teammate below'],
    ],
  },
  {
    name: 'Beater', count: '2 per team', switchKey: 'playBeater',
    job: 'Protect your team from the two Bludgers, and bat them at the other side. A hit makes a player drop the Quaffle and lose control.',
    moves: [
      [['main'], 'Hold to wind up, then release as the Bludger reaches you. Aim at the marked target'],
      [['secondary'], 'Bludger close: Backbeat, hitting it behind you. Otherwise: defend the marked teammate by drawing the Bludger to you'],
      [['main'], 'Wind up beside your other Beater for a Dopplebeater Defence, a much harder hit'],
    ],
  },
  {
    name: 'Keeper', count: '1 per team', switchKey: 'playKeeper',
    job: 'Guard your three hoops. After the other team scores, you restart play with the Quaffle.',
    moves: [
      [['main'], 'Dive to save. With the Quaffle: hold for a long throw'],
      [['secondary'], 'Hold for Starfish and Stick, a wide block. With the Quaffle: pass'],
      [['strafeLeft', 'strafeRight'], 'Slide between the hoops while facing play'],
    ],
  },
  {
    name: 'Seeker', count: '1 per team', switchKey: 'playSeeker',
    job: `Catch the Golden Snitch for ${CONFIG.match.snitchPoints} points. That ends the match, and the higher total wins, so look at the score first.`,
    moves: [
      [['main'], 'Reach out as the Snitch comes within arm’s length'],
      [['secondary'], 'Rival beside you: shoulder them away. Otherwise: Wronski Feint. Dive steeply, then pull up so the rival crashes'],
      [['lockCamera'], 'Lock your view on the Snitch while it is in sight'],
    ],
  },
];

export function buildGuide(bindings: Bindings): HTMLElement {
  const keys = (list: (Action | string)[]) => list.map((a) => el('kbd', {}, keyName(bindings[a as Action])));
  return el('div', {},
    el('p', { className: 'hint' }, `Seven players a side. You fly one and can switch at any time. The Snitch gives brief glimpses after a minute and can be caught from about three minutes. On a trackpad, press ${keyName(bindings.mainAlt)} and ${keyName(bindings.secondaryAlt)} instead of the left and right mouse buttons.`),
    el('div', { className: 'roles' }, ...ROLES.map((r) => el('section', {},
      el('h2', {}, r.name, el('small', {}, `${r.count}, press ${keyName(bindings[r.switchKey])}`)),
      el('p', {}, r.job),
      el('dl', {}, ...r.moves.flatMap(([k, what]) => [el('dt', {}, ...keys(k)), el('dd', {}, what)])),
    ))),
    el('h2', {}, 'Fouls'),
    el('p', { className: 'hint' }, 'A foul gives the other team a penalty: one Chaser against the Keeper. Relaxed fouls let accidents go; full fouls are strict.'),
    el('dl', { className: 'fouls' }, ...Object.values(FOULS).flatMap((f) => [el('dt', {}, f.name), el('dd', {}, f.what)])),
  );
}

/** What each foul is called and means. The match messages use the same words. */
export const FOULS: Record<FoulName, { name: string; what: string }> = {
  blagging: { name: 'Blagging', what: 'grabbing an opponent’s broom tail. Steal from the side, not from straight behind' },
  blatching: { name: 'Blatching', what: 'flying straight into an opponent at speed' },
  blurting: { name: 'Blurting', what: 'locking alongside an opponent and pushing them off course' },
  bumphing: { name: 'Bumphing', what: 'hitting a Bludger into the crowd' },
  cobbing: { name: 'Cobbing', what: 'using elbows too often: several shoulder barges in a row' },
  flacking: { name: 'Flacking', what: 'a Keeper reaching through a hoop from behind to stop the Quaffle' },
  haversacking: { name: 'Haversacking', what: 'still holding the Quaffle as it goes through a hoop. Throw it' },
  snitchnip: { name: 'Snitchnip', what: 'anyone except a Seeker touching the Snitch' },
  stooging: { name: 'Stooging', what: 'more than one attacking Chaser in the scoring area' },
};
