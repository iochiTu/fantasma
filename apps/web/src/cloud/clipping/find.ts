import { textCredits } from "@fantasmai/contracts";
import { chooseMoments, momentWindows, momentsPrompt, parseMoments, type Moment, type MomentRequest } from "@fantasmai/transcribe";
import { models } from "@workbench/services/api/models/runtime";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { channelWrites, encodeGroupModel, resolveModelRequestConfig, useConfigStore, type AiConfig } from "@workbench/stores/use-config-store";
import { catalogEntries, CLOUD_GROUP_ID } from "../channels";
import { isShortsOwnKey } from "../shorts/pipeline";
import { pickOwnKeyModel } from "../stories/own-key";
import { patchClips, type Clip, type Transcript } from "../transcripts/store";

/** The text model that picks: the user's own in own-key mode, else the one chosen in settings or the better hosted one. */
export function clipModel(config: AiConfig): { id: string; credits?: (transcript: Transcript) => number | null; /** Before it is known what is said. */ guess?: (durationSec: number) => number | null } | undefined {
    if (isShortsOwnKey()) {
        const id = pickOwnKeyModel(config, "text");
        return id ? { id } : undefined;
    }
    const entries = catalogEntries().filter((entry) => entry.enabled && entry.capabilities.includes("llm"));
    const entry = entries.find(({ id }) => encodeGroupModel(CLOUD_GROUP_ID, id) === config.textModel) ?? entries.find(({ id }) => id === "text-quality") ?? entries[0];
    if (!entry) return undefined;
    return { id: encodeGroupModel(CLOUD_GROUP_ID, entry.id), credits: (transcript) => estimate(entry, transcript), guess: (durationSec) => guess(entry, durationSec) };
}

/** About what finding costs: the transcript's letters as tokens, and what an answer usually takes. */
function estimate(entry: Parameters<typeof textCredits>[0], { sentences }: Transcript): number | null {
    let total = 0;
    for (const { from, to } of momentWindows(sentences)) {
        const text = sentences.slice(from, to + 1).map((sentence) => sentence.text).join(" ");
        const wide = text.match(/[^\u0000-\u024f]/g)?.length ?? 0;
        const credits = textCredits(entry, { promptTokens: Math.ceil((text.length - wide) / 3.5 + wide) + (to - from) * 6 + 450, completionTokens: 600 });
        if (credits === null) return null;
        total += credits;
    }
    return total;
}

/** The same for a video whose words aren't known yet, spoken without a break. */
function guess(entry: Parameters<typeof textCredits>[0], durationSec: number): number | null {
    // Windows are 10 minutes and overlap by 90 seconds.
    const windows = Math.max(1, Math.ceil((durationSec - 90) / 510)), credits = textCredits(entry, { promptTokens: Math.round(durationSec / windows + 90) * 6 + 450, completionTokens: 600 });
    return credits === null ? null : credits * windows;
}

export class NoAnswerError extends Error {}

/** Asks about one part of the transcript after another, then keeps the best of all of them. */
export async function findMoments(transcript: Transcript, request: MomentRequest, model: string, { signal, onProgress }: { signal: AbortSignal; onProgress: (share: number) => void }): Promise<Moment[]> {
    await Promise.all([callScriptsReady, channelWrites.flush()]);
    const call = resolveModelRequestConfig(useConfigStore.getState().config, model);
    const { sentences } = transcript, windows = momentWindows(sentences), picks = [];
    let answered = 0;
    for (const [index, window] of windows.entries()) {
        signal.throwIfAborted();
        onProgress(index / windows.length);
        const reply = await models.generateText({ call, messages: [{ role: "user", content: momentsPrompt(sentences, window, windows.length, request) }] }, { signal, onEvent: () => {} });
        const found = parseMoments(reply, window);
        if (!found) { console.warn("[clipping] an answer couldn't be read", reply.slice(0, 200)); continue; }
        answered++;
        picks.push(...found);
    }
    signal.throwIfAborted();
    if (!answered) throw new NoAnswerError();
    return chooseMoments(picks, sentences, request, transcript.durationSec);
}

/** Finds the best moments and notes them as clips, in place of the suggestions the user hasn't touched. The new ones' ids, strongest first. */
export async function suggestClips(transcript: Transcript, request: MomentRequest, model: string, options: Parameters<typeof findMoments>[3]): Promise<string[]> {
    const found = await findMoments(transcript, request, model, options);
    let ids: string[] = [];
    await patchClips(transcript.id, (all) => {
        const kept = all.filter(({ suggested }) => !suggested);
        // Not the same moment twice, beside one the user has already worked on.
        const next = found.filter((moment) => !kept.some((clip) => Math.min(clip.endSec, moment.endSec) - Math.max(clip.startSec, moment.startSec) > (moment.endSec - moment.startSec) / 2))
            .map((moment): Clip => ({ id: crypto.randomUUID(), ...moment, suggested: true }));
        ids = next.map(({ id }) => id);
        return next.length ? [...next, ...kept] : all;
    });
    return ids;
}
