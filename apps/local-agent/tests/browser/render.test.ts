import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { png, wav } from "../fixtures";

/**
 * The built file, started the way an agent starts it, with this computer's real browser. Needs Chrome or Edge with
 * H.264 and AAC encoding (Windows, macOS), so it isn't part of `test`: run `pnpm --filter @fantasmai/local-agent test:browser`.
 */
type Media = { id: string; path: string; kind: string; durationSec?: number; width?: number; height?: number; hasSound?: boolean; usable: boolean; ai?: true };
type Job = { id: string; status: string; error?: string; result?: { media: string; path: string; durationSec: number; width: number; height: number; aiLabelled: boolean } };

let folder: string, client: Client;
const call = async <T>(name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }) as { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[]; structuredContent?: T };
    assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`);
    return result;
};
const finish = async (job: Job) => {
    for (let i = 0; i < 6 && (job.status === "queued" || job.status === "running"); i++) job = (await call<{ job: Job }>("get_local_job", { id: job.id, waitSeconds: 25 })).structuredContent!.job;
    assert.equal(job.status, "succeeded", job.error);
    return job.result!;
};

before(async () => {
    folder = await mkdtemp(join(tmpdir(), "fantasmai-local-test-"));
    client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({
        command: process.execPath, args: [fileURLToPath(new URL("../../dist/fantasmai-local.mjs", import.meta.url))],
        env: { ...process.env as Record<string, string>, FANTASMAI_HOME: join(folder, "home"), FANTASMAI_API_KEY: "", FANTASMAI_API_URL: "" },
    }));
});
after(async () => {
    await client?.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test("an agent joins local files into a captioned video on this computer", async () => {
    await writeFile(join(folder, "red photo.png"), png(1280, 720, [200, 30, 30]));
    await writeFile(join(folder, "blue.png"), png(720, 1280, [30, 30, 200]));
    await writeFile(join(folder, "line.wav"), wav(2, 440));
    await writeFile(join(folder, "talk.srt"), "1\n00:00:01,000 --> 00:00:02,500\nHello from a file\n");
    await writeFile(join(folder, "secret.pdf"), "%PDF-1.7 not media");

    const added = (await call<{ files: Media[]; refused: unknown[] }>("add_local_files", { paths: [folder, join(folder, "secret.pdf")] })).structuredContent!;
    assert.deepEqual(added.files.map((file) => file.kind), ["image", "audio", "image", "subtitles"]);
    assert.equal(added.refused.length, 1, "a document is refused");
    const [blue, line, red, talk] = added.files as [Media, Media, Media, Media];
    assert.equal(line.durationSec, 2);

    // A first video, with a tone, stands in for the user's own footage.
    const first = await finish((await call<{ job: Job }>("render_local_video", {
        title: "My talk", hasAiMedia: false, aspectRatio: "16:9", resolution: "720p", clips: [{ media: red.id, durationSec: 4, motion: "none", voice: line.id }],
    })).structuredContent!.job);
    assert.match(first.path, /My talk\.mp4$/);
    assert.ok(!(await readFile(first.path)).includes("AI-generated"), "footage without AI media isn't labelled");
    const [footage] = (await call<{ files: Media[] }>("list_local_media", { kind: "video" })).structuredContent!.files;
    assert.deepEqual([footage!.id, footage!.hasSound, footage!.width, footage!.height, footage!.usable], [first.media, true, 1280, 720, true]);

    // Then real footage (trimmed, its own sound, subtitles from a file) followed by a still with a caption.
    const second = await finish((await call<{ job: Job }>("render_local_video", {
        title: "Mixed", hasAiMedia: true, aspectRatio: "9:16", resolution: "720p", captionStyle: { position: "center", size: "large", animation: "pop" }, watermark: "@me",
        clips: [{ media: footage!.id, startSec: 0.5, endSec: 3, subtitles: talk.id }, { media: blue.id, durationSec: 2, caption: "And then", crossfade: true }],
        music: { media: line.id, volume: 0.1 },
    })).structuredContent!.job);
    assert.deepEqual([second.width, second.height, second.durationSec, second.aiLabelled], [720, 1280, 4, true]);
    assert.ok((await readFile(second.path)).includes("AI-generated with Fantasmai"));

    const seen = await call("view_local_media", { media: second.media, count: 4 });
    const images = seen.content.filter((part) => part.type === "image");
    assert.equal(images.length, 4);
    if (process.env.KEEP_FRAMES) await Promise.all(images.map((image, index) => writeFile(join(process.env.KEEP_FRAMES!, `frame-${index}.webp`), Buffer.from(image.data!, "base64"))));
    assert.deepEqual((await readdir(join(folder, "home", "videos"))).sort(), ["Mixed.mp4", "My talk.mp4"], "no half-written files are left");
});

test("a render can be stopped, and leaves nothing behind", async () => {
    const [image] = (await call<{ files: Media[] }>("list_local_media", { kind: "image" })).structuredContent!.files;
    const { job } = (await call<{ job: Job }>("render_local_video", { hasAiMedia: false, clips: Array.from({ length: 5 }, () => ({ media: image!.id, durationSec: 50 })), waitSeconds: 3 })).structuredContent!;
    assert.equal(job.status, "running");
    assert.equal((await call<{ job: Job }>("cancel_local_job", { id: job.id })).structuredContent!.job.status, "canceled");
    assert.equal((await readdir(join(folder, "home", "videos"))).length, 2);
});
