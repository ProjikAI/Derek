/** Time source and timers. The engine never reads Date.now() directly, so replay can run faster than real time. */
export interface Clock {
  /** Epoch ms. */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** Real time sped up by `speed`. Used by the replay harness to replay at real-time pace or faster. */
export class ScaledClock implements Clock {
  private readonly realStart = Date.now();
  constructor(
    private readonly speed = 1,
    private readonly origin = Date.now(),
  ) {}
  now(): number {
    return this.origin + (Date.now() - this.realStart) * this.speed;
  }
  setTimeout(fn: () => void, ms: number): unknown {
    return globalThis.setTimeout(fn, ms / this.speed);
  }
  clearTimeout(h: unknown): void {
    globalThis.clearTimeout(h as ReturnType<typeof setTimeout>);
  }
}

/** A clock you advance by hand. Timers fire in order inside `advance`. */
export class ManualClock implements Clock {
  private t: number;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private nextId = 1;
  constructor(start = 0) {
    this.t = start;
  }
  now(): number {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.push({ at: this.t + Math.max(0, ms), fn, id });
    return id;
  }
  clearTimeout(h: unknown): void {
    this.timers = this.timers.filter((t) => t.id !== h);
  }
  /** Move time forward, firing due timers in time order. */
  advance(ms: number): void {
    const target = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = this.timers[0];
      if (!next || next.at > target) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
    }
    this.t = target;
  }
  /** Jump to an absolute time. */
  advanceTo(t: number): void {
    if (t > this.t) this.advance(t - this.t);
  }
}
