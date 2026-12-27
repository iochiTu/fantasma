import type { AspectRatio } from "@fantasmai/contracts";
import { drawOverlay, type RenderOverlay } from "@fantasmai/story-render/overlays";
import { MAX_CUTAWAY_SEC, cutawayPrompt, cutawayTime, sentenceInClip, type ClipRange, type TranscriptSentence } from "@fantasmai/transcribe";
import { t } from "@workbench/lib/i18n";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { models } from "@workbench/services/api/models/runtime";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { channelWrites, resolveModelRequestConfig, useConfigStore } from "@workbench/stores/use-config-store";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { CloudApiError } from "../api";
import { buyCreditsAction } from "../billing";
import { makePicture, pictureCredits, problemMessage, type PictureOrder } from "../shorts/pipeline";
import { loadFile, saveFile } from "../stories/files";
import { fileDurationSec, libraryAsset, whenFilesLoaded } from "../stories/local-store";
import { patchClips, type Clip, type Cutaway, type Transcript } from "../transcripts/store";

/** Cutaways: a picture or video over a spoken line of a clip. The speaker is still heard. */

export type Cover = { overlay: RenderOverlay; kind: Cutaway["kind"]; ai: boolean };

/** How a clip's cutaways lie over its video. One whose file was deleted, or whose line left the clip, isn't shown. */
export function coversOf({ cutaways = [] }: Pick<Clip, "cutaways">, parts: readonly ClipRange[], exists: (assetId: string) => boolean): Cover[] {
    return cutaways.flatMap(({ assetId, kind, ai, ...range }) => {
        const time = exists(assetId) ? cutawayTime(parts, range) : null;
        return time ? [{ overlay: { assetId, ...time, cover: true, zoom: kind === "image" }, kind, ai }] : [];
    });
}
export async function cutawayOverlays(clip: Clip, parts: readonly ClipRange[]): Promise<Cover[]> {
    if (!clip.cutaways?.length) return [];
    await whenFilesLoaded();
    return coversOf(clip, parts, (id) => Boolean(libraryAsset(id)));
}

const overlaps = (a: ClipRange, b: ClipRange) => Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec) > 0.05;
/** The cutaway that covers a sentence. */
export const cutawayOver = (clip: Clip, sentence: ClipRange) => clip.cutaways?.find((cutaway) => overlaps(cutaway, sentenceInClip(sentence, clip)));

/** Puts a Library file over a line, in the place of what covered it. */
export function coverLine(videoId: string, clipId: string, line: ClipRange, file: { assetId: string; kind: Cutaway["kind"]; ai: boolean; durationSec?: number }): Promise<void> {
    const cutaway: Cutaway = { id: crypto.randomUUID(), assetId: file.assetId, kind: file.kind, ai: file.ai, ...line, ...(file.kind === "video" && file.durationSec ? { fileSec: file.durationSec } : {}) };
    return patchClips(videoId, (all) => all.map((clip) => (clip.id === clipId ? { ...clip, suggested: undefined, assetId: undefined, cutaways: [...(clip.cutaways ?? []).filter((other) => !overlaps(other, line)), cutaway] } : clip)));
}

export const cutawayOrder = (kind: Cutaway["kind"], prompt: string, line: ClipRange, aspectRatio: AspectRatio): PictureOrder =>
    // On screen for a few seconds: the smaller size is enough, and costs less.
    ({ kind, prompt, aspectRatio, resolution: "720p", durationSec: Math.min(MAX_CUTAWAY_SEC, line.endSec - line.startSec) });
export const cutawayCredits = pictureCredits;

/** Has a text model think of what to show over a sentence. */
export async function suggestShot(sentences: readonly TranscriptSentence[], index: number, kind: Cutaway["kind"], model: string, signal: AbortSignal): Promise<string> {
    await Promise.all([callScriptsReady, channelWrites.flush()]);
    const call = resolveModelRequestConfig(useConfigStore.getState().config, model);
    const reply = await models.generateText({ call, messages: [{ role: "user", content: cutawayPrompt(sentences, index, kind) }] }, { signal, onEvent: () => {} });
    return reply.replace(/\s+/g, " ").trim().replace(/^"(.*)"$/, "$1").slice(0, 1000);
}

/** What is being made, by line. Apart from the page, so it goes on while the user is elsewhere in the app. */
const making = new Map<string, AbortController>();
let shown: readonly string[] = [];
const listeners = new Set<() => void>();
const notify = () => { shown = [...making.keys()]; for (const listener of listeners) listener(); };
export const lineKey = (clipId: string, line: ClipRange) => `${clipId} ${line.startSec}`;
export const useMaking = (): readonly string[] => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => shown);
export const stopMaking = (key: string) => making.get(key)?.abort();

/** Makes a picture or video for a line, saves it to the Library and shows it over the line. Tells the user when that fails. */
export async function makeCutaway(video: Pick<Transcript, "id" | "title">, clipId: string, line: ClipRange, order: PictureOrder): Promise<void> {
    const key = lineKey(clipId, line);
    if (making.has(key)) return;
    const controller = new AbortController(), { signal } = controller;
    making.set(key, controller);
    notify();
    try {
        const { blob, width, height, durationSec, saved } = await makePicture(`clipping:${video.id}`, key, order, signal);
        const assetId = await saveFile(blob, { kind: order.kind, title: order.prompt.slice(0, 80), source: t("workbench:cloud.clipping.title"), width, height, durationSec, metadata: { transcriptId: video.id, clipId, prompt: order.prompt, hasAiMedia: true } });
        const asset = libraryAsset(assetId);
        await coverLine(video.id, clipId, line, { assetId, kind: order.kind, ai: true, durationSec: fileDurationSec(asset) ?? durationSec });
        saved();
    } catch (error) {
        if (signal.aborted) return;
        console.warn("[clipping]", error);
        const poor = error instanceof CloudApiError && error.code === "INSUFFICIENT_CREDITS";
        toast.error(problemMessage(error, t("workbench:cloud.clipping.cutaway.failed")), { ...workbenchMessageOptions.error, ...(poor ? buyCreditsAction() : {}) });
    } finally {
        making.delete(key);
        notify();
    }
}

type Drawn = { element: HTMLVideoElement | HTMLImageElement; kind: Cutaway["kind"] };
/** Off by more than this, a playing cutaway is moved to where it should be. */
const DRIFT_SEC = 0.25;

/** The cutaways of the clip on screen, for the preview: `draw` puts the one of this moment over the picture and says whether it did. */
export function useCutawayDrawing(covers: readonly Cover[], onReady: () => void) {
    const drawn = useRef(new Map<string, Drawn>()), ready = useRef(onReady);
    useEffect(() => { ready.current = onReady; }, [onReady]);
    const ids = covers.map(({ overlay, kind }) => `${kind} ${overlay.assetId}`).join(",");
    useEffect(() => {
        let live = true;
        const elements = drawn.current, changed = () => ready.current();
        for (const entry of ids ? ids.split(",") : []) {
            const [kind, assetId] = entry.split(" ") as [Cutaway["kind"], string];
            void loadFile(assetId).then(({ url }) => {
                if (!live) return;
                const element = kind === "video" ? Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "auto" }) : new Image();
                for (const event of ["load", "loadeddata", "seeked"]) element.addEventListener(event, changed);
                element.src = url;
                elements.set(assetId, { element, kind });
            }).catch((error: unknown) => console.warn("[clipping] a cutaway couldn't be read", error));
        }
        return () => {
            live = false;
            for (const { element } of elements.values()) { if (element instanceof HTMLVideoElement) element.pause(); element.removeAttribute("src"); }
            elements.clear();
        };
    }, [ids]);
    return useCallback((context: CanvasRenderingContext2D, timeSec: number, playing: boolean, frame: { width: number; height: number }): boolean => {
        let covered = false;
        for (const { overlay } of covers) {
            const element = drawn.current.get(overlay.assetId)?.element, now = timeSec >= overlay.startSec && timeSec < overlay.endSec;
            if (!element) continue;
            if (element instanceof HTMLImageElement) {
                if (now && element.complete && element.naturalWidth) { covered = true; drawOverlay(context, overlay, { width: element.naturalWidth, height: element.naturalHeight }, frame, timeSec, (x, y, w, h) => context.drawImage(element, x, y, w, h)); }
                continue;
            }
            const at = timeSec - overlay.startSec;
            if (!now || !playing) element.pause();
            // Before its turn it waits on its first picture.
            const wanted = now ? at : 0, off = Math.abs(element.currentTime - wanted);
            if (!element.seeking && off > (now && playing ? DRIFT_SEC : 0.02)) element.currentTime = wanted;
            if (now && playing && element.paused) void element.play().catch(() => undefined);
            if (now && element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) { covered = true; drawOverlay(context, overlay, { width: element.videoWidth, height: element.videoHeight }, frame, timeSec, (x, y, w, h) => context.drawImage(element, x, y, w, h)); }
        }
        return covered;
    }, [covers]);
}
