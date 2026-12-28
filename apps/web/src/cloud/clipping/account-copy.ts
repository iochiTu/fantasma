import { CLIPPING_OPTIONAL, same, type ClippingContent, type ClippingProject, type ClippingSave } from "@fantasmai/contracts";
import { mergedProject } from "@fantasmai/transcribe";
import type { AccountCopy, Clip, Transcript } from "../transcripts/store";

/** A long video's words and clips as the account keeps them, and back (pure, tested in tests/clipping-account.test.ts). account.ts does the sending. */

const range = ({ startSec, endSec }: { startSec: number; endSec: number }) => ({ startSec, endSec });

/** Text only: no video, no faces found in it, nothing of this browser's Library. */
export function contentOf(video: Transcript): ClippingContent {
    const { account } = video, known = new Map((account?.base?.clips ?? []).map((clip) => [clip.id, clip]));
    return {
        title: video.title.slice(0, 500), durationSec: video.durationSec, language: video.language, quality: video.quality, createdAt: video.createdAt, stoppedAtSec: video.stoppedAtSec,
        sentences: video.sentences.map(({ text, words, ...times }) => ({ text, ...range(times), ...(words ? { words: words.map(({ at, ...word }) => ({ at, ...range(word) })) } : {}) })),
        pauses: video.pauses?.map(range), silent: video.silent?.map(range), sounds: video.sounds?.map(({ kind, strength, ...times }) => ({ ...range(times), kind, strength })), corrected: video.corrected,
        clips: (video.clips ?? []).map((clip) => {
            const { id, title, reason, score, heard, suggested, rechecked, cropX, post, assetId } = clip;
            const copy = { id, ...range(clip), title, reason, score, heard, suggested, rechecked, cropX, post }, { made, ...before } = known.get(id) ?? { made: undefined };
            // Another browser has the video of it: true for as long as the clip is the one it was made from.
            return { ...copy, ...(assetId || (made && account?.elsewhere?.includes(id) && same(copy, before)) ? { made: true as const } : {}) };
        }),
    };
}

/** The account's words and clips in this browser's record. What only this browser knows of a clip stays with it. */
export function withContent(video: Transcript, { clips, corrected, title, durationSec, language, quality, createdAt, sentences, stoppedAtSec, pauses, silent, sounds }: ClippingContent): Transcript {
    const old = new Map((video.clips ?? []).map((clip) => [clip.id, clip]));
    return {
        ...video, title, durationSec, language, quality, createdAt, sentences, stoppedAtSec, pauses, silent, sounds: sounds as Transcript["sounds"], corrected: corrected || undefined,
        clips: clips.map(({ made, ...clip }): Clip => {
            const { framing, cutaways, assetId } = old.get(clip.id) ?? {};
            return { ...clip as Clip, ...(framing ? { framing } : {}), ...(cutaways ? { cutaways } : {}), ...(made && assetId ? { assetId } : {}) };
        }),
    };
}

/** What the account has now, with what was changed here since the two last agreed. */
export function merged(video: Transcript, { id: _id, version, updatedAt: _updatedAt, changedBy, ...theirs }: ClippingProject): Transcript {
    const mine = contentOf(video), base = video.account?.base ?? theirs, content = same(mine, base) ? theirs : mergedProject(theirs, base, mine);
    const files = new Set((video.clips ?? []).filter(({ assetId }) => assetId).map(({ id }) => id));
    const elsewhere = theirs.clips.filter(({ id, made }) => made && !files.has(id)).map(({ id }) => id);
    return { ...withContent(video, content), account: { version, base: theirs, ...(elsewhere.length ? { elsewhere } : {}), ...(changedBy ? { changedBy, seenAt: video.account?.seenAt } : {}) } };
}

/** A project of another device, new in this browser. */
export function fromAccount(project: ClippingProject): Transcript {
    const { id, title, durationSec, language, quality, createdAt, updatedAt } = project;
    return merged(withContent({ id, title, kind: "video", durationSec, language, quality, sentences: [], createdAt, updatedAt }, project), project);
}

/** What has to be sent, or null when the account has it all. */
export function toSend(content: ClippingContent, account: AccountCopy): ClippingSave | null {
    const { base, version } = account;
    if (!base || !version) return { version: 0, content };
    const changed = (Object.keys({ ...base, ...content }) as (keyof ClippingContent)[]).filter((field) => !same(content[field], base[field]));
    if (!changed.length) return null;
    const without = CLIPPING_OPTIONAL.filter((field) => changed.includes(field) && content[field] === undefined);
    return { version, content: Object.fromEntries(changed.filter((field) => content[field] !== undefined).map((field) => [field, content[field]])), ...(without.length ? { without } : {}) };
}
