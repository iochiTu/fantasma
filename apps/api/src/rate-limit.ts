/**
 * Lightweight in-memory request rate limiter and concurrent-stream limiter.
 * Keeps per-instance bounds on API abuse without requiring an external store.
 */

type WindowBucket = { count: number; resetAt: number };

/** Most callers remembered at once, so made-up ones can't fill the memory. */
export const MAX_BUCKETS = 20_000;

export class RateLimiter {
    private readonly buckets = new Map<string, WindowBucket>();
    private ops = 0;

    constructor(private readonly now: () => number = Date.now) {}

    /** `cost`: how many requests this one counts as. One that doesn't fit is refused and not counted. */
    check(key: string, limit: number, windowMs: number, cost = 1): { allowed: boolean; retryAfterSec: number } {
        if (limit <= 0) return { allowed: true, retryAfterSec: 0 };
        const ts = this.now();
        if (++this.ops % 512 === 0 || this.buckets.size >= MAX_BUCKETS) this.prune(ts);
        const existing = this.buckets.get(key);
        if (cost <= limit && (!existing || existing.resetAt <= ts)) {
            this.buckets.delete(key); // so the map stays in the order the windows started
            this.buckets.set(key, { count: cost, resetAt: ts + windowMs });
            return { allowed: true, retryAfterSec: 0 };
        }
        if (!existing || existing.count + cost > limit) {
            return { allowed: false, retryAfterSec: existing ? Math.max(1, Math.ceil((existing.resetAt - ts) / 1000)) : Math.ceil(windowMs / 1000) };
        }
        existing.count += cost;
        return { allowed: true, retryAfterSec: 0 };
    }

    private prune(ts: number) {
        for (const [key, bucket] of this.buckets) {
            if (bucket.resetAt <= ts) this.buckets.delete(key);
        }
        // Too many callers at once: forget the oldest windows, which end first, not everyone's. A tenth at a time, so this
        // isn't gone through again on the next request.
        let extra = this.buckets.size - MAX_BUCKETS * 0.9;
        if (this.buckets.size < MAX_BUCKETS) return;
        for (const key of this.buckets.keys()) {
            if (extra-- <= 0) break;
            this.buckets.delete(key);
        }
    }
}

export class ConnectionLimiter {
    private readonly counts = new Map<string, number>();

    acquire(key: string, max: number): (() => void) | null {
        if (max <= 0) return () => undefined;
        const current = this.counts.get(key) ?? 0;
        if (current >= max) return null;
        this.counts.set(key, current + 1);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            const left = (this.counts.get(key) ?? 1) - 1;
            if (left <= 0) this.counts.delete(key);
            else this.counts.set(key, left);
        };
    }
}
