import { browserRenderStartResponseSchema, renderRequestSchema, renderSize, type AspectRatio, type CaptionStyle, type RenderResolution } from "@fantasmai/contracts";
import { WHOLE_PICTURE, mediaInfo, type HookTitle } from "@fantasmai/story-render";
import { CLIP_CAPTION_BOTTOM, clipCaptions, clipName, framingCovers, keptParts, partsSeconds, shownParts, type ClipRange, type Framing, type TwoPeople } from "@fantasmai/transcribe";
import { t } from "@workbench/lib/i18n";
import { useSyncExternalStore } from "react";
import { cloudJson } from "../api";
import { payAlso, payingHeaders } from "../app-link/commands";
import { refreshCredits } from "../credits";
import { cancelBrowserHold, finishBrowserHold, isShortsOwnKey } from "../shorts/pipeline";
import { readFile, saveFile } from "../stories/files";
import { BrowserRenderUnsupportedError, acquireWakeLock, checkBrowserRenderSupport, renderInBrowser } from "../stories/render";
import { chosenFile, idle } from "../transcripts/run";
import { onDeleted, patchClips, readTranscript, type Clip, type Transcript } from "../transcripts/store";
import { sameVideo } from "./auto";
import { cutawayOverlays } from "./cutaways";
import { findSpeaker, hookTitlePlace, type FramingChoice, type HookTitleChoice } from "./framing";

export type ExportOptions = {
    aspectRatio: AspectRatio;
    framing: FramingChoice;
    twoPeople: TwoPeople;
    resolution: RenderResolution;
    /** Null: no captions. */
    captionStyle: CaptionStyle | null;
    /** Where each clip's title is shown on its first seconds. */
    hookTitle: HookTitleChoice;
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
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const exportNow = (): ExportRun | null => current;
export const useExportRun = (): ExportRun | null => useSyncExternalStore(subscribe, () => current);
/** Resolves when no clips are being made. */
export const exportIdle = (signal: AbortSignal) => idle(subscribe, () => !current, signal);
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

/**
 * Makes each clip into a video in this browser and saves it to the Library, each as it is when its turn comes: the user may go on
 * working on them. Answers how many were made; the rest were stopped, or removed meanwhile.
 */
export async function exportClips(transcript: Transcript, clips: readonly Clip[], options: ExportOptions, onMade: (clipId: string) => void, stop?: AbortSignal): Promise<number> {
    if (current) throw new Error("[clipping] an export is already running");
    const controller = new AbortController(), { signal } = controller;
    payAlso(stop, signal);
    let done = 0;
    set({ transcriptId: transcript.id, clipId: clips[0]!.id, done, total: clips.length, progress: 0, controller });
    const stopToo = () => controller.abort();
    stop?.addEventListener("abort", stopToo);
    if (stop?.aborted) stopToo();
    const leave = onDeleted(transcript.id, stopToo);
    window.addEventListener("beforeunload", warn);
    const releaseLock = await acquireWakeLock(signal);
    try {
        const file = await sourceFile(transcript, signal);
        const frame = renderSize(options.aspectRatio, options.resolution), picture = await mediaInfo(file, "video");
        if (!(await checkBrowserRenderSupport(frame))) throw new BrowserRenderUnsupportedError();
        const wide = (picture.width ?? 0) / (picture.height ?? 1) > frame.width / frame.height + 0.01;
        const fitted: ExportOptions = wide ? options : { ...options, framing: options.framing === "follow" ? "fill" : options.framing };
        for (const [index, { id }] of clips.entries()) {
            signal.throwIfAborted();
            const now = await readTranscript(transcript.id), clip = now?.clips?.find((item) => item.id === id);
            if (!now || !clip) continue;
            set({ ...current!, clipId: id, done: index, progress: 0 });
            const { assetId, speaker } = await exportClip(now, clip, file, fitted, signal), follows = fitted.framing === "follow";
            const after = await readTranscript(transcript.id), made = { clip, sentences: now.sentences, framing: speaker };
            // Changed meanwhile, the video shows it as it was: the clip still has to be made.
            const shown = (item: Clip) => sameVideo(made, { clip: item, sentences: after!.sentences, framing: follows ? item.framing : undefined }, { hookTitle: options.hookTitle !== "off", captions: options.captionStyle !== null });
            await patchClips(transcript.id, (all) => all.map((item) => (item.id === id && after && shown(item) ? { ...item, assetId, suggested: undefined } : item)));
            onMade(id);
            done++;
        }
        return done;
    } catch (error) {
        if (signal.aborted) return done;
        throw error;
    } finally {
        releaseLock();
        leave();
        stop?.removeEventListener("abort", stopToo);
        window.removeEventListener("beforeunload", warn);
        set(null);
    }
}

/** Where the speaker is, when the frame follows them. */
async function speakerIn(transcript: Transcript, clip: Clip, file: Blob, { framing, aspectRatio, resolution }: ExportOptions, signal: AbortSignal): Promise<Framing | undefined> {
    if (framing !== "follow") return undefined;
    if (framingCovers(clip.framing, clip)) return clip.framing;
    const { width, height } = renderSize(aspectRatio, resolution);
    try {
        return await findSpeaker(transcript.id, clip, file, { frameAspect: width / height, signal, forExport: true, onProgress: (progress) => { if (current) set({ ...current, progress: progress * SEARCH_SHARE }); } });
    } catch (error) {
        if (signal.aborted) throw error;
        console.warn("[clipping]", error);
        throw new FramingError();
    }
}

async function exportClip(transcript: Transcript, clip: Clip, file: Blob, options: ExportOptions, signal: AbortSignal): Promise<{ assetId: string; speaker: Framing | undefined }> {
    const title = (clipName(clip, transcript.sentences) || transcript.title).slice(0, 200), parts = clipParts(transcript, clip, options.removePauses), durationSec = partsSeconds(parts);
    const request = renderRequestSchema.parse({
        kind: "render", title, aspectRatio: options.aspectRatio, frameMode: options.framing === "fit" ? "fit" : "fill", resolution: options.resolution,
        clips: parts.map((part) => ({ assetId: "source", ...part })),
        ...(options.captionStyle ? { captions: clipCaptions(transcript.sentences, clip, parts), captionStyle: options.captionStyle } : {}),
    });
    // Before any credits are held.
    const speaker = await speakerIn(transcript, clip, file, options, signal), before = current?.progress ?? 0;
    const text = clip.title.trim(), hookTitle: HookTitle | undefined = text && options.hookTitle !== "off" ? { text, place: hookTitlePlace(options.hookTitle, speaker) } : undefined;
    const covers = await cutawayOverlays(clip, parts), hasAiMedia = options.hasAiMedia || covers.some(({ ai }) => ai);
    let holdId: string | undefined;
    if (!isShortsOwnKey()) {
        const { render } = await cloudJson("/v1/renders/browser", browserRenderStartResponseSchema, {
            method: "POST", signal, headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), ...payingHeaders(signal) },
            body: JSON.stringify({ durationSec, resolution: options.resolution, title, target: "render", client: "web" }),
        });
        holdId = render.id;
        void refreshCredits();
    }
    try {
        const result = await renderInBrowser(request, {
            signal, cropX: clip.cropX, framing: options.framing === "whole" ? WHOLE_PICTURE : speaker && shownParts(speaker, options.twoPeople), captionBottom: CLIP_CAPTION_BOTTOM, hookTitle, overlays: covers.map(({ overlay }) => overlay), ...(hasAiMedia ? {} : { comment: null }),
            files: { open: async (id, reading) => (id === "source" ? file : readFile(id, reading)), describe: (id) => ({ kind: covers.find(({ overlay }) => overlay.assetId === id)?.kind ?? "video" }) },
            onProgress: ({ progress }) => { if (current) set({ ...current, progress: before + progress * (1 - before) }); },
        });
        const assetId = await saveFile(result.blob, {
            kind: "video", title, source: t("workbench:cloud.clipping.title"), width: result.width, height: result.height, durationSec: result.durationSec,
            metadata: { transcriptId: transcript.id, clipId: clip.id, startSec: clip.startSec, endSec: clip.endSec, parts, hasAiMedia },
        }).finally(result.discard);
        if (holdId) await finishBrowserHold(holdId, result.durationSec);
        return { assetId, speaker };
    } catch (error) {
        if (holdId) await cancelBrowserHold(holdId);
        throw error;
    } finally {
        if (holdId) void refreshCredits();
    }
}
