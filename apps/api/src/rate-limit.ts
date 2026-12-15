/**
 * Lightweight in-memory request rate limiter and concurrent-stream limiter.
 * Keeps per-instance bounds on API abuse without requiring an external store.
 */

type WindowBucket = { count: number; resetAt: number };

export class RateLimiter {
    private readonly buckets = new Map<string, WindowBucket>();
    private ops = 0;

    constructor(private readonly now: () => number = Date.now) {}

    check(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
        if (limit <= 0) return { allowed: true, retryAfterSec: 0 };
        const ts = this.now();
        if (++this.ops % 512 === 0 || this.buckets.size > 20_000) this.prune(ts);
        const existing = this.buckets.get(key);
        if (!existing || existing.resetAt <= ts) {
            this.buckets.set(key, { count: 1, resetAt: ts + windowMs });
            return { allowed: true, retryAfterSec: 0 };
        }
        if (existing.count >= limit) {
            return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - ts) / 1000)) };
        }
        existing.count++;
        return { allowed: true, retryAfterSec: 0 };
    }

    private prune(ts: number) {
        for (const [key, bucket] of this.buckets) {
            if (bucket.resetAt <= ts) this.buckets.delete(key);
        }
        if (this.buckets.size > 20_000) this.buckets.clear();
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
