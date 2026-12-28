import assert from "node:assert/strict";
import { test } from "node:test";
import { clippingContentSchema, clippingProjectSchema, clippingSaveSchema, type ClippingProject } from "@fantasmai/contracts";
import { contentOf, fromAccount, merged, toSend, withContent } from "../src/cloud/clipping/account-copy";
import type { Transcript } from "../src/cloud/transcripts/store";

/** What of a long video goes to the account, and how changes made here and elsewhere come together. */

const framing = { startSec: 0, endSec: 9, parts: [], pairs: [] };
const video = (more: Partial<Transcript> = {}): Transcript => ({
    id: "v", title: "Talk", kind: "video", assetId: "local-file", durationSec: 40, language: "en", quality: "fast", createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z",
    sentences: ["One", "Two", "Three", "Four"].map((text, index) => ({ text, startSec: index * 10, endSec: index * 10 + 9, words: [{ at: 0, startSec: index * 10, endSec: index * 10 + 1 }] })), pauses: [{ startSec: 9, endSec: 10 }],
    clips: [{ id: "a", startSec: 0, endSec: 9, title: "A", assetId: "made-a", framing, cutaways: [{ id: "x", assetId: "secret", kind: "image", ai: true, startSec: 1, endSec: 2 }] }, { id: "b", startSec: 10, endSec: 19, title: "B" }], ...more,
});
/** The account after a device sent all it had. */
const stored = (from: Transcript, version = 1): ClippingProject => clippingProjectSchema.parse(JSON.parse(JSON.stringify({ ...contentOf(from), id: from.id, version, updatedAt: from.updatedAt })));
const inStep = (from: Transcript, version = 1) => merged({ ...from, account: { version: 0 } }, stored(from, version));

test("only text goes to the account, and all of what goes is kept there", () => {
    const content = contentOf(video({ corrected: true, stoppedAtSec: 39 })), sent = JSON.stringify(content);
    for (const secret of ["local-file", "made-a", "secret", "framing", "cutaways"]) assert.ok(!sent.includes(secret), secret);
    assert.deepEqual(clippingContentSchema.strict().parse(JSON.parse(sent)), JSON.parse(sent));
    assert.deepEqual(content.clips.map(({ made }) => made), [true, undefined]);
});

test("once in step nothing is sent until something changes, and then only that", () => {
    const now = inStep(video());
    assert.equal(toSend(contentOf(now), now.account!), null);
    assert.deepEqual([now.assetId, now.clips![0]!.assetId, now.clips![0]!.framing], ["local-file", "made-a", framing], "what only this browser has stays");
    assert.equal(toSend(contentOf({ ...now, clips: now.clips!.map((clip) => ({ ...clip, framing: undefined, cropX: undefined })) }), now.account!), null, "faces are this browser's own");
    const renamed = clippingSaveSchema.parse(toSend(contentOf({ ...now, title: "New" }), now.account!));
    assert.deepEqual([renamed.version, Object.keys(renamed.content)], [1, ["title"]]);
    const corrected = inStep(video({ corrected: true }));
    assert.deepEqual(toSend(contentOf({ ...corrected, corrected: undefined }), corrected.account!), { version: 1, content: {}, without: ["corrected"] });
    assert.equal(toSend(contentOf(video()), { version: 0 })!.version, 0);
});

test("a change made elsewhere arrives; one made here meanwhile stays and is sent", () => {
    const now = inStep(video()), theirs = stored(video(), 2);
    theirs.clips[1]!.title = "Better B";
    theirs.clips.push({ id: "c", startSec: 20, endSec: 29, title: "C" });
    const quiet = merged(now, theirs);
    assert.deepEqual([quiet.clips!.map(({ title }) => title), toSend(contentOf(quiet), quiet.account!)], [["A", "Better B", "C"], null]);
    const busy = merged({ ...now, title: "Mine", clips: now.clips!.map((clip) => (clip.id === "a" ? { ...clip, title: "My A", assetId: undefined } : clip)) }, theirs);
    assert.deepEqual([busy.title, busy.clips!.map(({ title }) => title)], ["Mine", ["My A", "Better B", "C"]]);
    const send = toSend(contentOf(busy), busy.account!)!;
    assert.deepEqual([send.version, Object.keys(send.content).sort()], [2, ["clips", "title"]]);
});

test("a clip changed elsewhere lets go of the video made here", () => {
    const now = inStep(video()), theirs = stored(video(), 2);
    theirs.clips[0] = { id: "a", startSec: 0, endSec: 19, title: "Longer" };
    const next = merged(now, theirs);
    assert.deepEqual([next.clips![0]!.assetId, next.clips![0]!.endSec], [undefined, 19]);
});

test("a project of another device comes without files, and says which clips are made there until they change", () => {
    const here = fromAccount(stored(video()));
    assert.deepEqual([here.kind, here.assetId, here.clips![0]!.assetId, here.account!.elsewhere], ["video", undefined, undefined, ["a"]]);
    assert.equal(toSend(contentOf(here), here.account!), null, "opening it here doesn't unmake them");
    const retitled = { ...here, clips: here.clips!.map((clip) => ({ ...clip, title: `${clip.title}!` })) }, sent = toSend(contentOf(retitled), retitled.account!)!;
    assert.deepEqual(sent.content.clips!.map(({ made }) => made), [undefined, undefined]);
    // Once that is kept, it stays that way.
    const { id: _id, version, updatedAt: _at, changedBy: _by, ...base } = stored(retitled, 2);
    assert.equal(contentOf({ ...retitled, account: { ...retitled.account!, version, base } }).clips[0]!.made, undefined);
});

test("what an assistant changed is named until the user has seen it", () => {
    const now = inStep(video()), changedBy = { name: "Claude", at: "2026-12-02T10:00:00.000Z" };
    const next = merged({ ...now, account: { ...now.account!, seenAt: "2026-12-01T00:00:00.000Z" } }, { ...stored(video(), 2), changedBy });
    assert.deepEqual([next.account!.changedBy, next.account!.seenAt], [changedBy, "2026-12-01T00:00:00.000Z"]);
    assert.equal(merged(next, stored(video(), 3)).account!.changedBy, undefined);
    assert.equal(withContent(video(), contentOf(video())).clips!.length, 2);
});
