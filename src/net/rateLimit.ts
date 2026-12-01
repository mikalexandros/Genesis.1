/** Phase 8: token bucket (server-side action budgets; pure, clock passed in so it is testable). */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(private readonly perMinute: number, private readonly burst: number, now: number) {
    this.tokens = burst;
    this.last = now;
  }

  /** Take one token at time `now` (ms). false = over budget. */
  take(now: number): boolean {
    const elapsed = Math.max(0, now - this.last);
    this.last = now;
    this.tokens = Math.min(this.burst, this.tokens + (elapsed / 60_000) * this.perMinute);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
