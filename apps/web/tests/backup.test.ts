import assert from "node:assert/strict";
import { test } from "node:test";
import { readZip } from "@workbench/lib/zip";
import { collectionOf, restoredLog, restoredShort, storageKeys, withFiles } from "../src/cloud/backup-records";
import type { ShortProject } from "../src/cloud/shorts/store";
import type { Transcript } from "../src/cloud/transcripts/store";
import { unzipBlobs, zipBlobs } from "../src/cloud/zip";
import type { CreateLog } from "@workbench/services/create/logs";

const files = [{ name: "backup.json", data: new Blob(["{\"title\":\"é\"}"]) }, { name: "files/0", data: new Blob([new Uint8Array(70_000).fill(7)]) }, { name: "files/1", data: new Blob([]) }];

for (const [how, largeFrom] of [["small", undefined], ["with 64-bit fields", 10]] as const) test(`a zip comes back as it was: ${how}`, async () => {
    const zip = await zipBlobs(files, { largeFrom }), back = await unzipBlobs(zip);
    assert.deepEqual([...back.keys()], files.map(({ name }) => name));
    for (const { name, data } of files) assert.deepEqual(new Uint8Array(await back.get(name)!.arrayBuffer()), new Uint8Array(await data.arrayBuffer()), name);
});

test("other programs read our zip, and what isn't one of ours is refused", async () => {
    const read = await readZip(await zipBlobs(files));
    assert.equal(await read.get("backup.json")!.text(), "{\"title\":\"é\"}");
    assert.equal(read.get("files/0")!.size, 70_000);
    await assert.rejects(unzipBlobs(new Blob(["not a zip at all, only some text"])));
    const zip = await zipBlobs(files);
    await assert.rejects(unzipBlobs(zip.slice(40_000)), "the beginning is missing");
});

test("the files of a conversation are found wherever they stand", () => {
    const found = storageKeys([{ references: [{ storageKey: "image:a" }], video: { storageKey: "video:b", url: undefined } }, { items: [{ role: "tool", references: [{ storageKey: "image:a" }, { storageKey: "" }] }] }]);
    assert.deepEqual([...found].map((key) => [key, collectionOf(key)]), [["image:a", "images"], ["video:b", "media"]]);
});

test("a restored Short waits for nothing and names no file of the server", () => {
    const short = { id: "s", shots: [
        { id: "1", visualStatus: "running", visualJobId: "job", voiceStatus: "running", voiceLocalAssetId: "v", voiceServerAssetId: "a_v" },
        { id: "2", visualStatus: "done", localAssetId: "p", serverAssetId: "a_p", approvedFrame: { assetId: "f", serverAssetId: "a_f", durationSec: 3 }, takes: [{ kind: "image", assetId: "t", serverAssetId: "a_t" }], voiceStatus: "failed" },
    ] } as unknown as ShortProject;
    assert.deepEqual(restoredShort(short).shots, [
        { id: "1", visualStatus: "idle", voiceStatus: "done", voiceLocalAssetId: "v" },
        { id: "2", visualStatus: "done", localAssetId: "p", approvedFrame: { assetId: "f", durationSec: 3 }, takes: [{ kind: "image", assetId: "t" }], voiceStatus: "failed" },
    ]);
});

test("a generation that was being made is interrupted; a finished one stays as it was", () => {
    const done = { id: "1", kind: "image", status: "success" } as CreateLog;
    assert.equal(restoredLog(done), done);
    assert.deepEqual(restoredLog({ id: "2", kind: "video", status: "pending", taskId: "x" } as CreateLog), { id: "2", kind: "video", status: "interrupted" });
});

test("words that came from the account first get the files the backup has", () => {
    const here = { id: "t", clips: [{ id: "a" }, { id: "b" }, { id: "c", assetId: "new" }], account: { version: 3, elsewhere: ["a", "b"] } } as unknown as Transcript;
    const saved = { id: "t", assetId: "film", clips: [{ id: "a", assetId: "clip" }, { id: "c", assetId: "old" }] } as unknown as Transcript;
    assert.deepEqual(withFiles(here, saved), { id: "t", assetId: "film", clips: [{ id: "a", assetId: "clip" }, { id: "b" }, { id: "c", assetId: "new" }], account: { version: 3, elsewhere: ["b"] } });
    assert.equal(withFiles(here, { id: "t" } as Transcript), here);
});
