import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { RenderRequest } from "@fantasmai/contracts";
import { build } from "esbuild";
import { runInBrowser } from "../../src/browser";
import { wav } from "../fixtures";
import type { SoundEvent, SoundJob } from "./page/sound-job";

/**
 * A long video's sound is mixed in chapters (packages/story-render/src/audio.ts). Mixed whole it has to be the same, or the borders
 * would be heard: voices, a crossfade, a sound effect and music that go across them, with music shorter and longer than what is decoded whole,
 * and a bang at a border, which is turned down for a moment on both sides of it.
 */
test("a sound mixed in chapters is the one mixed whole", async () => {
    const folder = await mkdtemp(join(tmpdir(), "fantasmai-sound-"));
    try {
        const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL("./page/sound.ts", import.meta.url))], bundle: true, format: "iife", write: false, logLevel: "warning" });
        const sounds = { voice: wav(5.3, 220), effect: wav(2, 900), music: wav(8.21, 440), longMusic: wav(320, 330), bang: wav(0.03, 1200, 32_000) };
        const paths = new Map(Object.keys(sounds).map((id) => [id, join(folder, `${id}.wav`)]));
        await Promise.all(Object.entries(sounds).map(([id, bytes]) => writeFile(paths.get(id)!, bytes)));

        // Shots of 5.77 s, so that the 7 s chapters end inside them, every third dissolving from the one before.
        const seconds = 5.77, fade = 0.5, crossfades = (index: number) => index % 3 === 2 && index < 8;
        const segments: SoundJob["schedule"]["segments"] = [];
        let end = 0;
        for (let index = 0; index < 8; index++) {
            const overlapInSec = crossfades(index) ? fade : 0, startSec = end - overlapInSec;
            segments.push({ index, assetId: "picture", kind: "image", durationSec: seconds, trimStartSec: 0, voiceAssetId: "voice", width: 720, height: 1280, startSec, overlapInSec, overlapOutSec: crossfades(index + 1) ? fade : 0 });
            end = startSec + seconds;
        }
        const request = (assetId: string, duck: boolean) => ({
            kind: "render", clips: segments.map(() => ({ assetId: "picture", durationSec: seconds })), captions: [], clipAudio: true,
            music: { assetId, volume: 0.4, startSec: 3.3, atSec: 1.7, duck }, audioCues: [{ assetId: "effect", atSec: 20.2, volume: 0.8 }],
        }) as unknown as RenderRequest;
        const loud = request("music", true), bangs = { ...loud, audioCues: [0, 1, 2].map(() => ({ assetId: "bang", atSec: 20.985, volume: 1 })) } as RenderRequest;
        const job: SoundJob = {
            schedule: { width: 720, height: 1280, fps: 30, durationSec: end, totalFrames: Math.round(end * 30), segments }, chapterSec: 7,
            requests: [request("music", true), request("music", false), request("longMusic", true), bangs],
        };
        const compared: Extract<SoundEvent, { type: "compared" }>[] = [];
        await runInBrowser<SoundEvent>({
            page: `<!doctype html><script>${outputFiles[0]!.text.replaceAll("</script", "<\\/script")}</script>`, job, paths,
            onEvent: (event) => { if (event.type === "compared") compared.push(event); },
        });
        assert.equal(compared.length, 4);
        for (const { worst, atBorders, loudest } of compared) {
            assert.ok(loudest > 0.05, `something is heard (${loudest})`);
            // One step of 16-bit sound.
            assert.ok(worst < 0.00003 && atBorders < 0.00003, `${worst} apart, ${atBorders} at the borders`);
        }
        assert.ok(compared[3]!.loudest > 0.7 && compared[3]!.loudest < 0.85, `the bang is as loud as a peak may be (${compared[3]!.loudest})`);
    } finally { await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
});
