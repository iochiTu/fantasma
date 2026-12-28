import { SMALL_FRAME } from "@fantasmai/contracts/cuts";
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

export type MediaProbe = {
    kind: "video" | "audio" | "image";
    durationSec?: number;
    width?: number;
    height?: number;
    /** A video's own sound track. */
    hasSound?: boolean;
    /** A video that may have see-through parts. */
    transparent?: boolean;
    /** Whether this browser can decode it, as a render does. */
    decodable: boolean;
};

/** What a file is, read from the file itself: a picture, a video or a sound. Null for a file nothing here can read. */
export async function probeMedia(blob: Blob): Promise<MediaProbe | null> {
    if (blob.type.startsWith("image/")) {
        const bitmap = await createImageBitmap(blob).catch(() => null);
        if (!bitmap) return null;
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        return { kind: "image", ...size, decodable: true };
    }
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const [video, audio] = [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()];
        const track = video ?? audio;
        if (!track) return null;
        const durationSec = await track.getDurationFromMetadata().catch(() => null) || await track.computeDuration();
        if (!(durationSec > 0)) return null;
        const decodable = await track.canDecode();
        if (!video) return { kind: "audio", durationSec, decodable };
        return { kind: "video", durationSec, width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), hasSound: Boolean(audio), ...(await video.canBeTransparent() ? { transparent: true } : {}), decodable };
    } catch {
        return null;
    } finally {
        input.dispose();
    }
}

/** Whether this browser can decode the video's picture, as an export does. False for a format it can't read at all. */
export async function canDecodeVideo(blob: Blob): Promise<boolean> {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        return await (await input.getPrimaryVideoTrack())?.canDecode() ?? false;
    } catch {
        return false;
    } finally {
        input.dispose();
    }
}

/**
 * A frame of a video as a WebP (or `type`), decoded with WebCodecs. A `<video>` element would do in a page the user is looking at, but
 * a hidden tab may never load one (Chrome waits until the tab is shown).
 */
export async function videoStill(blob: Blob, { atSec, width, height, type = "image/webp", quality = 0.86 }: { atSec: number; width: number; height: number; type?: string; quality?: number }): Promise<Blob> {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const track = await input.getPrimaryVideoTrack();
        const sample = track && await new VideoSampleSink(track).getSample(atSec);
        if (!sample) throw new Error("The video has no picture");
        try {
            const canvas = new OffscreenCanvas(width, height);
            sample.draw(canvas.getContext("2d")!, 0, 0, width, height);
            return await canvas.convertToBlob({ type, quality });
        } finally {
            sample.close();
        }
    } finally {
        input.dispose();
    }
}

/** Several moments of a video in one picture, two (or `columns`) beside each other, in the order they are read. `width`: of the whole picture. */
export async function videoSheet(blob: Blob, times: readonly number[], { width, columns = 2, type = "image/jpeg", quality = 0.8 }: { width: number; columns?: number; type?: string; quality?: number }): Promise<Blob> {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) throw new Error("The video has no picture");
        const across = Math.round(width / columns), down = Math.round(across * await track.getDisplayHeight() / await track.getDisplayWidth());
        const canvas = new OffscreenCanvas(across * columns, down * Math.ceil(times.length / columns)), context = canvas.getContext("2d", { alpha: false })!;
        let index = 0;
        for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(times)) {
            sample?.draw(context, (index % columns) * across, Math.floor(index / columns) * down, across, down);
            sample?.close();
            index++;
        }
        return await canvas.convertToBlob({ type, quality });
    } finally {
        input.dispose();
    }
}

/** A picture as small as frames are compared (SMALL_FRAME, RGBA), to know whether it was taken from a video (pictureMark). */
export async function smallPicture(blob: Blob): Promise<Uint8ClampedArray> {
    const { width, height } = SMALL_FRAME, bitmap = await createImageBitmap(blob), context = new OffscreenCanvas(width, height).getContext("2d", { alpha: false, willReadFrequently: true })!;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return context.getImageData(0, 0, width, height).data;
}
