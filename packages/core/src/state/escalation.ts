/** Tracks how many times each role has been invoked; escalates when a cap is reached. */
export class IterationTracker {
  private readonly counts = new Map<string, number>();

  incr(role: string): number {
    const n = (this.counts.get(role) ?? 0) + 1;
    this.counts.set(role, n);
    return n;
  }

  get(role: string): number {
    return this.counts.get(role) ?? 0;
  }

  shouldEscalate(role: string, cap: number): boolean {
    return this.get(role) >= cap;
  }
}
