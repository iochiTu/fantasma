import { renderCredits, renderSize } from "@fantasmai/contracts";
import { SpeechError, partsSeconds } from "@fantasmai/transcribe";
import { t } from "@workbench/lib/i18n";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { CloudApiError } from "../api";
import { buyCreditsAction } from "../billing";
import { refreshCredits } from "../credits";
import { isShortsOwnKey, problemMessage } from "../shorts/pipeline";
import { BrowserRenderUnsupportedError, checkBrowserRenderSupport } from "../stories/render";
import type { Speech } from "../transcripts/page";
import { recheckClips, runIdle, startRun, type Source } from "../transcripts/run";
import { onDeleted, readTranscript, type Transcript } from "../transcripts/store";
import { autoClips, type AutoHost, type AutoResult, type AutoStep } from "./auto";
import { FramingError, MissingFileError, clipParts, exportClips, exportIdle, sourceFile, type ExportOptions } from "./exports";
import { NoAnswerError, suggestClips, type FindRequest } from "./find";

/** "Make my clips": every step from a long video to finished clips, one after another. */

export type AutoRun = { /** Once its words are written down. */ id?: string; title: string; steps: AutoStep[]; step: AutoStep; /** How far finding is. */ share?: number };
/** One at a time, apart from the page, so it goes on while the user is elsewhere in the app. */
let current: (AutoRun & { controller: AbortController }) | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof current) => { current = next; for (const listener of listeners) listener(); };
export const useAutoRun = (): AutoRun | null => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => current);
export const stopAuto = () => current?.controller.abort();
const running = (): AutoRun | null => current;

const warn = (event: BeforeUnloadEvent) => event.preventDefault();

/** Tells the user what went wrong while finding or making clips. */
export function tellProblem(error: unknown, fallback: "findFailed" | "exportFailed") {
    console.warn("[clipping]", error);
    const answer = error instanceof Error && error.cause instanceof CloudApiError ? error.cause : error, poor = answer instanceof CloudApiError && answer.code === "INSUFFICIENT_CREDITS";
    // The text models say so themselves.
    if (poor && fallback === "findFailed") return;
    const message = error instanceof MissingFileError ? t("workbench:cloud.clipping.noFile")
        : error instanceof FramingError ? t("workbench:cloud.clipping.followFailed")
            : error instanceof SpeechError ? t("workbench:cloud.clipping.listenFailed")
            : error instanceof NoAnswerError ? t("workbench:cloud.clipping.findFailed")
                : problemMessage(error, t(`workbench:cloud.clipping.${fallback}`));
    toast.error(message, { ...workbenchMessageOptions.error, ...(poor ? buyCreditsAction() : {}) });
}

export type AutoOrder = { request: FindRequest; /** The text model that picks. Not needed when the sound alone decides. */ model?: string; options: ExportOptions; improve: boolean };

/** Starts from a file, or from a video whose words are already written down. `onHeard`: its page can be opened. Tells the user how it ended. */
export async function makeMyClips(from: { source: Source; speech: Speech } | { transcript: Transcript }, order: AutoOrder, onHeard?: (id: string) => void): Promise<void> {
    if (current) throw new Error("[clipping] clips are already being made");
    const controller = new AbortController(), { signal } = controller, title = "source" in from ? from.source.title : from.transcript.title;
    const steps: AutoStep[] = [...("source" in from ? ["listen" as const] : []), "find", ...(order.improve ? ["improve" as const] : []), "make"];
    set({ title, steps, step: steps[0]!, controller, ...("transcript" in from ? { id: from.transcript.id } : {}) });
    window.addEventListener("beforeunload", warn);
    let leave = () => {};
    const heard = (id: string) => { leave = onDeleted(id, () => controller.abort()); };
    if ("transcript" in from) heard(from.transcript.id);
    try {
        const { aspectRatio, resolution } = order.options;
        // Better known now than after an hour of listening.
        if (!(await checkBrowserRenderSupport(renderSize(aspectRatio, resolution)))) throw new BrowserRenderUnsupportedError();
        const result = await autoClips(hostFor(from, order, signal, (id) => { heard(id); onHeard?.(id); }), order, signal), id = running()?.id;
        report(result, id && (await readTranscript(id)) ? id : undefined);
    } catch (error) {
        if (signal.aborted) return;
        tellProblem(error, running()?.step === "make" ? "exportFailed" : "findFailed");
    } finally {
        leave();
        window.removeEventListener("beforeunload", warn);
        set(null);
    }
}

function report(result: AutoResult, id: string | undefined) {
    if (result.end === "none") toast.warning(t("workbench:cloud.clipping.noneFound"), workbenchMessageOptions.warning);
    if (result.end !== "done") return;
    const away = id !== undefined && !location.pathname.endsWith(`/clipping/${id}`);
    if (result.made) toast.success(t("workbench:cloud.clipping.exported", { count: result.made }), {
        ...workbenchMessageOptions.success,
        ...(away ? { duration: 20_000, action: { label: t("workbench:cloud.clipping.show"), onClick: () => void import("../../router").then(({ router }) => router.navigate(`/clipping/${encodeURIComponent(id)}`)) } } : {}),
    });
    if (result.unpaid) toast.warning(t("workbench:cloud.clipping.unpaid", { count: result.unpaid }), {
        ...workbenchMessageOptions.warning, ...buyCreditsAction(),
    });
}

function hostFor(from: Parameters<typeof makeMyClips>[0], { request, model, options }: AutoOrder, signal: AbortSignal, onHeard: (id: string) => void): AutoHost {
    /** The video and some of its clips as they are now. */
    const now = async (id: string, clipIds: readonly string[] = []) => {
        const transcript = await readTranscript(id);
        signal.throwIfAborted();
        if (!transcript) throw new Error("[clipping] the video is gone");
        return { transcript, clips: clipIds.flatMap((clipId) => transcript.clips?.find((clip) => clip.id === clipId) ?? []) };
    };
    return {
        listen: async () => {
            if ("transcript" in from) return from.transcript.id;
            const { source, speech } = from, outcome = await startRun(source, speech, signal, true);
            if (!outcome) return null;
            if ("error" in outcome) { toast.error(t(`workbench:cloud.transcripts.errors.${outcome.error}`, { name: source.title }), workbenchMessageOptions.error); return null; }
            if (outcome.empty) { toast.warning(t("workbench:cloud.transcripts.errors.empty", { name: source.title }), workbenchMessageOptions.warning); return null; }
            set({ ...current!, id: outcome.id });
            onHeard(outcome.id);
            return outcome.stopped ? null : outcome.id;
        },
        find: async (id) => suggestClips((await now(id)).transcript, request, model, { signal, open: (transcript) => sourceFile(transcript, signal), onProgress: (share) => set({ ...current!, share }) }),
        improve: async (id, clipIds) => {
            await runIdle(signal);
            const { transcript, clips } = await now(id, clipIds);
            if (!clips.length) return true;
            const outcome = await recheckClips(transcript, clips, await sourceFile(transcript, signal), signal);
            // The clips are there, only with the words of the fast model: worth making all the same.
            if (typeof outcome === "object") toast.warning(t(`workbench:cloud.transcripts.errors.${outcome.error}`, { name: transcript.title }), workbenchMessageOptions.warning);
            return typeof outcome === "object" || outcome === clips.length;
        },
        prices: async (id, clipIds) => {
            const { transcript, clips } = await now(id, clipIds);
            return clips.map((clip) => ({ id: clip.id, credits: renderCredits(partsSeconds(clipParts(transcript, clip, options.removePauses))) }));
        },
        balance: async () => (isShortsOwnKey() ? undefined : (await refreshCredits())?.available),
        make: async (id, clipIds) => {
            await exportIdle(signal);
            const { transcript, clips } = await now(id, clipIds);
            return clips.length ? exportClips(transcript, clips, options, () => undefined, signal) : 0;
        },
        onStep: (step) => set({ ...current!, step, share: undefined }),
    };
}
