import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_BUCKETS, RateLimiter } from "../src/rate-limit.ts";

test("a flood of new callers doesn't lift the limit of someone who has reached theirs", () => {
    let time = 0;
    const limiter = new RateLimiter(() => time);
    for (let i = 0; i < MAX_BUCKETS / 2; i++) limiter.check(`early:${i}`, 5, 60_000);
    time = 1000;
    for (let i = 0; i < 5; i++) assert.ok(limiter.check("busy", 5, 60_000).allowed);
    for (let i = 0; i < MAX_BUCKETS / 2 + 10; i++) limiter.check(`late:${i}`, 5, 60_000);
    assert.equal(limiter.check("busy", 5, 60_000).allowed, false);
    time = 62_000;
    assert.ok(limiter.check("busy", 5, 60_000).allowed, "its own window still ends");
});

test("a request may count as several", () => {
    const limiter = new RateLimiter(() => 0);
    assert.ok(limiter.check("a", 10, 60_000, 6).allowed);
    assert.equal(limiter.check("a", 10, 60_000, 5).allowed, false);
    assert.ok(limiter.check("a", 10, 60_000, 4).allowed);
    assert.equal(limiter.check("a", 10, 60_000).allowed, false);
});
