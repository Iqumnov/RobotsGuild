interface BucketEntry {
  timestamps: number[];
}

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const MAX_TRACKED_KEYS = 2_000;

export class MemoryRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>();

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    if (this.buckets.size > MAX_TRACKED_KEYS) {
      this.prune(now);
    }

    const entry = this.buckets.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => now - ts < WINDOW_MS);

    if (entry.timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000));
      this.buckets.set(key, entry);
      return { allowed: false, retryAfterSec };
    }

    entry.timestamps.push(now);
    this.buckets.set(key, entry);
    return { allowed: true, retryAfterSec: 0 };
  }

  private prune(now: number): void {
    for (const [k, entry] of this.buckets) {
      const fresh = entry.timestamps.filter((ts) => now - ts < WINDOW_MS);
      if (fresh.length === 0) {
        this.buckets.delete(k);
      } else {
        entry.timestamps = fresh;
      }
    }
  }
}

