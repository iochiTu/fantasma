import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { SHORT_LIMITS, agentGuide } from "@fantasmai/contracts";
import { DEMOS } from "../src/cloud/landing/demo";
import { cleanIdea, ideaProject, openPendingIdea, pendingIdea, setPendingIdea } from "../src/cloud/landing/idea";
import { projectShots } from "../src/cloud/shorts/script";
import { makeShortProject } from "../src/cloud/shorts/store";

const stored = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
        removeItem: (key: string) => void stored.delete(key),
    },
});
beforeEach(() => stored.clear());

test("an idea typed before sign-in is kept, trimmed and at most as long as Shorts accepts", () => {
    setPendingIdea("  A cat who runs a night market \n");
    assert.equal(pendingIdea(), "A cat who runs a night market");
    assert.equal(cleanIdea("x".repeat(SHORT_LIMITS.ideaChars + 50)).length, SHORT_LIMITS.ideaChars);
});

test("signing in without an idea forgets an earlier one", () => {
    setPendingIdea("An ad for my candle shop");
    setPendingIdea("   ");
    assert.equal(pendingIdea(), "");
    assert.equal(stored.size, 0);
});

test("in Cloud mode the idea waits for the box on Home: nothing is written, or paid for, by itself", async () => {
    Object.defineProperty(globalThis, "location", { configurable: true, value: { pathname: "/" } });
    setPendingIdea("An ad for my candle shop");
    await openPendingIdea("cloud");
    assert.equal(pendingIdea(), "An ad for my candle shop");
});

test("a Short from the landing page is made of moving still pictures, which free credits pay for; other new Shorts are AI video", () => {
    const made = makeShortProject("en");
    const project = ideaProject(made, "An ad for my candle shop");
    assert.deepEqual([project.id, project.topic], [made.id, "An ad for my candle shop"]);
    const [scene] = projectShots(project, [{ caption: "Light one tonight.", prompt: "A candle on a windowsill", durationSec: 6 }]);
    assert.deepEqual([scene.visualKind, scene.motion], ["image", "zoom_in"]);
    assert.equal(made.visualSource, "ai-video");
});

test("an idea is used once, and never pulls someone away from the page they opened", async () => {
    Object.defineProperty(globalThis, "location", { configurable: true, value: { pathname: "/stories" } });
    setPendingIdea("An ad for my candle shop");
    await openPendingIdea("cloud");
    assert.equal(pendingIdea(), "");
});

test("the landing page's assistant examples name tools that exist, and only local ones for files on the user's computer", () => {
    for (const { id, tools } of DEMOS) {
        assert.equal(tools.length, 4, `${id} has a text for four steps`);
        const guide = agentGuide("overview", id === "clips" ? "local" : "hosted");
        for (const tool of tools) assert.match(guide, new RegExp(`\\b${tool}\\b`), `${id}: ${tool}`);
    }
});
