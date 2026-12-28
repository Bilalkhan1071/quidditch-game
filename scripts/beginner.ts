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
 * Returns how often each attack ended in a goal, a save, a miss, or losing the ball.
 */
export function beginnerAttacks(level: Difficulty, attempts: number) {
  const result = { goals: 0, saved: 0, missed: 0, robbed: 0 };
  const dt = 1 / CONFIG.sim.hz;
  for (let seed = 1; seed <= attempts; seed++) {
    const w = createWorld(2, seed);
    const brain = new Brain([CONFIG.ai.teammateLevel, level]);
    const hands = createRng(seed + 1000);
    const me = w.riders.find((r) => r.team === 0 && r.role === 'chaser' && r.slot === 1)!;
    const hoop = w.pitch.hoops[4].centre;
    w.phase = 'play';
    // A random moment, so an AI habit that depends on time is not always caught at the same point.
    w.time = hands.range(0, 60);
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
        outcome = 'robbed';
        break;
      }
      if (shot && w.quaffle.holder !== null) break;
    }
    result[outcome]++;
  }
  return result;
}
