import { localFiles } from "@fantasmai/transcribe/local-files";
import { mixSound } from "../../../../../packages/story-render/src/audio";
import type { SoundEvent, SoundJob } from "./sound-job";

/** The page of sound.test.ts: mixes the same sound in chapters and whole, and says how far apart the two are. */

const emit = (event: SoundEvent) => fetch("event", { method: "POST", body: JSON.stringify(event) });

async function main() {
    const { schedule, requests, chapterSec } = await (await fetch("job")).json() as SoundJob, open = localFiles();
    for (const request of requests) {
        const mix = async (length: number) => {
            const sound = await mixSound(schedule, open, request, new AbortController().signal, { chapterSec: length, keepSec: 0 });
            const whole = new Float32Array(sound.frameCount);
            for (let index = 0; index * sound.chapterFrames < sound.frameCount; index++) whole.set((await sound.chapter(index))[0], index * sound.chapterFrames);
            return { whole, chapterFrames: sound.chapterFrames };
        };
        const once = await mix(schedule.durationSec + 1), { whole: chapters, chapterFrames } = await mix(chapterSec);
        let worst = 0, loudest = 0, atBorders = 0;
        for (let i = 0; i < chapters.length; i++) {
            const apart = Math.abs(chapters[i]! - once.whole[i]!);
            worst = Math.max(worst, apart);
            loudest = Math.max(loudest, Math.abs(chapters[i]!));
            if (i % chapterFrames < 64 || i % chapterFrames > chapterFrames - 64) atBorders = Math.max(atBorders, apart);
        }
        await emit({ type: "compared", worst, loudest, atBorders });
    }
    await emit({ type: "done" });
}

main().catch((error: unknown) => emit({ type: "error", code: "failed", message: error instanceof Error ? error.stack ?? error.message : String(error) }));
