import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APP_PAGES, type VideoSummary } from "@fantasmai/contracts";
import { matchRoutes } from "react-router-dom";
import type { Project } from "../src/cloud/projects/merge";
import { PLACES, lately, placeOf, tabOf, today, withOpened } from "../src/cloud/shell/state";

/** Every address from REDESIGN_PLAN.md, "Where everything goes": what opens there, and which entry of the menu it lights up. */
const ADDRESSES = [
    ["/", "/", "create", "create"], ["/projects", "/projects", "projects", "projects"], ["/assets", "/assets", "library", "library"], ["/assistants", "/assistants", "assistants", "profile"],
    ["/learn", "/learn", "learn", "profile"], ["/tools", "/tools", "tools", "profile"], ["/profile", "/profile", "profile", "profile"], ["/looks", "/looks", "profile", "profile"], ["/made/st_1", "/made/:id", "projects", "projects"],
    ["/recipes", "/recipes/:id?", "create", "create"], ["/recipes/ranking", "/recipes/:id?", "create", "create"], ["/shorts", "/shorts/:id?", "tools", "profile"], ["/shorts/1", "/shorts/:id?", "tools", "profile"],
    ["/stories", "/stories/:id?", "tools", "profile"], ["/stories/1", "/stories/:id?", "tools", "profile"], ["/clipping", "/clipping/:id?", "tools", "profile"], ["/clipping/1", "/clipping/:id?", "tools", "profile"],
    ["/transcripts", "/transcripts/:id?", "tools", "profile"], ["/transcripts/1", "/transcripts/:id?", "tools", "profile"], ["/create", "/create", "tools", "profile"], ["/create/history", "/create/history", "tools", "profile"],
    ["/canvas", "/canvas", "tools", "profile"], ["/canvas/1", "/canvas/:id", "tools", "profile"], ["/prompts", "/prompts", "tools", "profile"], ["/extensions/x", "/extensions/:pageId", undefined, undefined],
] as const;

test("every address of the plan opens its page and lights up its entry", () => {
    const routes = [...readFileSync(new URL("../src/router.tsx", import.meta.url), "utf8").matchAll(/path: "([^"]+)"/g)].map(([, path]) => ({ path }));
    for (const [address, path, place, tab] of ADDRESSES) {
        assert.equal(matchRoutes(routes, address)?.at(-1)?.route.path, path, address);
        assert.equal(placeOf(address), place, address);
        assert.equal(tabOf(address), tab, address);
    }
    // Links that older local apps and assistants hold, and the menu's own.
    for (const link of [...Object.values(APP_PAGES), ...Object.values(PLACES)]) assert.ok(ADDRESSES.some(([address]) => address === link.replace(/#.*/, "")), link);
});

const NOW = Date.parse("2026-12-31T12:00:00Z"), DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const video = (id: string, status: VideoSummary["status"], days: number, more: Partial<VideoSummary> = {}): VideoSummary => ({
    id, storyId: `st_${id}`, title: id, status, step: "planned", marks: {}, createdAt: ago(days), updatedAt: ago(days), finished: status === "done", number: 1, ...more,
});
const ids = (videos: readonly VideoSummary[]) => videos.map(({ id }) => id);

test("Create shows what waits, what is made and what can be posted, and lets go of what is old", () => {
    const now = today([
        video("plan", "planned", 1), video("old-plan", "planned", 4), video("stuck", "waiting", 30), video("runs", "running", 0), video("writes", "writing", 0), video("done", "done", 2), video("long-done", "done", 20),
        video("posted", "done", 2, { marks: { posted: [{ platform: "tiktok", at: ago(1) }] } }), video("later", "done", 2, { marks: { notNow: true } }), video("failed", "failed", 0),
    ], NOW);
    assert.deepEqual([ids(now.needs), ids(now.making), ids(now.ready)], [["plan", "stuck"], ["runs", "writes"], ["done"]]);
});

test("the versions of a video are one, shown by the one that needs an answer", () => {
    const now = today([video("two", "planned", 0, { versionOf: "one", number: 2 }), video("one", "done", 1)], NOW);
    assert.deepEqual([ids(now.needs), ids(now.ready)], [["two"], []]);
});

test("opened projects are remembered, the last first and once; pages and lists aren't", () => {
    let opened: string[] = [];
    for (const path of ["/shorts/a", "/projects", "/made/st_1", "/shorts", "/shorts/a", "/canvas/c"]) opened = withOpened(opened, path);
    assert.deepEqual(opened, ["/canvas/c", "/shorts/a", "/made/st_1"]);
});

test("Lately has the projects opened last, then the newest, without what stands above it", () => {
    const project = (path: string, days: number, editor?: string) => ({ key: path, path, updatedAt: ago(days), ...(editor ? { editor } : {}) }) as Project;
    const all = [project("/made/st_ready", 0), project("/shorts/new", 1), project("/made/st_copy", 5, "/stories/s"), project("/canvas/c", 9), project("/shorts/older", 3)];
    assert.deepEqual(lately(all, ["/canvas/c", "/stories/s", "/shorts/gone"], [{ storyId: "st_ready" }]).map(({ path }) => path), ["/canvas/c", "/made/st_copy", "/shorts/new"]);
});
