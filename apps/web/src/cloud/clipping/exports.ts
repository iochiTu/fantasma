import { browserRenderStartResponseSchema, renderRequestSchema, renderSize, type AspectRatio, type CaptionStyle, type RenderResolution } from "@fantasmai/contracts";
import { WHOLE_PICTURE, mediaInfo, type FramingPart } from "@fantasmai/story-render";
import { CLIP_CAPTION_BOTTOM, clipCaptions, framingCovers, keptParts, partsSeconds, type ClipRange } from "@fantasmai/transcribe";
import { t } from "@workbench/lib/i18n";
import { useSyncExternalStore } from "react";
import { cloudJson } from "../api";
import { refreshCredits } from "../credits";
import { cancelBrowserHold, finishBrowserHold, isShortsOwnKey } from "../shorts/pipeline";
import { readFile, saveFile } from "../stories/files";
import { BrowserRenderUnsupportedError, acquireWakeLock, checkBrowserRenderSupport, renderInBrowser } from "../stories/render";
import { chosenFile } from "../transcripts/run";
import { patchClips, type Clip, type Transcript } from "../transcripts/store";
import { findSpeaker, type FramingChoice } from "./framing";

export type ExportOptions = {
    aspectRatio: AspectRatio;
    framing: FramingChoice;
    resolution: RenderResolution;
    /** Null: no captions. */
    captionStyle: CaptionStyle | null;
    /** Take out the long pauses, where the transcript knows them. */
    removePauses: boolean;
    /** The video has AI-generated pictures or sound, so the file says so. */
    hasAiMedia: boolean;
};

export type ExportRun = { transcriptId: string; clipId: string; done: number; total: number; progress: number };
/** One batch at a time, apart from the page, so it goes on while the user is elsewhere in the app. */
let current: (ExportRun & { controller: AbortController }) | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof current) => { current = next; for (const listener of listeners) listener(); };
export const useExportRun = (): ExportRun | null => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => current);
export const stopExport = () => current?.controller.abort();

const warn = (event: BeforeUnloadEvent) => event.preventDefault();

export class MissingFileError extends Error {}
/** The speaker couldn't be looked for. */
export class FramingError extends Error {}
/** Of a clip's progress, when the speaker has to be looked for first. */
const SEARCH_SHARE = 0.25;

/** What a clip plays of its video, one part after another. */
export const clipParts = ({ pauses }: Pick<Transcript, "pauses">, { startSec, endSec }: ClipRange, removePauses: boolean): ClipRange[] =>
    (removePauses && pauses ? keptParts({ startSec, endSec }, pauses) : [{ startSec, endSec }]);

/** The video itself: chosen in this visit, or in the Library. */
export async function sourceFile({ id, assetId }: Transcript, signal: AbortSignal): Promise<Blob> {
    const chosen = chosenFile(id);
    if (chosen) return chosen;
    if (!assetId) throw new MissingFileError();
    return readFile(assetId, signal);
}

/** Makes each clip into a video in this browser and saves it to the Library. Answers how many were made; the rest were stopped. */
export async function exportClips(transcript: Transcript, clips: readonly Clip[], options: ExportOptions, onMade: (clipId: string) => void): Promise<number> {
    if (current) throw new Error("[clipping] an export is already running");
    const controller = new AbortController(), { signal } = controller;
    let done = 0;
    set({ transcriptId: transcript.id, clipId: clips[0]!.id, done, total: clips.length, progress: 0, controller });
    window.addEventListener("beforeunload", warn);
    const releaseLock = await acquireWakeLock(signal);
    try {
        const file = await sourceFile(transcript, signal);
        const frame = renderSize(options.aspectRatio, options.resolution), picture = await mediaInfo(file, "video");
        if (!(await checkBrowserRenderSupport(frame))) throw new BrowserRenderUnsupportedError();
        const wide = (picture.width ?? 0) / (picture.height ?? 1) > frame.width / frame.height + 0.01;
        for (const clip of clips) {
            set({ ...current!, clipId: clip.id, done, progress: 0 });
            const assetId = await exportClip(transcript, clip, file, wide ? options : { ...options, framing: options.framing === "follow" ? "fill" : options.framing }, signal);
            await patchClips(transcript.id, (all) => all.map((item) => (item.id === clip.id ? { ...item, assetId, suggested: undefined } : item)));
            onMade(clip.id);
            done++;
        }
        return done;
    } catch (error) {
        if (signal.aborted) return done;
        throw error;
    } finally {
        releaseLock();
        window.removeEventListener("beforeunload", warn);
        set(null);
    }
}

/** Where the frame is over time, for the framings that aren't one still crop. */
async function framingOf(transcript: Transcript, clip: Clip, file: Blob, { framing, aspectRatio, resolution }: ExportOptions, signal: AbortSignal): Promise<readonly FramingPart[] | undefined> {
    if (framing === "whole") return WHOLE_PICTURE;
    if (framing !== "follow") return undefined;
    if (framingCovers(clip.framing, clip)) return clip.framing.parts;
    const { width, height } = renderSize(aspectRatio, resolution);
    try {
        return (await findSpeaker(transcript.id, clip, file, { frameAspect: width / height, signal, forExport: true, onProgress: (progress) => { if (current) set({ ...current, progress: progress * SEARCH_SHARE }); } })).parts;
    } catch (error) {
        if (signal.aborted) throw error;
        console.warn("[clipping]", error);
        throw new FramingError();
    }
}

async function exportClip(transcript: Transcript, clip: Clip, file: Blob, options: ExportOptions, signal: AbortSignal): Promise<string> {
    const title = (clip.title.trim() || transcript.title).slice(0, 200), parts = clipParts(transcript, clip, options.removePauses), durationSec = partsSeconds(parts);
    const request = renderRequestSchema.parse({
        kind: "render", title, aspectRatio: options.aspectRatio, frameMode: options.framing === "fit" ? "fit" : "fill", resolution: options.resolution,
        clips: parts.map((part) => ({ assetId: "source", ...part })),
        ...(options.captionStyle ? { captions: clipCaptions(transcript.sentences, clip, parts), captionStyle: options.captionStyle } : {}),
    });
    // Before any credits are held.
    const framing = await framingOf(transcript, clip, file, options, signal), before = current?.progress ?? 0;
    let holdId: string | undefined;
    if (!isShortsOwnKey()) {
        const { render } = await cloudJson("/v1/renders/browser", browserRenderStartResponseSchema, {
            method: "POST", signal, headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
            body: JSON.stringify({ durationSec, resolution: options.resolution, title, target: "render", client: "web" }),
        });
        holdId = render.id;
        void refreshCredits();
    }
    try {
        const result = await renderInBrowser(request, {
            signal, cropX: clip.cropX, framing, captionBottom: CLIP_CAPTION_BOTTOM, ...(options.hasAiMedia ? {} : { comment: null }),
            files: { open: async () => file, describe: () => ({ kind: "video" }) },
            onProgress: ({ progress }) => { if (current) set({ ...current, progress: before + progress * (1 - before) }); },
        });
        const assetId = await saveFile(result.blob, {
            kind: "video", title, source: t("workbench:cloud.clipping.title"), width: result.width, height: result.height, durationSec: result.durationSec,
            metadata: { transcriptId: transcript.id, clipId: clip.id, startSec: clip.startSec, endSec: clip.endSec, hasAiMedia: options.hasAiMedia },
        });
        if (holdId) await finishBrowserHold(holdId, result.durationSec);
        return assetId;
    } catch (error) {
        if (holdId) await cancelBrowserHold(holdId);
        throw error;
    } finally {
        if (holdId) void refreshCredits();
    }
}
