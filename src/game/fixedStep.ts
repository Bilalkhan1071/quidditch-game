/** Turns uneven frame times into a whole number of equal simulation ticks. */
export class FixedStep {
  private pending = 0;
  readonly dt: number;

  constructor(hz: number, private readonly maxSteps: number) {
    this.dt = 1 / hz;
  }

  /** Run the due ticks and return how far we are toward the next one, 0 to 1. */
  advance(frameSeconds: number, step: (dt: number) => void): number {
    this.pending += Math.max(0, frameSeconds);
    let steps = 0;
    // The tiny tolerance stops rounding from dropping a tick that is due.
    while (this.pending >= this.dt - 1e-9) {
      if (steps++ === this.maxSteps) {
        this.pending = 0;
        break;
      }
      step(this.dt);
      this.pending = Math.max(0, this.pending - this.dt);
    }
    return this.pending / this.dt;
  }

  reset(): void {
    this.pending = 0;
  }
}
