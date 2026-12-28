import * as THREE from 'three';
import { createActions } from '../sim/actions';
import { createFlight } from '../sim/flight';
import type { Rider } from '../sim/types';
import { add, scale, sub, vec3, type Vec3 } from '../sim/vec3';
import { RiderView } from './riderView';

/**
 * The referee, who shadows play from just inside the touchline. Only for show:
 * the calls themselves are made in src/sim/referee.ts, so nobody can fly into this one.
 */
export class RefereeView {
  readonly root: THREE.Group;
  private readonly rider: Rider = {
    id: -1, team: 0, role: 'chaser', slot: 0, flight: createFlight(vec3(0, 30, 0)), act: createActions(),
    stunLeft: 0, stunSafe: 0, benched: false,
  };
  private readonly view: RiderView;

  constructor() {
    this.view = new RiderView({ name: 'Referee', short: 'REF', primary: 0xf4f1e8, secondary: 0x1b1b1f }, this.rider);
    this.root = this.view.root;
  }

  /** Drift alongside the Quaffle, keeping clear of the riders. */
  capture(quaffle: Vec3, halfWidth: number, dt: number): void {
    const f = this.rider.flight;
    const side = f.pos.z >= 0 ? 1 : -1;
    const spot = vec3(quaffle.x * 0.75, Math.max(22, quaffle.y + 9), side * halfWidth * 0.72);
    const want = sub(spot, f.pos);
    const speed = Math.min(22, Math.hypot(want.x, want.y, want.z) * 0.8);
    const n = Math.max(0.1, Math.hypot(want.x, want.y, want.z));
    f.vel = add(scale(f.vel, 0.94), scale(want, (speed / n) * 0.06));
    f.pos = add(f.pos, scale(f.vel, dt));
    f.yaw = Math.atan2(quaffle.z - f.pos.z, quaffle.x - f.pos.x);
    this.view.capture(this.rider, false);
  }

  update(alpha: number, time: number, dt: number): void {
    this.view.update(alpha, time, dt);
  }

  dispose(): void {
    this.view.dispose();
  }
}
