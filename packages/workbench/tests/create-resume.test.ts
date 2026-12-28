import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ModelExecutionError, type ModelTask } from "@infinite-canvas/shared/model-http";
import type { ModelAdapter } from "../src/services/api/models/types";
import { initializeModels } from "../src/services/api/models/runtime";
import { initializeStorage, storage } from "../src/services/storage/runtime";
import { initializeWorkspaceConfig } from "../src/services/workspace-config/runtime";
import type { AudioLog, CreateLog, ImageLog } from "../src/services/create/logs";
import { createMemoryStorage, createMemoryWorkspaceConfig } from "./helpers/storage";

initializeStorage(createMemoryStorage());
initializeWorkspaceConfig(createMemoryWorkspaceConfig());
const adapter = {} as ModelAdapter;
initializeModels(adapter);
const { useCreateGeneration } = await import("../src/pages/create/use-create-generation");
const { readGenerationRecords, readWorkbenchStatus, submittingRecords } = await import("../src/services/generation-records");
const { buildAudioLog } = await import("../src/services/create/logs");
const { defaultConfig } = await import("../src/stores/use-config-store");

/** Stands in for the <audio> a stored voice line's length is read with. */
const audioElement = () => ({ duration: 1, onloadedmetadata: null as (() => void) | null, removeAttribute() {}, load() {}, set src(_url: string) { queueMicrotask(() => this.onloadedmetadata?.()); } });
Object.assign(globalThis, { document: { createElement: audioElement } });

const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const asset = { collection: "media" as const, key: "audio:done", mimeType: "audio/mpeg" };
const task = (status: ModelTask["status"], more?: Partial<ModelTask>) => ({ taskId: "", status, action: "audio", revision: "", createdAt: 0, updatedAt: 0, model: "", ...more }) as ModelTask;

type Wait = { taskId: string; finish: () => void; fail: (terminal: boolean) => void };
let waits: Wait[] = [];
let canceled: string[] = [];
let cancelAnswer = task("cancelled");

/** A host whose voice lines can be picked up again, as in Cloud mode. */
const mediaTasks: NonNullable<ModelAdapter["mediaTasks"]> = {
    wait: (taskId, options) => new Promise((resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal!.reason));
        waits.push({
            taskId,
            finish: () => resolve(task("completed", { taskId, result: asset })),
            fail: (terminal) => {
                if (terminal) options?.onTerminalFailure?.(task("failed", { taskId }));
                reject(new ModelExecutionError("MODEL_FAILED", terminal ? "Refused" : "No connection"));
            },
        });
    }),
    cancel: async (taskId) => { canceled.push(taskId); return cancelAnswer; },
};

/** An open Create page: what it shows, and how to leave it. */
function openPage() {
    const page = new AbortController();
    const shown = new Map<string, CreateLog>();
    let generation!: ReturnType<typeof useCreateGeneration>;
    const records = {
        upsert: (log: CreateLog) => { if (!page.signal.aborted) shown.set(log.id, log); },
        update: (id: string, change: (log: CreateLog) => CreateLog) => { const log = shown.get(id); if (log && !page.signal.aborted) shown.set(id, change(log)); },
        remove: (ids: string[]) => ids.forEach((id) => shown.delete(id)),
    };
    const Page = () => { generation = useCreateGeneration(records, { current: page }, defaultConfig); return null; };
    renderToString(createElement(Page));
    return { generation, leave: () => page.abort(), audio: (id: string) => shown.get(id) as AudioLog | undefined };
}

/** A voice line whose page was reloaded while it was being made. */
async function interrupted() {
    const log = buildAudioLog("Hello", "speech", defaultConfig, "session");
    log.taskId = log.id;
    await storage.audioRecords.setItem(log.id, log);
    return log;
}
const stored = (id: string) => storage.audioRecords.getItem<AudioLog>(id);

beforeEach(async () => {
    waits = [];
    canceled = [];
    cancelAnswer = task("cancelled");
    adapter.mediaTasks = mediaTasks;
    submittingRecords.clear();
    await storage.audioRecords.clear();
    await storage.imageRecords.clear();
    await storage.media.setItem(asset.key, new Blob(["sound"], { type: asset.mimeType }));
});

test("a record with a task is still being made where the host can pick it up, and stopped where it can't", async () => {
    const log = await interrupted();
    const picture = { ...log, kind: "image", id: "picture", taskId: undefined, tasks: [{ taskId: "slot" }], slots: [{ id: "slot" }], images: [] } as unknown as ImageLog;
    await storage.imageRecords.setItem(picture.id, picture);
    await storage.audioRecords.setItem("untracked", { ...log, id: "untracked", taskId: undefined });
    const statuses = async () => Object.fromEntries([...await readGenerationRecords<AudioLog>("audio"), ...await readGenerationRecords<ImageLog>("image")].map((item) => [item.id, item.status]));

    assert.deepEqual(await statuses(), { [log.id]: "pending", untracked: "interrupted", picture: "pending" });
    assert.equal((await readWorkbenchStatus("audio", log.id))[0].status, "running");
    assert.equal((await readWorkbenchStatus("audio", "untracked"))[0].status, "interrupted");

    adapter.mediaTasks = undefined;
    assert.deepEqual(await statuses(), { [log.id]: "interrupted", untracked: "interrupted", picture: "interrupted" });
    assert.equal((await readWorkbenchStatus("audio", log.id))[0].status, "interrupted");
});

test("after a reload the result lands in its record", async () => {
    const log = await interrupted();
    const page = openPage();
    page.generation.resume(log);
    await tick();
    assert.deepEqual(waits.map((wait) => wait.taskId), [log.id]);
    waits[0].finish();
    await tick();
    assert.equal(page.audio(log.id)?.status, "success");
    assert.equal((await stored(log.id))?.audio?.storageKey, asset.key);
});

test("a failed job shows its error; a lost connection leaves the record waiting for the next visit", async () => {
    const [failed, offline] = [await interrupted(), await interrupted()];
    const page = openPage();
    page.generation.resume(failed);
    page.generation.resume(offline);
    await tick();
    waits[0].fail(true);
    waits[1].fail(false);
    await tick();
    assert.equal((await stored(failed.id))?.status, "failed");
    assert.equal((await stored(failed.id))?.error, "Refused");
    assert.equal(page.audio(offline.id)?.error, "No connection");
    assert.equal((await stored(offline.id))?.status, "pending");
    assert.equal((await stored(offline.id))?.error, undefined);
});

test("Stop cancels the job, but keeps a result that was already finished and paid for", async () => {
    const page = openPage();
    const log = await interrupted();
    page.generation.resume(log);
    await tick();
    page.generation.stop("session");
    await tick();
    assert.deepEqual(canceled, [log.id]);
    assert.equal((await stored(log.id))?.status, "failed");

    const late = await interrupted();
    cancelAnswer = task("completed", { result: asset });
    page.generation.resume(late);
    await tick();
    page.generation.stop("session");
    await tick();
    assert.equal((await stored(late.id))?.audio?.storageKey, asset.key);
});

test("leaving the page doesn't end the wait, and the next visit shows the result and can stop it", async () => {
    const [log, other] = [await interrupted(), await interrupted()];
    const first = openPage();
    first.generation.resume(log);
    await tick();
    first.leave();
    const second = openPage();
    second.generation.resume(log);
    await tick();
    assert.equal(waits.length, 1, "it isn't asked for twice");
    waits[0].finish();
    await tick(20);
    assert.equal(second.audio(log.id)?.status, "success");

    second.generation.resume(other);
    await tick();
    second.leave();
    const third = openPage();
    third.generation.resume(other);
    third.generation.stop("session");
    await tick(20);
    assert.deepEqual(canceled, [other.id]);
    assert.equal(third.audio(other.id)?.status, "failed");
});

test("without a host that can pick them up (own-key mode) nothing is followed", async () => {
    adapter.mediaTasks = undefined;
    openPage().generation.resume(await interrupted());
    await tick();
    assert.equal(waits.length, 0);
});
