import { CONFIG, type Difficulty } from '../src/config';
import { aimOrigin } from '../src/sim/actions';
import { Brain } from '../src/sim/ai/brain';
import { giveQuaffle } from '../src/sim/quaffle';
import { createRng } from '../src/sim/rng';
import { length, sub, vec3 } from '../src/sim/vec3';
import { createWorld, idle, stepWorld } from '../src/sim/world';

/**
 * Stands in for a new player: takes the Quaffle at midfield, flies straight at the
 * middle hoop with no boost, dodge or pass, then shoots with a shaky aim.
 * Returns how often each attack ended in a goal, a save, a miss, or losing the
 * Quaffle to an opponent or a Bludger.
 */
export function beginnerAttacks(level: Difficulty, attempts: number) {
  const result = { goals: 0, saved: 0, missed: 0, robbed: 0, bludgered: 0 };
  const dt = 1 / CONFIG.sim.hz;
  for (let seed = 1; seed <= attempts; seed++) {
    const w = createWorld(2, seed, level);
    const brain = new Brain([CONFIG.ai.teammateLevel, level]);
    const hands = createRng(seed + 1000);
    const me = w.riders.find((r) => r.team === 0 && r.role === 'chaser' && r.slot === 1)!;
    const hoop = w.pitch.hoops[4].centre;
    w.phase = 'play';
    // A random moment, so an AI habit that depends on time is not always caught at the same point.
    w.time = hands.range(0, 60);
    // Bludgers could be anywhere by now, rather than at the centre where they are released.
    for (const b of w.bludgers) {
      b.pos = vec3(hands.range(-0.7, 0.7) * w.pitch.halfLength, hands.range(10, 45), hands.range(-0.6, 0.6) * w.pitch.halfWidth);
    }
    me.flight.pos = vec3(-10, 26, 0);
    giveQuaffle(w, me);
    const error = { yaw: hands.error() * 0.05, pitch: hands.error() * 0.05 };
    let shot = false;
    let outcome: keyof typeof result = 'missed';
    for (let t = 0; t < 14; t += dt) {
      const commands = brain.commands(w, me.id, dt);
      const d = sub(hoop, aimOrigin(me));
      const cmd = { ...idle(Math.atan2(d.z, d.x) + error.yaw, Math.atan2(d.y, Math.hypot(d.x, d.z)) + error.pitch), throttle: 1 };
      cmd.main = !shot && length(d) < 42 && !(me.act.charging && me.act.charge > 0.6);
      commands.set(me.id, cmd);
      stepWorld(w, commands, dt);
      if (w.events.some((e) => e.type === 'throw' && e.rider === me.id)) shot = true;
      if (w.events.some((e) => e.type === 'save')) outcome = 'saved';
      if (w.events.some((e) => e.type === 'goal' && e.team === 0)) {
        outcome = 'goals';
        break;
      }
      if (!shot && w.quaffle.holder !== me.id) {
        outcome = me.stunLeft > 0 ? 'bludgered' : 'robbed';
        break;
      }
      if (shot && w.quaffle.holder !== null) break;
    }
    result[outcome]++;
  }
  return result;
}

/**
 * The same new player as Seeker, joining as sightings begin. They notice the Snitch after
 * two seconds, fly straight at it without boosting, and grab whenever it looks close.
 */
export function beginnerSeeker(level: Difficulty, matches: number) {
  const result = { caught: 0, beaten: 0, unfinished: 0, minutes: 0 };
  const dt = 1 / CONFIG.sim.hz;
  for (let seed = 1; seed <= matches; seed++) {
    const w = createWorld(2, seed, level);
    const brain = new Brain([CONFIG.ai.teammateLevel, level]);
    const hands = createRng(seed + 2000);
    const me = w.riders.find((r) => r.team === 0 && r.role === 'seeker')!;
    w.phase = 'play';
    w.time = CONFIG.snitch.sightingsFrom - 5;
    w.snitch!.left = hands.range(5, 20);
    let nextGrab = 0;
    while (!w.result && w.time < 900) {
      const s = w.snitch!;
      const commands = brain.commands(w, me.id, dt);
      const cmd = idle(me.flight.yaw, 0);
      if (s.show === 'sighting' && w.time - s.shownAt > 2) {
        const d = sub(s.pos, me.flight.pos);
        Object.assign(cmd, { aimYaw: Math.atan2(d.z, d.x), aimPitch: Math.atan2(d.y, Math.hypot(d.x, d.z)), throttle: 1 });
        if (length(d) < 3.5 && w.time > nextGrab) {
          cmd.main = true;
          nextGrab = w.time + hands.range(1, 1.6);
        }
      }
      commands.set(me.id, cmd);
      stepWorld(w, commands, dt);
    }
    if (!w.result) result.unfinished++;
    else if (w.result.caughtBy === me.id) result.caught++;
    else result.beaten++;
    result.minutes += w.time / 60 / matches;
  }
  return result;
}
