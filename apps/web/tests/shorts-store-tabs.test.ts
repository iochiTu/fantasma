import assert from "node:assert/strict";
import test from "node:test";

/** Enough IndexedDB for two tabs on one database: a read answers with what was stored when it was asked for. */
type Row = { id: string; topic?: string };
const rows = new Map<string, Row>();
const reads = { all: 0, one: 0 };
const later = <T>(result: T, ms = 1) => {
    const request: { result: T; onsuccess?: () => void } = { result };
    setTimeout(() => request.onsuccess?.(), ms);
    return request;
};
const database = {
    transaction() {
        const transaction: { oncomplete?: () => void; objectStore: () => unknown } = {
            objectStore: () => ({
                getAll: () => { reads.all++; return later([...rows.values()]); },
                get: (id: string) => { reads.one++; return later(rows.get(id)); },
                put: (row: Row) => { setTimeout(() => rows.set(row.id, row), 1); },
                delete: (id: string) => { setTimeout(() => rows.delete(id), 1); },
            }),
        };
        setTimeout(() => transaction.oncomplete?.(), 2);
        return transaction;
    },
};

/** This tab's end of the channel; `hear` is another tab saying something changed. */
let hear: ((message: unknown) => void) | undefined;
const said: unknown[] = [];
class FakeChannel {
    onmessage?: (event: { data: unknown }) => void;
    constructor() { hear = (data) => this.onmessage?.({ data }); }
    postMessage(message: unknown) { said.push(message); }
}
Object.assign(globalThis, { indexedDB: { open: () => later(database) }, BroadcastChannel: FakeChannel });

const { createShortProject, deleteShortProject, patchShortProject, readShortProject, readShortProjects } = await import("../src/cloud/shorts/store");
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const type = (id: string, text: string) => patchShortProject(id, (current) => ({ ...current, topic: current.topic + text }));

test("another tab's change doesn't undo an edit this tab is still saving", async () => {
    const mine = await createShortProject("en");
    const other = await createShortProject("en");
    const saving = type(mine.id, "Morning ");
    hear!({ id: other.id });
    hear!({ updatedAt: 1 }); // What a tab still on the version before says.
    await new Promise((resolve) => setTimeout(resolve, 2));
    const more = type(mine.id, "coffee");
    await Promise.all([saving, more]);
    await settle();
    assert.equal((await readShortProject(mine.id))?.topic, "Morning coffee");
    assert.equal(rows.get(mine.id)?.topic, "Morning coffee");
});

test("a project deleted here doesn't come back while the delete is being saved", async () => {
    const mine = await createShortProject("en");
    const deleting = deleteShortProject(mine.id);
    hear!({ updatedAt: 1 });
    await deleting;
    await settle();
    assert.equal(await readShortProject(mine.id), undefined);
});

test("another tab's typing rereads only the project it changed, and shows here", async () => {
    const mine = await createShortProject("en");
    const other = await createShortProject("en");
    await settle();
    said.length = 0;
    await type(mine.id, "x");
    assert.deepEqual(said, [{ id: mine.id }], "this tab says which project changed");
    const untouched = (await readShortProjects()).find((project) => project.id === mine.id);
    reads.all = reads.one = 0;
    for (const letter of "hello") {
        rows.set(other.id, { ...rows.get(other.id)!, topic: (rows.get(other.id)!.topic ?? "") + letter });
        hear!({ id: other.id });
    }
    await settle();
    assert.equal((await readShortProject(other.id))?.topic, "hello");
    assert.equal(reads.all, 0, "the other projects aren't read again");
    assert.ok(reads.one <= 5, `${reads.one} reads`);
    assert.equal((await readShortProjects()).find((project) => project.id === mine.id), untouched, "so nothing of theirs is drawn again");
    rows.delete(other.id);
    hear!({ id: other.id });
    await settle();
    assert.equal(await readShortProject(other.id), undefined);
});
