import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../../packages/workbench/public/push-sw.js", import.meta.url), "utf8");

/** The worker with a browser around it that notes what it does. */
function worker(open: string[] = []) {
    const on: Record<string, (event: unknown) => void> = {}, did: unknown[] = [];
    const self = {
        location: { origin: "https://app.example.com" }, skipWaiting: async () => undefined, addEventListener: (name: string, listener: (event: unknown) => void) => { on[name] = listener; },
        registration: { showNotification: async (title: string, options: object) => { did.push(["show", title, { ...options }]); } },
        clients: { matchAll: async () => open.map((url) => ({ url, focus: async () => { did.push(["focus", url]); } })), openWindow: async (url: string) => { did.push(["open", url]); } },
    };
    vm.runInNewContext(source, { self, URL });
    const fire = async (name: string, event: object) => { let work: unknown; on[name]!({ ...event, waitUntil: (done: unknown) => { work = done; } }); await work; };
    return { did, push: (data: unknown) => fire("push", { data: { json: () => { if (data === undefined) throw new Error("no JSON"); return data; } } }), press: (path?: unknown) => fire("notificationclick", { notification: { data: { path }, close: () => undefined } }) };
}

test("the worker shows what the API sends, and nothing else", async () => {
    const { did, push } = worker();
    await push({ title: "Your video is ready", body: "Salt", path: "/made/st_1", tag: "pv_1" });
    await push(undefined);
    await push({});
    assert.equal(JSON.stringify(did), JSON.stringify([["show", "Your video is ready", { body: "Salt", tag: "pv_1", icon: "/logo.svg", data: { path: "/made/st_1" } }]]));
});

test("pressing it opens the video's page, or the tab that has it, and never another site", async () => {
    const elsewhere = worker(["https://app.example.com/projects"]);
    await elsewhere.press("/made/st_1");
    await elsewhere.press("//evil.example/x");
    await elsewhere.press("https://evil.example/x");
    await elsewhere.press(undefined);
    assert.deepEqual(elsewhere.did, [["open", "https://app.example.com/made/st_1"], ["open", "https://app.example.com/"]]);
    const there = worker(["https://app.example.com/made/st_1?do=post"]);
    await there.press("/made/st_1");
    assert.deepEqual(there.did, [["focus", "https://app.example.com/made/st_1?do=post"]]);
});

test("it is registered where no page lives, so the plugins' worker keeps its pages", () => {
    assert.match(readFileSync(new URL("../src/cloud/push.ts", import.meta.url), "utf8"), /const SCOPE = "\/push\/"/);
    assert.ok(!readFileSync(new URL("../src/router.tsx", import.meta.url), "utf8").includes('"/push'));
    assert.ok(!/clients\.claim|addEventListener\("fetch"/.test(source));
});
