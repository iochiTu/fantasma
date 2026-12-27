import { textCredits } from "@fantasmai/contracts";
import { videoSheet } from "@fantasmai/story-render";
import {
    chooseMoments, findReactions, momentWindows, momentsPrompt, parseMoments, parseReactions, reactionCaption, reactionClips, reactionFrames, reactionsPrompt, reallySaid, saysLittle, soundModelUrl, withoutVoice,
    type Moment, type MomentRequest, type SoundMoment,
} from "@fantasmai/transcribe";
import { findSounds } from "@fantasmai/transcribe/frame";
import { t } from "@workbench/lib/i18n";
import { models } from "@workbench/services/api/models/runtime";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { channelWrites, encodeGroupModel, resolveModelRequestConfig, useConfigStore, type AiConfig } from "@workbench/stores/use-config-store";
import { catalogEntries, CLOUD_GROUP_ID } from "../channels";
import { isShortsOwnKey } from "../shorts/pipeline";
import { pickOwnKeyModel } from "../stories/own-key";
import { patchClips, patchTranscript, type Clip, type Transcript } from "../transcripts/store";

/** `speech`: good moments of what is said. `reactions`: where people laugh, clap, cheer or shout, or something loud happens. */
export const FIND_BY = ["speech", "reactions"] as const;
export type FindBy = (typeof FIND_BY)[number];
/** `pictures`: a model may see small pictures of the reactions found, to choose and name them. Else the sound alone decides, and nothing is sent. */
export type FindRequest = MomentRequest & { by: FindBy; pictures: boolean };
export const needsModel = ({ by, pictures }: Pick<FindRequest, "by" | "pictures">) => by === "speech" || pictures;

/** The text model that picks: the user's own in own-key mode, else the one chosen in settings or the better hosted one. */
export function clipModel(config: AiConfig): { id: string; credits?: (transcript: Transcript) => number | null; /** Before it is known what is said. */ guess?: (durationSec: number) => number | null; /** To judge reactions by their pictures. */ look?: (count: number) => number | null; /** For one short question. */ ask?: number | null } | undefined {
    if (isShortsOwnKey()) {
        const id = pickOwnKeyModel(config, "text");
        return id ? { id } : undefined;
    }
    const entries = catalogEntries().filter((entry) => entry.enabled && entry.capabilities.includes("llm"));
    const entry = entries.find(({ id }) => encodeGroupModel(CLOUD_GROUP_ID, id) === config.textModel) ?? entries.find(({ id }) => id === "text-quality") ?? entries[0];
    if (!entry) return undefined;
    return { id: encodeGroupModel(CLOUD_GROUP_ID, entry.id), credits: (transcript) => estimate(entry, transcript), guess: (durationSec) => guess(entry, durationSec),
        look: (count) => textCredits(entry, { promptTokens: 450 + candidates(count) * (SHEET_TOKENS + 80), completionTokens: 100 * count + 200 }), ask: textCredits(entry, { promptTokens: 700, completionTokens: 120 }) };
}

/** Shown to the model for each reaction: four frames in one picture this wide, and about what that counts as. */
const SHEET_WIDTH = 1024;
const SHEET_TOKENS = 800;
/** More than are wanted, so that weak ones can be left out. */
const candidates = (count: number) => Math.min(20, count * 2);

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

type FindOptions = { signal: AbortSignal; /** The video itself. */ open(transcript: Transcript): Promise<Blob>; onProgress(share: number): void };
/** Of the progress, while the sound is listened to. */
const LISTEN_SHARE = 0.3;

/** Notes how people react in the video and where nobody speaks, listened for once, in this browser. Lines that were made up there are left out. */
async function listened(transcript: Transcript, { signal, open, onProgress }: FindOptions): Promise<Transcript> {
    if (transcript.sounds) return transcript;
    const heard = await findSounds(await open(transcript), { find: "sounds", modelUrl: soundModelUrl(import.meta.env.VITE_SPEECH_MODELS_URL) }, {
        pageUrl: `${import.meta.env.BASE_URL}speech/index.html`, signal,
        onEvent: (event) => { if (event.type === "progress") onProgress(event.progress * LISTEN_SHARE); },
    });
    const sounds = findReactions(heard), silent = withoutVoice(heard);
    const noted = (now: Transcript): Transcript => ({ ...now, sounds, silent, sentences: now.corrected ? now.sentences : reallySaid(now.sentences, silent) });
    await patchTranscript(transcript.id, noted);
    return noted(transcript);
}

type Found = Moment & Pick<Clip, "heard">;

async function callOf(model: string) {
    await Promise.all([callScriptsReady, channelWrites.flush()]);
    return resolveModelRequestConfig(useConfigStore.getState().config, model);
}

/** Asks about one part of the transcript after another, then keeps the best of all of them. */
async function findSaid(transcript: Transcript, sounds: readonly SoundMoment[], request: FindRequest, model: string, { signal, onProgress }: FindOptions): Promise<Found[]> {
    const call = await callOf(model), { sentences } = transcript, windows = momentWindows(sentences), picks = [];
    let answered = 0;
    for (const [index, window] of windows.entries()) {
        signal.throwIfAborted();
        onProgress(LISTEN_SHARE + (1 - LISTEN_SHARE) * index / windows.length);
        const reply = await models.generateText({ call, messages: [{ role: "user", content: momentsPrompt(sentences, window, windows.length, request, sounds) }] }, { signal, onEvent: () => {} });
        const found = parseMoments(reply, window);
        if (!found) { console.warn("[clipping] an answer couldn't be read", reply.slice(0, 200)); continue; }
        answered++;
        picks.push(...found);
    }
    signal.throwIfAborted();
    if (!answered) throw new NoAnswerError();
    return chooseMoments(picks, sentences, request, transcript.durationSec);
}

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

/** Clips around reactions: the strongest by their sound, or, when it may see them, those a model finds worth watching. */
async function findReacted(transcript: Transcript, sounds: readonly SoundMoment[], request: FindRequest, model: string | undefined, { signal, open, onProgress }: FindOptions): Promise<Found[]> {
    const { sentences, durationSec } = transcript, looks = request.pictures && model !== undefined;
    const clips = reactionClips(sounds, sentences, { count: looks ? candidates(request.count) : request.count, length: request.length }, durationSec);
    if (!looks || !clips.length) return clips.map(({ kind, ...clip }) => ({ ...clip, heard: kind, title: "", reason: t(`workbench:cloud.clipping.heard.${kind}`) }));
    const call = await callOf(model), file = await open(transcript), content: Extract<Parameters<typeof models.generateText>[0]["messages"][number]["content"], readonly unknown[]> = [{ type: "text", text: reactionsPrompt(request) }];
    for (const [index, clip] of clips.entries()) {
        signal.throwIfAborted();
        onProgress(LISTEN_SHARE + 0.4 * index / clips.length);
        const sheet = await videoSheet(file, reactionFrames(clip), { width: SHEET_WIDTH });
        content.push({ type: "text", text: reactionCaption(index + 1, clip, sentences) }, { type: "image_url", image_url: { url: await dataUrl(sheet) } });
    }
    onProgress(LISTEN_SHARE + 0.4);
    const picks = parseReactions(await models.generateText({ call, messages: [{ role: "user", content }] }, { signal, onEvent: () => {} }), clips.length);
    signal.throwIfAborted();
    if (!picks) throw new NoAnswerError();
    return picks.sort((a, b) => b.score - a.score).slice(0, request.count).map(({ number, ...words }) => {
        const { startSec, endSec, kind } = clips[number - 1]!;
        return { startSec, endSec, heard: kind, ...words, reason: words.reason || t(`workbench:cloud.clipping.heard.${kind}`) };
    });
}

async function findMoments(unheard: Transcript, request: FindRequest, model: string | undefined, options: FindOptions): Promise<Found[]> {
    const bySound = request.by === "reactions";
    // For what is said the sound only helps: without the file, or the model for sounds, the words are enough.
    const transcript = await listened(unheard, options).catch((error: unknown) => {
        options.signal.throwIfAborted();
        if (bySound || !unheard.sentences.length) throw error;
        console.warn("[clipping] the sound couldn't be listened to", error);
        return unheard;
    });
    const { sentences, durationSec, sounds = [] } = transcript;
    if (bySound || saysLittle(sentences, durationSec)) {
        const found = await findReacted(transcript, sounds, bySound ? request : { ...request, pictures: false }, model, options);
        if (bySound || found.length || !sentences.length) return found;
    }
    if (!model) throw new NoAnswerError();
    return findSaid(transcript, sounds, request, model, options);
}

/** Finds the best moments and notes them as clips, in place of the suggestions the user hasn't touched. The new ones' ids, strongest first. */
export async function suggestClips(transcript: Transcript, request: FindRequest, model: string | undefined, options: FindOptions): Promise<string[]> {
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
