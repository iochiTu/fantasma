import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { GenerationRequest } from "@fantasmai/contracts";
import { Store } from "../src/store.ts";
import { testDatabase } from "./helpers.ts";

/**
 * What must hold when requests arrive at the same moment, possibly on different API servers. On PGlite the
 * requests take turns; with TEST_DATABASE_URL they really run at once on separate connections.
 */

const NOW = Date.parse("2026-12-04T10:00:00Z");

/** Two stores on one database: two API servers. */
function servers(now = () => NOW) {
    const database = testDatabase();
    return [new Store(database, now), new Store(database, now)] as const;
}

const newUser = (store: Store, credits = 100) => store.ensureUser({ externalId: `ext_${randomUUID()}`, locale: "en", signupCredits: credits });

function newJob(userId: string, taskCredits: number[]) {
    return {
        userId,
        kind: "image" as const,
        modelId: "flux-2-pro",
        provider: "bfl",
        prompt: "a fox",
        request: { kind: "image", modelId: "flux-2-pro", prompt: "a fox" } as unknown as GenerationRequest,
        parentAssetIds: [],
        heldCredits: taskCredits.reduce((sum, credits) => sum + credits, 0),
        deadlineAt: NOW + 3600_000,
        taskCredits,
        maxActiveJobs: 100,
    };
}

test("a first sign-in on several servers at once makes one account with one signup grant", async () => {
    const [a, b] = servers();
    const users = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b).ensureUser({ externalId: "ext_same", locale: "en", signupCredits: 100 })));
    assert.equal(new Set(users.map((user) => user.id)).size, 1);
    assert.equal((await a.balance(users[0].id)).balance, 100);
});

test("one address gets the signup credits once, whatever its +tag, even signing up at the same moment", async () => {
    const [a, b] = servers();
    const emails = ["ana+1@example.com", "Ana+2@Example.com", "ana@example.com", "ana+a+b@example.com"];
    const users = await Promise.all(emails.map((email, i) => (i % 2 ? a : b).ensureUser({ externalId: `ext_${email}`, email, locale: "en", signupCredits: 100 })));
    assert.equal(new Set(users.map((user) => user.id)).size, 4, "each is still an account of its own");
    const balances = await Promise.all(users.map(async (user) => (await a.balance(user.id)).balance));
    assert.deepEqual(balances.sort((x, y) => x - y), [0, 0, 0, 100]);
    for (const email of ["ann@example.com", "ana@example.org", "an.a@example.com"]) {
        const other = await a.ensureUser({ externalId: `ext_${email}`, email, locale: "en", signupCredits: 100 });
        assert.equal((await a.balance(other.id)).balance, 100, email);
    }
});

test("changing address doesn't free the first one for a second grant, before or after deleting the account", async () => {
    const [store] = servers();
    const signUp = (externalId: string, email: string) => store.ensureUser({ externalId, email, locale: "en", signupCredits: 100 });
    const user = await signUp("ext_1", "ana@example.com");
    await signUp("ext_1", "bea@example.com");
    assert.equal((await store.balance((await signUp("ext_2", "ana+x@example.com")).id)).balance, 0);
    await store.deleteAccount(user.id);
    assert.equal((await store.balance((await signUp("ext_3", "ana@example.com")).id)).balance, 0);
    assert.equal((await store.balance((await signUp("ext_4", "bea@example.com")).id)).balance, 0);
});

test("credit holds and jobs started at once never spend more than the balance", async () => {
    const [a, b] = servers();
    const user = await newUser(a, 100);
    const holds = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b).holdCredits({ userId: user.id, credits: 20, maxActive: 100, ttlMs: 60_000 })));
    const jobs = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b).createJob(newJob(user.id, [20]))));
    const granted = holds.filter((hold) => hold.ok).length + jobs.filter((job) => job.ok).length;
    assert.equal(granted, 5, "100 credits cover five 20-credit requests");
    assert.deepEqual(await a.balance(user.id), { balance: 100, held: 100, available: 0 });
});

test("two runners never claim the same task, and a claim lapses if its runner disappears", async () => {
    const [a, b] = servers();
    const user = await newUser(a, 1000);
    const created = await a.createJob(newJob(user.id, [10, 10, 10, 10, 10, 10, 10, 10]));
    assert.ok(created.ok);
    const [first, second] = await Promise.all([a.dueTasks(NOW, 5), b.dueTasks(NOW, 5)]);
    const claimed = [...first, ...second].map((task) => task.id);
    assert.equal(claimed.length, 8);
    assert.equal(new Set(claimed).size, 8, "each task was claimed once");
    assert.deepEqual(await a.dueTasks(NOW + 60_000, 64), [], "claimed tasks aren't handed out again while their runner works on them");
    assert.equal((await b.dueTasks(NOW + 5 * 60_000, 64)).length, 8, "after the lease, another server takes over");
});

test("a job whose last tasks finish at once is charged once", async () => {
    const [a, b] = servers();
    const user = await newUser(a, 100);
    const created = await a.createJob(newJob(user.id, [10, 15]));
    assert.ok(created.ok);
    const tasks = await a.dueTasks(NOW, 64);
    for (const task of tasks) await a.markSubmitted(task, { id: task.id }, NOW + 1000);
    await Promise.all(tasks.map((task, i) => (i % 2 ? a : b).completeTask(task, {
        id: `a_${randomUUID()}`, userId: user.id, kind: "image", contentType: "image/png", storageKey: `${user.id}/${task.id}.png`, bytes: 1,
        source: "generated", jobId: created.job.id, parentAssetIds: [],
    })));
    const finished = (await Promise.all([a.finishIfDone(created.job.id), b.finishIfDone(created.job.id), a.finishIfDone(created.job.id)])).filter(Boolean);
    assert.equal(finished.length, 1, "one call finishes the job");
    assert.equal(finished[0]?.chargedCredits, 25);
    assert.deepEqual(await a.balance(user.id), { balance: 75, held: 0, available: 75 });
    assert.equal((await a.creditEntries(user.id)).filter((entry) => entry.reason === "generation").length, 1);
});

test("of two sync writes expecting the same revision, exactly one wins", async () => {
    const [a, b] = servers();
    const user = await newUser(a);
    const write = (store: Store, condition: { ifMatch?: string; ifNoneMatch?: boolean }) => store.writeSyncObject({
        userId: user.id, path: "canvas/manifest.json", storageKey: `${user.id}/sync/${randomUUID()}`, contentType: "application/json", bytes: 10, condition, quotaBytes: 1000,
    });
    const created = await Promise.all([write(a, { ifNoneMatch: true }), write(b, { ifNoneMatch: true })]);
    assert.equal(created.filter((result) => result.ok).length, 1);
    const revision = (await a.syncObject(user.id, "canvas/manifest.json"))!.revision;
    const replaced = await Promise.all([write(a, { ifMatch: revision }), write(b, { ifMatch: revision }), write(a, { ifMatch: revision })]);
    assert.equal(replaced.filter((result) => result.ok).length, 1);
});

test("an invite code is made once per user, even when asked for at once", async () => {
    const [a, b] = servers();
    const user = await newUser(a);
    const codes = await Promise.all([a.referralCode(user.id), b.referralCode(user.id), a.referralCode(user.id)]);
    assert.equal(new Set(codes).size, 1);
});

test("every table shuts out other database roles (row-level security)", async () => {
    const database = testDatabase();
    const { rows } = await database.query("SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'r'");
    assert.ok(rows.length >= 11, "the schema was created");
    assert.deepEqual(rows.filter((row) => !row.relrowsecurity).map((row) => row.relname), [], "tables without row-level security");
});

test("a story write never takes over another story's scenes or shots, even when it names their ids", async () => {
    const [store] = servers();
    const alice = await newUser(store);
    const bob = await newUser(store);
    const fields = {
        projectId: null, title: "Moon", idea: "Moon", format: "long" as const, aspect: "16:9" as const, targetSec: 60, contentLocale: "en", logline: "",
        step: "storyboard" as const, style: { preset: "cinematic", palette: "", lighting: "", lens: "", negative: "", refAssetIds: [] }, cast: [], locations: [],
    };
    const shot = (id: string, description: string) => ({ id, description, camera: "", durationSec: 4, characterIds: [], transition: "cut" as const });
    const mine = await store.createStory(alice.id, fields);
    const scripted = await store.writeStory({ userId: alice.id, storyId: mine.id, version: mine.version, scenes: [{ id: "sc_1", title: "Alice's", summary: "", shots: [shot("sh_1", "Alice's shot")] }] });
    assert.ok(scripted.ok);
    const theirs = await store.createStory(bob.id, fields);
    await assert.rejects(store.writeStory({ userId: bob.id, storyId: theirs.id, version: theirs.version, scenes: [{ id: "sc_1", title: "Bob's", summary: "", shots: [] }] }), /belongs to another story/);
    await assert.rejects(store.writeStory({ userId: bob.id, storyId: theirs.id, version: theirs.version, scenes: [{ id: "sc_2", title: "Bob's", summary: "", shots: [shot("sh_1", "Bob's shot")] }] }), /belongs to another story/);
    await assert.rejects(store.writeStory({ userId: bob.id, storyId: theirs.id, version: theirs.version, sceneShots: { sceneId: "sc_1", shots: [shot("sh_2", "Bob's shot")] } }), /belongs to another story/);
    const read = await store.writeStory({ userId: alice.id, storyId: mine.id, version: scripted.story.version, fields: { title: "Moon" } });
    assert.ok(read.ok);
    assert.deepEqual(read.story.scenes.map((scene) => [scene.id, scene.title, scene.shots.map((item) => [item.id, item.description])]), [["sc_1", "Alice's", [["sh_1", "Alice's shot"]]]]);
    const bobs = await store.writeStory({ userId: bob.id, storyId: theirs.id, version: theirs.version, fields: { title: "Moon" } });
    assert.ok(bobs.ok);
    assert.deepEqual(bobs.story.scenes, [], "the refused writes left nothing behind");
});
