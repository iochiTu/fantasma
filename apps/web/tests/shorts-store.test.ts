import assert from "node:assert/strict";
import test from "node:test";

/** Just enough IndexedDB for the shorts store: one object store, every request answered a little later. */
const rows = new Map<string, { id: string }>();
const later = <T>(result: T) => {
    const request: { result: T; onsuccess?: () => void } = { result };
    setTimeout(() => request.onsuccess?.(), 1);
    return request;
};
const database = {
    transaction() {
        const transaction: { oncomplete?: () => void; objectStore: () => unknown } = {
            objectStore: () => ({
                getAll: () => later([...rows.values()]),
                put: (row: { id: string }) => { rows.set(row.id, row); },
                delete: (id: string) => { rows.delete(id); },
            }),
        };
        setTimeout(() => transaction.oncomplete?.(), 1);
        return transaction;
    },
};
Object.assign(globalThis, { indexedDB: { open: () => later(database) }, BroadcastChannel: undefined });

const { createShortProject, patchShortProject, readShortProject } = await import("../src/cloud/shorts/store");

test("an edit reads the field and shows before the input event ends, so React keeps what was typed", async () => {
    const { id } = await createShortProject("en");
    const field = { value: "Morning coffee" };
    const saving = patchShortProject(id, (current) => ({ ...current, topic: field.value }));
    // What React does to a controlled field when its event handler returns without a new value.
    field.value = "";
    const saved = await saving;
    assert.equal(saved?.topic, "Morning coffee");
    assert.equal((await readShortProject(id))?.topic, "Morning coffee");
    assert.equal((rows.get(id) as { topic?: string } | undefined)?.topic, "Morning coffee", "the edit is stored");
});

test("edits made one after another all survive", async () => {
    const { id } = await createShortProject("en");
    await Promise.all([..."hello"].map((letter) => patchShortProject(id, (current) => ({ ...current, topic: current.topic + letter }))));
    assert.equal((await readShortProject(id))?.topic, "hello");
});
