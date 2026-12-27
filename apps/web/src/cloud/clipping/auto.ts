import { renderCredits } from "@fantasmai/contracts";
import { CLIP_LENGTHS, clipCaptions, type ClipLength, type ClipRange, type Framing, type TranscriptSentence } from "@fantasmai/transcribe";
import type { Clip } from "../transcripts/store";

/** From a long video to finished clips in one go. What each step does is the host's: this only decides what comes next. */

/** `improve`: hear the clips again with the accurate model. */
export type AutoStep = "listen" | "find" | "improve" | "make";
export type AutoHost = {
    /** Writes down what is said. Null when that ended early: stopped, or the user has been told why. */
    listen(): Promise<string | null>;
    /** Suggests clips and notes them with the video. Their ids, strongest first. */
    find(id: string): Promise<string[]>;
    /** False when it was stopped. */
    improve(id: string, clipIds: string[]): Promise<boolean>;
    /** What each clip costs to make, as it is now. One the user removed meanwhile is left out. */
    prices(id: string, clipIds: string[]): Promise<{ id: string; credits: number }[]>;
    /** Credits the user has; undefined when nothing is charged, or it isn't known. */
    balance(): Promise<number | undefined>;
    /** How many were made. */
    make(id: string, clipIds: string[]): Promise<number>;
    onStep(step: AutoStep): void;
};
/** `unpaid`: clips left unmade for lack of credits. */
export type AutoResult = { end: "stopped" | "none" } | { end: "done"; made: number; unpaid: number };

export async function autoClips(host: AutoHost, { improve }: { improve: boolean }, signal: AbortSignal): Promise<AutoResult> {
    const stopped: AutoResult = { end: "stopped" };
    host.onStep("listen");
    const id = await host.listen();
    if (id === null || signal.aborted) return stopped;
    host.onStep("find");
    const found = await host.find(id);
    if (signal.aborted) return stopped;
    if (!found.length) return { end: "none" };
    if (improve) {
        host.onStep("improve");
        if (!(await host.improve(id, found)) || signal.aborted) return stopped;
    }
    host.onStep("make");
    const prices = await host.prices(id, found), chosen = affordable(prices, await host.balance());
    if (signal.aborted) return stopped;
    return { end: "done", made: chosen.length ? await host.make(id, chosen) : 0, unpaid: prices.length - chosen.length };
}

/** The first ones that the credits cover. */
export function affordable(prices: readonly { id: string; credits: number }[], balance: number | undefined): string[] {
    let left = balance ?? Infinity;
    return prices.filter(({ credits }) => credits <= left && ((left -= credits), true)).map(({ id }) => id);
}

/** A cut leaves a little air around the words. */
const AIR_SEC = 0.5;
/** The most that making the clips can cost, before it is known what is said in the video. */
export function mostCredits({ count, length }: { count: number; length: ClipLength }, durationSec = Infinity): number {
    const each = count * renderCredits(CLIP_LENGTHS[length].max + AIR_SEC);
    // Clips don't overlap, so together they are no longer than the video. Each is rounded up by itself.
    return Number.isFinite(durationSec) ? Math.min(each, renderCredits(durationSec + count) + count - 1) : each;
}

type Shown = { clip: ClipRange & Pick<Clip, "title" | "cropX" | "cutaways">; sentences: readonly TranscriptSentence[]; framing: Framing | undefined };
/** Whether a video made from `before` still shows the clip as it is `now`. */
export function sameVideo(before: Shown, now: Shown, { hookTitle, captions }: { hookTitle: boolean; captions: boolean }): boolean {
    const shown = ({ clip, sentences, framing }: Shown) => JSON.stringify([
        clip.startSec, clip.endSec, clip.cropX ?? null, clip.cutaways ?? null, hookTitle ? clip.title.trim() : null, captions ? clipCaptions(sentences, clip) : null, framing?.parts ?? null,
    ]);
    return shown(before) === shown(now);
}
