import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, assetListSchema, assetSchema, generationJobResponseSchema } from "@fantasmai/contracts";
import { setup } from "./helpers.ts";

/** A PNG signature and IHDR header for a width × height image: enough to be recognized and measured. */
function png(width: number, height: number) {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
const webp = new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ");

function upload(s: ReturnType<typeof setup>, body: Uint8Array<ArrayBuffer>, user?: string, contentType = "application/octet-stream") {
    return s.call("/v1/assets", { method: "POST", body, user, headers: { "Content-Type": contentType } });
}

async function uploaded(response: Response) {
    assert.equal(response.status, 201, await response.clone().text());
    return assetSchema.parse((await response.json()).asset);
}

const fields = async (response: Response) => ({ status: response.status, ...apiErrorSchema.parse(await response.json()).error }).fields;

test("an uploaded image becomes one of the user's assets", async () => {
    const s = setup();
    const asset = await uploaded(await upload(s, png(640, 480)));
    assert.deepEqual([asset.kind, asset.contentType, asset.source, asset.width, asset.height, asset.bytes], ["image", "image/png", "upload", 640, 480, 33]);
    assert.deepEqual(asset.parentAssetIds, []);
    const file = await s.app.request(asset.url);
    assert.equal(file.headers.get("content-type"), "image/png");
    assert.equal((await file.arrayBuffer()).byteLength, 33);
    const library = assetListSchema.parse(await (await s.call("/v1/assets")).json());
    assert.deepEqual(library.assets.map((item) => item.id), [asset.id]);
});

test("the file's own bytes decide its type, not the Content-Type header", async () => {
    const s = setup();
    assert.equal((await uploaded(await upload(s, jpeg, undefined, "image/png"))).contentType, "image/jpeg");
    assert.equal((await uploaded(await upload(s, webp))).contentType, "image/webp");
    assert.deepEqual(await fields(await upload(s, new TextEncoder().encode("<svg/>"), undefined, "image/png")), { file: ["unsupported_type"] });
    assert.deepEqual(await fields(await upload(s, new Uint8Array())), { file: ["unsupported_type"] });
    const huge = new Uint8Array(20 * 1024 * 1024 + 1);
    huge.set(png(1, 1));
    assert.deepEqual(await fields(await upload(s, huge)), { _: ["too_large"] });
});

test("uploads can be used as references, but only by their owner", async () => {
    const s = setup();
    const asset = await uploaded(await upload(s, png(1024, 1024)));
    const edit = await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "make it night", referenceAssetIds: [asset.id] });
    assert.equal(edit.status, 202);
    assert.deepEqual(generationJobResponseSchema.parse(await edit.json()).job.parentAssetIds, [asset.id]);
    const stolen = await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "mine now", referenceAssetIds: [asset.id] }, "bob0001");
    assert.deepEqual(await fields(stolen), { referenceAssetIds: ["not_found"] });
    assert.equal((await s.call(`/v1/assets/${asset.id}`, { user: "bob0001" })).status, 404);
});
