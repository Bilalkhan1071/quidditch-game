import { CONFIG } from '../config';
import type { Settings } from '../game/settings';
import type { RiderCommand } from '../sim/types';
import { blend, clamp, wrapAngle } from '../sim/vec3';
import type { Action } from './bindings';

/** Reads keyboard, mouse and pointer lock, and turns them into rider commands. */
export class Controls {
  aimYaw = 0;
  aimPitch = 0;
  /** Mouse movement on top of a locked camera. It fades, so the view returns to the ball. */
  private nudge = { yaw: 0, pitch: 0 };
  /** Called when the browser or player releases the pointer, or the window loses focus. */
  onReleased: () => void = () => {};

  private readonly held = new Set<string>();
  /** Presses since the last tick, so a quick tap between ticks is never missed. */
  private readonly pressed = new Set<string>();
  private active = false;

  constructor(private readonly target: HTMLElement, private readonly settings: Settings) {
    addEventListener('keydown', (e) => {
      if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      this.press(e.code, e.repeat);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('mousedown', (e) => this.active && this.press(`Mouse${e.button}`, false));
    addEventListener('mouseup', (e) => this.held.delete(`Mouse${e.button}`));
    addEventListener('contextmenu', (e) => this.active && e.preventDefault());
    addEventListener('mousemove', (e) => this.active && this.steer(e.movementX, e.movementY));
    addEventListener('blur', () => this.release());
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== this.target) this.release();
    });
  }

  /** Try to capture the mouse. Resolves false if the browser refuses. */
  async capture(): Promise<boolean> {
    for (let attempt = 0; attempt <= CONFIG.input.lockRetries; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, CONFIG.input.lockRetryDelayMs));
      if (await this.requestLock()) {
        this.held.clear();
        this.pressed.clear();
        this.active = true;
        return true;
      }
    }
    return false;
  }

  release(): void {
    const wasActive = this.active;
    this.active = false;
    this.held.clear();
    this.pressed.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    if (wasActive) this.onReleased();
  }

  aimAt(yaw: number, pitch: number): void {
    this.aimYaw = yaw;
    this.aimPitch = pitch;
    this.nudge = { yaw: 0, pitch: 0 };
  }

  /** Ease the aim toward a tracked ball. Call once per frame while the camera is locked. */
  track(yaw: number, pitch: number, dt: number): void {
    const { lockResponse, lockNudgeFade } = CONFIG.camera;
    const fade = Math.exp(-lockNudgeFade * dt);
    this.nudge = { yaw: this.nudge.yaw * fade, pitch: this.nudge.pitch * fade };
    const max = CONFIG.flight.maxPitch;
    const pull = blend(lockResponse, dt);
    this.aimYaw = wrapAngle(this.aimYaw + wrapAngle(yaw + this.nudge.yaw - this.aimYaw) * pull);
    this.aimPitch = clamp(this.aimPitch + (pitch + this.nudge.pitch - this.aimPitch) * pull, -max, max);
  }

  /** Was this pressed since the last tick? Ask before calling command(), which clears it. */
  tapped(action: Action): boolean {
    return this.pressed.has(this.settings.bindings[action]);
  }

  isHeld(action: Action): boolean {
    return this.held.has(this.settings.bindings[action]);
  }

  /** The command for one tick. Consumes one-shot presses. */
  command(): RiderCommand {
    const axis = (plus: Action, minus: Action) => Number(this.isHeld(plus)) - Number(this.isHeld(minus));
    const dodge = this.tapped('dodgeLeft') ? -1 : this.tapped('dodgeRight') ? 1 : 0;
    // A click shorter than one tick still counts as held for that tick.
    const pressed = (...options: Action[]) => options.some((a) => this.isHeld(a) || this.tapped(a));
    const main = pressed('main', 'mainAlt');
    const secondary = pressed('secondary', 'secondaryAlt');
    this.pressed.clear();
    return {
      aimYaw: this.aimYaw,
      aimPitch: this.aimPitch,
      // Braking wins if both are held.
      throttle: this.isHeld('brake') ? -1 : this.isHeld('accelerate') ? 1 : 0,
      strafe: axis('strafeRight', 'strafeLeft'),
      climb: axis('climb', 'descend'),
      boost: this.isHeld('boost'),
      dodge,
      sloth: this.isHeld('sloth'),
      main,
      secondary,
      behind: this.isHeld('lookBehind'),
    };
  }

  private press(code: string, repeat: boolean): void {
    this.held.add(code);
    if (!repeat) this.pressed.add(code);
  }

  private steer(dx: number, dy: number): void {
    const { mouseRadiansPerPixel, maxPixelsPerEvent: cap } = CONFIG.input;
    const k = mouseRadiansPerPixel * this.settings.sensitivity;
    const max = CONFIG.flight.maxPitch;
    const turn = clamp(dx, -cap, cap) * k;
    this.aimYaw = wrapAngle(this.aimYaw + turn);
    const lift = clamp(dy, -cap, cap) * k * (this.settings.invertY ? 1 : -1);
    this.aimPitch = clamp(this.aimPitch + lift, -max, max);
    this.nudge.yaw += turn;
    this.nudge.pitch += lift;
  }

  private requestLock(): Promise<boolean> {
    if (document.pointerLockElement === this.target) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        document.removeEventListener('pointerlockchange', changed);
        document.removeEventListener('pointerlockerror', failed);
        clearTimeout(timer);
        resolve(ok);
      };
      const changed = () => done(document.pointerLockElement === this.target);
      const failed = () => done(false);
      const timer = setTimeout(failed, 1500);
      document.addEventListener('pointerlockchange', changed);
      document.addEventListener('pointerlockerror', failed);
      try {
        // Older browsers return undefined here and rely on the events alone.
        (this.target.requestPointerLock() as Promise<void> | undefined)?.catch(failed);
      } catch {
        failed();
      }
    });
  }
}
