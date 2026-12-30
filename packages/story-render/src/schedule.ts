import {
    RENDER_FPS, STILL_ZOOM, nearestAspectRatio, renderClipSeconds, renderSize, renderTimeline,
    type FrameMode, type RenderRequest, type StillMotion,
} from "@fantasmai/contracts";

/** Metadata resolved from a local Library asset before scheduling a browser render. */
export type ResolvedClipAsset = {
    kind: "image" | "video";
    durationSec?: number;
    width?: number;
    height?: number;
};

export type ScheduledSegment = {
    index: number;
    assetId: string;
    kind: "image" | "video";
    startSec: number;
    durationSec: number;
    trimStartSec: number;
    motion?: StillMotion;
    voiceAssetId?: string;
    overlapInSec: number;
    overlapOutSec: number;
    width: number;
    height: number;
};

export type RenderSchedule = {
    width: number;
    height: number;
    fps: number;
    durationSec: number;
    totalFrames: number;
    segments: ScheduledSegment[];
};

export type FrameLayer = {
    segment: ScheduledSegment;
    /** Opacity when composited onto the frame canvas in layer order (outgoing at 1, incoming at 0..1). */
    alpha: number;
    localTimeSec: number;
    zoomScale: number;
};

export type DrawRect = { x: number; y: number; width: number; height: number };

const EPSILON = 1e-6;

/**
 * How much later than its exact time a frame is asked for; much less than any frame lasts. A file answers with the last frame that
 * starts by the time asked for, and WebM keeps times in whole milliseconds: frame 2 of 30 a second is at 0.067, so asking for 0.066667
 * gives frame 1. A trim may be rounded to milliseconds as well, which adds up to one.
 */
const READ_LATER_SEC = 0.001;

/** When to read a file for its picture at `atSec`. Reading later never brings in the frame at `endSec`, where the part that plays ends. */
export const readTime = (atSec: number, endSec: number): number => Math.max(atSec, Math.min(atSec + READ_LATER_SEC, endSec - EPSILON));

/** When to read a segment's file for its picture `localTimeSec` after it starts. */
export const segmentReadTime = ({ trimStartSec, durationSec }: Pick<ScheduledSegment, "trimStartSec" | "durationSec">, localTimeSec: number): number =>
    readTime(trimStartSec + localTimeSec, trimStartSec + durationSec);

/**
 * Resolves clip lengths, crossfade overlaps, aspect ratio, and output frame dimensions from a RenderRequest
 * and the local assets it references.
 */
export function buildRenderSchedule(request: RenderRequest, assets: ReadonlyMap<string, ResolvedClipAsset>): RenderSchedule {
    if (!request.clips.length) throw new Error("Render request has no clips");
    const resolved = request.clips.map((clip, index) => {
        const asset = assets.get(clip.assetId);
        if (!asset) throw new Error(`Clip ${index} asset ${clip.assetId} is missing`);
        const isStill = asset.kind === "image";
        const durationSec = renderClipSeconds(clip, isStill ? undefined : asset.durationSec);
        if (durationSec === null) throw new Error(`Clip ${index} has unknown duration`);
        if (durationSec < 0.1) throw new Error(`Clip ${index} is empty after trimming`);
        return {
            assetId: clip.assetId,
            kind: asset.kind,
            durationSec,
            trimStartSec: isStill ? 0 : clip.startSec ?? 0,
            motion: isStill ? clip.motion ?? "zoom_in" : undefined,
            voiceAssetId: clip.voiceAssetId,
            width: asset.width ?? 0,
            height: asset.height ?? 0,
        };
    });

    const timeline = renderTimeline(request.clips, resolved.map((clip) => clip.durationSec));
    const first = resolved[0]!;
    const aspect = request.aspectRatio ?? nearestAspectRatio(first.width || 16, first.height || 9);
    const { width, height } = renderSize(aspect, request.resolution);

    const segments: ScheduledSegment[] = [];
    let at = 0;
    for (let index = 0; index < resolved.length; index++) {
        const clip = resolved[index]!;
        const overlapInSec = timeline.overlaps[index] ?? 0;
        const overlapOutSec = index + 1 < resolved.length ? (timeline.overlaps[index + 1] ?? 0) : 0;
        const startSec = Math.max(0, at - overlapInSec);
        segments.push({
            index,
            ...clip,
            startSec,
            overlapInSec,
            overlapOutSec,
        });
        at = startSec + clip.durationSec;
    }

    const durationSec = timeline.durationSec;
    return {
        width,
        height,
        fps: RENDER_FPS,
        durationSec,
        totalFrames: Math.max(1, Math.round(durationSec * RENDER_FPS)),
        segments,
    };
}

/**
 * Which segments are visible at `timeSec`, in draw order: normally 1 layer, or 2 layers during a crossfade
 * (`[outgoing (alpha 1), incoming (alpha 0..1)]` so compositing over black yields `(1 - p) * A + p * B`).
 */
export function layersAt(segments: readonly ScheduledSegment[], timeSec: number): FrameLayer[] {
    if (!segments.length) return [];
    const active: ScheduledSegment[] = [];
    for (const seg of segments) {
        if (timeSec + EPSILON >= seg.startSec && timeSec < seg.startSec + seg.durationSec - EPSILON) {
            active.push(seg);
        }
    }
    if (!active.length) {
        const fallback = timeSec <= segments[0]!.startSec ? segments[0]! : segments[segments.length - 1]!;
        active.push(fallback);
    }

    // At most two segments overlap; if numeric epsilon ever captures a boundary cut, prefer the later pair.
    const visible = active.length > 2 ? active.slice(-2) : active;
    if (visible.length === 1) {
        const seg = visible[0]!;
        return [toLayer(seg, 1, timeSec)];
    }

    const [outgoing, incoming] = visible as [ScheduledSegment, ScheduledSegment];
    if (incoming.overlapInSec <= EPSILON || timeSec <= incoming.startSec + EPSILON) {
        return timeSec >= outgoing.startSec + outgoing.durationSec - EPSILON
            ? [toLayer(incoming, 1, timeSec)]
            : [toLayer(outgoing, 1, timeSec)];
    }
    const progress = Math.max(0, Math.min(1, (timeSec - incoming.startSec) / incoming.overlapInSec));
    if (progress <= 0) return [toLayer(outgoing, 1, timeSec)];
    if (progress >= 1) return [toLayer(incoming, 1, timeSec)];
    return [toLayer(outgoing, 1, timeSec), toLayer(incoming, progress, timeSec)];
}

function toLayer(segment: ScheduledSegment, alpha: number, timeSec: number): FrameLayer {
    const localTimeSec = Math.max(0, Math.min(segment.durationSec, timeSec - segment.startSec));
    const zoomScale = segment.kind === "image" && segment.motion === "zoom_in"
        ? 1 + STILL_ZOOM * Math.min(1, localTimeSec / segment.durationSec)
        : 1;
    return { segment, alpha, localTimeSec, zoomScale };
}

/**
 * Fits a source frame inside `dstWidth × dstHeight`, scaled by `zoom` centered in the output frame.
 * `"fit"` preserves the whole picture with black bars; `"fill"` covers the frame by center-cropping.
 */
export function fitRect(srcWidth: number, srcHeight: number, dstWidth: number, dstHeight: number, zoom = 1, mode: FrameMode = "fit", cropX = 0.5): DrawRect {
    if (srcWidth <= 0 || srcHeight <= 0) return { x: 0, y: 0, width: dstWidth, height: dstHeight };
    const scale = (mode === "fill" ? Math.max(dstWidth / srcWidth, dstHeight / srcHeight) : Math.min(dstWidth / srcWidth, dstHeight / srcHeight)) * zoom;
    const width = srcWidth * scale;
    const height = srcHeight * scale;
    return {
        // Like CSS object-position, so a page can show the same crop.
        x: (dstWidth - width) * (width > dstWidth ? cropX : 0.5),
        y: (dstHeight - height) / 2,
        width,
        height,
    };
}

/**
 * When to read the source video (`segmentReadTime`, in seconds of the input file) for every output frame where `segment` is visible,
 * computed with the exact same `layersAt` schedule used by the worker loop so decoding stays monotonically synced.
 */
export function segmentSampleTimestamps(schedule: Pick<RenderSchedule, "segments" | "totalFrames" | "fps">, segmentIndex: number): number[] {
    const timestamps: number[] = [], segment = schedule.segments[segmentIndex];
    if (!segment) return timestamps;
    // Only the frames around it: looking at all of them for each clip takes minutes in a long video. The last one also fills what rounding leaves at the end.
    const first = Math.max(0, Math.floor(segment.startSec * schedule.fps) - 1);
    const end = segmentIndex === schedule.segments.length - 1 ? schedule.totalFrames : Math.min(schedule.totalFrames, Math.ceil((segment.startSec + segment.durationSec) * schedule.fps) + 1);
    for (let frame = first; frame < end; frame++) {
        const layer = layersAt(schedule.segments, frame / schedule.fps).find((entry) => entry.segment.index === segmentIndex);
        if (layer) timestamps.push(segmentReadTime(layer.segment, layer.localTimeSec));
    }
    return timestamps;
}
