/**
 * In-memory sliding-window rate limiter. Good enough for one proxy instance; behind several
 * instances, move the counters to a shared store (Redis, Memorystore) instead.
 */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  // Plain fields, not constructor parameter properties: Node's type stripping (which runs
  // this server without a build step) only supports erasable TypeScript syntax.
  constructor(limit: number, windowMs = 60_000, now: () => number = () => Date.now()) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** Records a hit for `key`. Returns 0 when allowed, else the seconds until a retry. */
  hit(key: string): number {
    const t = this.now();
    this.sweep(t);
    const since = t - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > since);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? t;
      return Math.max(1, Math.ceil((oldest + this.windowMs - t) / 1000));
    }
    recent.push(t);
    this.hits.set(key, recent);
    return 0;
  }

  size(): number {
    return this.hits.size;
  }

  /** Drops idle keys at most once per window so memory stays bounded. */
  private sweep(t: number): void {
    if (t - this.lastSweep < this.windowMs) return;
    this.lastSweep = t;
    const since = t - this.windowMs;
    for (const [key, stamps] of this.hits) {
      if (!stamps.some((ts) => ts > since)) this.hits.delete(key);
    }
  }
}
