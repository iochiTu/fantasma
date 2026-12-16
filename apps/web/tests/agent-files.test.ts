import { test } from "node:test";
import assert from "node:assert/strict";
import type { Asset } from "@fantasmai/contracts";
import { AgentFiles, type AgentFilesHost, type AgentFilesProgress } from "../src/cloud/agent-renders/files.ts";

class Gone extends Error {}
class Full extends Error {}

const MINUTE = 60_000;
const START = Date.parse("2026-01-01T00:00:00.000Z");
const file = (id: string, minute: number) => ({ id, kind: "image", createdAt: new Date(START + minute * MINUTE).toISOString(), agentMade: true }) as Asset;

/** A server with some files and a Library that notes each copy. `page` serves `size` files at a time, newest first. */
function fake({ size = 100, copy }: { size?: number; copy?: (id: string) => Promise<void> } = {}) {
    const server: Asset[] = [];
    const copied: string[] = [];
    const state: { saved?: AgentFilesProgress; pages: number; full: number } = { pages: 0, full: 0 };
    const controller = new AbortController();
    const host: AgentFilesHost = {
        page: async (cursor) => {
            state.pages++;
            const all = [...server].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
            const from = Number(cursor ?? 0);
            return { assets: all.slice(from, from + size), nextCursor: from + size < all.length ? String(from + size) : null };
        },
        copy: async ({ id }) => {
            await copy?.(id);
            copied.push(id);
        },
        isGone: (error) => error instanceof Gone,
        isFull: (error) => error instanceof Full,
        read: () => state.saved && structuredClone(state.saved),
        write: (progress) => { state.saved = structuredClone(progress); },
        full: () => { state.full++; },
    };
    /** A page opened now: what it knows comes from what was saved. */
    const visit = () => new AgentFiles(host, controller.signal);
    return { server, copied, state, controller, visit };
}

async function quietly(run: () => Promise<void>) {
    const { warn } = console;
    console.warn = () => {};
    try { await run(); } finally { console.warn = warn; }
}

test("files made before the setting was turned on stay on the server; later ones are copied once, oldest first", async () => {
    const f = fake();
    f.server.push(file("old", 0), file("just before", 59));
    const files = f.visit();
    await files.check();
    assert.deepEqual(f.copied, []);
    f.server.push(file("b", 61), file("a", 60));
    await files.check();
    await files.check();
    assert.deepEqual(f.copied, ["a", "b"]);
    // The next visit asks for what came meanwhile, and nothing the user may have deleted here since comes back.
    f.server.push(file("c", 600));
    await f.visit().check();
    await f.visit().check();
    assert.deepEqual(f.copied, ["a", "b", "c"]);
    assert.deepEqual(f.state.saved?.done, ["c"], "older files needn't be remembered");
});

test("an account without files starts with everything that comes", async () => {
    const f = fake();
    const files = f.visit();
    await files.check();
    f.server.push(file("first", 1));
    await files.check();
    assert.deepEqual(f.copied, ["first"]);
});

test("a file listed a little late is still found", async () => {
    const f = fake();
    const files = f.visit();
    await files.check();
    f.server.push(file("newer", 30));
    await files.check();
    f.server.push(file("late", 25));
    await files.check();
    assert.deepEqual(f.copied, ["newer", "late"]);
});

test("many files are read page by page, and only as far back as needed", async () => {
    const f = fake({ size: 2 });
    for (let i = 0; i < 20; i++) f.server.push(file(`old-${i}`, i));
    const files = f.visit();
    await files.check();
    for (let i = 0; i < 5; i++) f.server.push(file(`new-${i}`, 100 + i));
    f.state.pages = 0;
    await files.check();
    assert.deepEqual(f.copied, ["new-0", "new-1", "new-2", "new-3", "new-4"]);
    assert.ok(f.state.pages < 12, `${f.state.pages} pages`);
    f.state.pages = 0;
    await files.check();
    assert.ok(f.state.pages <= 3, `${f.state.pages} pages`);
});

test("a file that fails is tried again later, whatever came after it, and left alone after five tries", () => quietly(async () => {
    let broken = true;
    const tries: string[] = [];
    const f = fake({ copy: async (id) => { tries.push(id); if (id === "never" || (id === "a" && broken)) throw new Error("offline"); } });
    await f.visit().check();
    f.server.push(file("a", 0), file("never", 1), file("b", 600));
    await f.visit().check();
    assert.deepEqual(f.copied, ["b"]);
    broken = false;
    for (let i = 0; i < 6; i++) await f.visit().check();
    assert.deepEqual(f.copied, ["b", "a"]);
    assert.equal(tries.filter((id) => id === "never").length, 5);
    assert.deepEqual(f.state.saved?.failed, {});
}));

test("a file deleted from the account meanwhile is skipped", () => quietly(async () => {
    const f = fake({ copy: async (id) => { if (id === "a") throw new Gone(); } });
    await f.visit().check();
    f.server.push(file("a", 0), file("b", 1));
    await f.visit().check();
    await f.visit().check();
    assert.deepEqual(f.copied, ["b"]);
}));

test("a full browser says so once and stops; the next visit carries on where it was", async () => {
    let room = 1;
    const f = fake({ copy: async () => { if (room-- <= 0) throw new Full(); } });
    const files = f.visit();
    await files.check();
    f.server.push(file("a", 0), file("b", 1), file("c", 2));
    await files.check();
    await files.check();
    assert.deepEqual([f.copied, f.state.full], [["a"], 1]);
    room = 10;
    await f.visit().check();
    assert.deepEqual(f.copied, ["a", "b", "c"]);
});

test("turning the setting off stops at once and leaves nothing behind", async () => {
    const f = fake({ copy: async (id) => { if (id === "a") { f.controller.abort(); f.state.saved = undefined; } } });
    const files = f.visit();
    await files.check();
    f.server.push(file("a", 0), file("b", 1));
    await files.check();
    assert.deepEqual([f.copied, f.state.saved], [["a"], undefined]);
});

test("asked while it is copying, it looks once more instead of twice at the same time", async () => {
    let release = () => {};
    const f = fake({ copy: (id) => (id === "a" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve()) });
    const files = f.visit();
    await files.check();
    f.server.push(file("a", 0));
    const first = files.check();
    await new Promise((resolve) => setImmediate(resolve));
    f.server.push(file("b", 1));
    void files.check();
    void files.check();
    release();
    await first;
    assert.deepEqual(f.copied, ["a", "b"]);
});
