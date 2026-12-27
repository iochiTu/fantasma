import type { HookTitlePlace } from "@fantasmai/story-render/title";
import { faceModelUrl, findPairs, followSpeaker, framingCovers, keepChanges, titlePlace, type Framing } from "@fantasmai/transcribe";
import { findFaces } from "@fantasmai/transcribe/frame";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { patchClips, type Clip } from "../transcripts/store";

/**
 * How a wide video fits a narrower clip. `follow`: a crop that stays with whoever speaks. `fill`: one crop that the user
 * moves. `whole`: all of it on a blurred copy of itself. `fit`: all of it between black bars.
 */
export const FRAMINGS = ["follow", "fill", "whole", "fit"] as const;
export type FramingChoice = (typeof FRAMINGS)[number];

/** Where a clip's title is on its first seconds. `auto`: where it covers less of the faces, once they have been looked for. */
export const HOOK_TITLES = ["auto", "top", "low", "off"] as const;
export type HookTitleChoice = (typeof HOOK_TITLES)[number];
export const hookTitlePlace = (choice: Exclude<HookTitleChoice, "off">, framing: Framing | undefined): HookTitlePlace => (choice === "auto" ? framing?.titlePlace ?? "top" : choice);

type Search = { key: string; progress: number; forExport: boolean; controller: AbortController; result: Promise<Framing> };
/** One at a time: it keeps the computer busy. */
let current: Search | null = null;
const listeners = new Set<() => void>();
const set = (next: Search | null) => { current = next; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const keyOf = ({ id, startSec, endSec }: Clip) => `${id} ${startSec} ${endSec}`;

type Options = { frameAspect: number; signal?: AbortSignal; forExport?: boolean; onProgress?(progress: number): void };

/** Looks for the speaker in a clip, in this browser, and notes the framing with the clip. A search for another clip ends. */
export async function findSpeaker(transcriptId: string, clip: Clip, file: Blob, { frameAspect, signal, forExport = false, onProgress }: Options): Promise<Framing> {
    const key = keyOf(clip);
    if (current?.key === key) {
        const { controller } = current;
        signal?.addEventListener("abort", () => controller.abort(), { once: true });
        if (forExport) set({ ...current, forExport });
        return current.result;
    }
    current?.controller.abort();
    signal?.throwIfAborted();
    const controller = new AbortController(), stop = () => controller.abort(), { startSec, endSec } = clip;
    signal?.addEventListener("abort", stop, { once: true });
    const search = async (): Promise<Framing> => {
        try {
            const found = await findFaces(file, { find: "faces", startSec, endSec, modelUrl: faceModelUrl(import.meta.env.VITE_SPEECH_MODELS_URL) }, {
                pageUrl: `${import.meta.env.BASE_URL}speech/index.html`,
                signal: controller.signal,
                onEvent: (event) => {
                    if (event.type !== "progress" || current?.controller !== controller) return;
                    set({ ...current, progress: event.progress });
                    onProgress?.(event.progress);
                },
            });
            const range = { startSec, endSec }, kept = keepChanges({ ...range, parts: followSpeaker(found, range, frameAspect), pairs: findPairs(found, range) }, clip.framing);
            const framing: Framing = { ...kept, titlePlace: titlePlace(found, startSec, frameAspect, kept.parts) };
            await patchClips(transcriptId, (all) => all.map((item) => (item.id === clip.id ? { ...item, framing } : item)));
            return framing;
        } finally {
            signal?.removeEventListener("abort", stop);
            if (current?.controller === controller) set(null);
        }
    };
    const result = search();
    set({ key, progress: 0, forExport, controller, result });
    return result;
}

/** Looks for the speaker in the clip on screen when that is `wanted` and not known yet. */
export function useSpeakerSearch(transcriptId: string, clip: Clip | undefined, { wanted, frameAspect, open }: { wanted: boolean; frameAspect: number; open(signal: AbortSignal): Promise<Blob> }) {
    const search = useSyncExternalStore(subscribe, () => current);
    const [failedKey, setFailedKey] = useState<string>();
    const key = clip ? keyOf(clip) : "", failed = failedKey === key;
    const due = wanted && !failed && clip !== undefined && !framingCovers(clip.framing, clip) && search?.key !== key && !search?.forExport;
    const latest = useRef({ clip, frameAspect, open });
    latest.current = { clip, frameAspect, open };
    useEffect(() => {
        if (!due) return;
        const controller = new AbortController();
        const look = async ({ clip: chosen, frameAspect: aspect, open: openFile }: typeof latest.current) => {
            try {
                const file = await openFile(controller.signal);
                // From here on it isn't stopped by this effect, which ends as soon as the search is known.
                if (chosen && !controller.signal.aborted) await findSpeaker(transcriptId, chosen, file, { frameAspect: aspect });
            } catch (error) {
                if (error instanceof DOMException && error.name === "AbortError") return;
                console.warn("[clipping]", error);
                setFailedKey(key);
            }
        };
        // The user may still be choosing the clip or its sentences.
        const timer = setTimeout(() => void look(latest.current), 500);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [due, key, transcriptId]);
    // Leaving the page: an export goes on without it, a preview needs nothing more.
    useEffect(() => () => { if (current && !current.forExport) current.controller.abort(); }, []);
    return { progress: search?.key === key ? search.progress : null, failed, retry: () => setFailedKey(undefined) };
}
