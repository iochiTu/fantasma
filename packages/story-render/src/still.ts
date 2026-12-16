import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from "mediabunny";

/**
 * A video's size and length, or an audio file's length, read from the file itself. Like videoStill, this works where a
 * `<video>` or `<audio>` element may never load. Throws for a file it can't read.
 */
export async function mediaInfo(blob: Blob, kind: "video" | "audio"): Promise<{ width?: number; height?: number; durationSec: number }> {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const track = kind === "video" ? await input.getPrimaryVideoTrack() : await input.getPrimaryAudioTrack();
        if (!track) throw new Error(`The file has no ${kind}`);
        const durationSec = await track.getDurationFromMetadata().catch(() => null) || await track.computeDuration();
        if (!(durationSec > 0)) throw new Error("The file has no length");
        if (!track.isVideoTrack()) return { durationSec };
        return { durationSec, width: await track.getDisplayWidth(), height: await track.getDisplayHeight() };
    } finally {
        input.dispose();
    }
}

/**
 * A frame of a video as a WebP, decoded with WebCodecs. A `<video>` element would do in a page the user is looking at, but
 * a hidden tab may never load one (Chrome waits until the tab is shown).
 */
export async function videoStill(blob: Blob, { atSec, width, height }: { atSec: number; width: number; height: number }): Promise<Blob> {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const track = await input.getPrimaryVideoTrack();
        const sample = track && await new VideoSampleSink(track).getSample(atSec);
        if (!sample) throw new Error("The video has no picture");
        try {
            const canvas = new OffscreenCanvas(width, height);
            sample.draw(canvas.getContext("2d")!, 0, 0, width, height);
            return await canvas.convertToBlob({ type: "image/webp", quality: 0.86 });
        } finally {
            sample.close();
        }
    } finally {
        input.dispose();
    }
}
