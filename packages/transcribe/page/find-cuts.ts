import { CutFinder, SMALL_FRAME } from "@fantasmai/contracts/cuts";
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from "mediabunny";
import type { CutsJob, CutsResult } from "../src/cuts";
import { SpeechError, type CutsEvent } from "../src/protocol";

/** More frames a second than this say nothing new about cuts. */
const MOST_FPS = 32;

/** Compares small copies of a video's frames, one after the other. Needs no model. */
export async function findCuts(file: Blob, { parts }: CutsJob, emit: (event: CutsEvent) => void): Promise<CutsResult> {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
        const track = await input.getPrimaryVideoTrack().catch((error: unknown) => { throw new SpeechError("unreadable", error instanceof Error ? error.message : String(error)); });
        if (!track) throw new SpeechError("unreadable", "The file has no picture");
        if (!await track.canDecode()) throw new SpeechError("unreadable", `This browser can't play the file's picture (${track.codec ?? "unknown format"})`);
        const durationSec = await track.getDurationFromMetadata().catch(() => null) || await track.computeDuration();
        const { width, height } = SMALL_FRAME, small = new OffscreenCanvas(width, height).getContext("2d", { alpha: false, willReadFrequently: true })!;
        // Otherwise only a few of the frame's points are looked at, and fine patterns flicker when the camera moves.
        small.imageSmoothingQuality = "high";
        const ranges = parts ?? [{ startSec: 0, endSec: durationSec }], total = ranges.reduce((sum, { startSec, endSec }) => sum + endSec - startSec, 0), cuts: number[] = [], marks = new Set<string>();
        let before = 0, told = 0;
        for (const { startSec, endSec } of ranges) {
            const finder = new CutFinder(4);
            let last = -Infinity;
            for await (const sample of new VideoSampleSink(track).samples(startSec, endSec)) {
                try {
                    const atSec = Math.max(startSec, sample.timestamp);
                    if (atSec - last < 1 / MOST_FPS) continue;
                    last = atSec;
                    sample.draw(small, 0, 0, width, height);
                    finder.add(atSec, small.getImageData(0, 0, width, height).data);
                    const progress = Math.min(1, (before + atSec - startSec) / total);
                    if (progress - told > 0.01) { told = progress; emit({ type: "progress", progress }); }
                } finally {
                    sample.close();
                }
            }
            before += endSec - startSec;
            cuts.push(...finder.cuts());
            for (const mark of finder.marks()) marks.add(mark);
        }
        return { durationSec, width: await track.getDisplayWidth(), height: await track.getDisplayHeight(), cuts, marks: [...marks] };
    } finally {
        input.dispose();
    }
}
