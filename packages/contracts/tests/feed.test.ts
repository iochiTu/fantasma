import { test } from "node:test";
import assert from "node:assert/strict";
import { FEED_GENRES, FEED_KINDS, feedFilters, matchesFeedFilter } from "../src/feed.ts";

test("one filter covers types and genres, and only offers what has items", () => {
    const items = [{ kind: "idea", genre: "funny" }, { kind: "trend", genre: "funny" }, { kind: "news", genre: "ai" }, { kind: "update" }] as const;
    assert.deepEqual(feedFilters(items).map(({ value, count }) => `${value} ${count}`), ["news 1", "trend 1", "idea 1", "ai 1", "funny 2", "update 1"]);
    assert.deepEqual(items.filter((item) => matchesFeedFilter(item, "funny")).map((item) => item.kind), ["idea", "trend"]);
    assert.deepEqual(feedFilters([]), []);
});

test("every type and genre has its place in the filter, and none share a name", () => {
    const all = [...FEED_KINDS.map((kind) => ({ kind })), ...FEED_GENRES.map((genre) => ({ kind: "idea" as const, genre }))];
    assert.equal(feedFilters(all).length, FEED_KINDS.length + FEED_GENRES.length);
    assert.equal(new Set<string>([...FEED_KINDS, ...FEED_GENRES]).size, FEED_KINDS.length + FEED_GENRES.length);
});
