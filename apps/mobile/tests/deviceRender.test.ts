import assert from "node:assert/strict";
import { test } from "node:test";
import { base64ByteLength, base64ToBytes } from "../src/deviceRender/base64.ts";
import { DEVICE_RENDER_LIMITS, withinDeviceRenderLimits } from "../src/deviceRender/limits.ts";
import {
    changeRender, dropRender, latestStoryRender, parseRenderList, preferLocalRender, putRender, type LocalRender,
} from "../src/deviceRender/renderList.ts";

test("base64ToBytes decodes what Node encodes, with and without padding, at every length", () => {
    for (let length = 0; length < 70; length++) {
        const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + length) & 255);
        const encoded = Buffer.from(bytes).toString("base64");
        assert.deepEqual([...base64ToBytes(encoded)], [...bytes], `padded, length ${length}`);
        assert.deepEqual([...base64ToBytes(encoded.replace(/=+$/, ""))], [...bytes], `unpadded, length ${length}`);
        assert.equal(base64ByteLength(encoded), length, `byte length, padded, length ${length}`);
        assert.equal(base64ByteLength(encoded.replace(/=+$/, "")), length, `byte length, unpadded, length ${length}`);
    }
    const big = Uint8Array.from({ length: 2 * 1024 * 1024 + 1 }, (_, i) => (i * 7919) & 255);
    assert.deepEqual(base64ToBytes(Buffer.from(big).toString("base64")), big);
});

test("base64ToBytes refuses text that isn't base64", () => {
    assert.throws(() => base64ToBytes("ab$d"));
    assert.throws(() => base64ToBytes("abcde"));
});

test("the phone renders up to its limit per resolution and leaves longer ones to the server", () => {
    assert.equal(withinDeviceRenderLimits("720p", DEVICE_RENDER_LIMITS["720p"]), true);
    assert.equal(withinDeviceRenderLimits("720p", DEVICE_RENDER_LIMITS["720p"] + 1), false);
    assert.equal(withinDeviceRenderLimits("1080p", 59), true);
    assert.equal(withinDeviceRenderLimits("1080p", 0), false);
});

const render = (id: string, createdAt: string, change: Partial<LocalRender> = {}): LocalRender => ({
    id, kind: "render", storyId: "story_1", title: "A story", fileName: `${id}.mp4`, width: 720, height: 1280,
    durationSec: 60, bytes: 1_000_000, createdAt, ...change,
});

test("the list of renders on the phone keeps the newest first and survives broken saves", () => {
    const first = render("r1", "2026-12-15T10:00:00.000Z");
    const second = render("r2", "2026-12-16T10:00:00.000Z", { kind: "animatic" });
    let list = putRender(putRender([], first), second);
    assert.deepEqual(list.map((item) => item.id), ["r2", "r1"]);

    list = putRender(list, { ...first, title: "Renamed" });
    assert.equal(list.length, 2);
    assert.equal(list.find((item) => item.id === "r1")?.title, "Renamed");

    list = changeRender(list, "r1", { uploadedAssetId: "asset_9" });
    assert.equal(list.find((item) => item.id === "r1")?.uploadedAssetId, "asset_9");
    assert.equal(latestStoryRender(list, "story_1", "render")?.id, "r1");
    assert.equal(latestStoryRender(list, "story_1", "animatic")?.id, "r2");
    assert.equal(latestStoryRender(list, "story_2", "render"), undefined);

    assert.deepEqual(parseRenderList(JSON.stringify(list)), list);
    assert.deepEqual(parseRenderList(JSON.stringify([...list, { id: "broken" }, null])).map((item) => item.id), ["r2", "r1"]);
    assert.deepEqual(parseRenderList("not json"), []);
    assert.deepEqual(parseRenderList(null), []);
    assert.deepEqual(dropRender(list, "r2").map((item) => item.id), ["r1"]);
});

test("a story card shows the newer of the phone's render and the server's take, and the phone's copy of its own upload", () => {
    const local: LocalRender = {
        id: "br_1", kind: "render", storyId: "st_1", title: "Fox", fileName: "br_1.mp4", width: 720, height: 1280,
        durationSec: 30, bytes: 1000, createdAt: "2026-12-16T10:00:00.000Z",
    };
    assert.equal(preferLocalRender(undefined, { createdAt: "2026-12-16T09:00:00.000Z" }), undefined);
    assert.equal(preferLocalRender(local, undefined), local);
    assert.equal(preferLocalRender(local, { createdAt: "2026-12-16T09:00:00.000Z", assetId: "a_old" }), local, "the server's take is older");
    assert.equal(preferLocalRender(local, { createdAt: "2026-12-16T11:00:00.000Z", assetId: "a_new" }), undefined, "the server rendered since");
    const uploaded = { ...local, uploadedAssetId: "a_up" };
    assert.equal(preferLocalRender(uploaded, { createdAt: "2026-12-16T11:00:00.000Z", assetId: "a_up" }), uploaded, "the take is this render's upload");
    assert.equal(preferLocalRender(local, { assetId: "a_x" }), local, "a take without a time");
});
