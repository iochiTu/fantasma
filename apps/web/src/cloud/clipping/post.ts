import type { AspectRatio } from "@fantasmai/contracts";
import { clipCaptions, clipName, sentencesInside, type ClipRange } from "@fantasmai/transcribe";
import type { PublishItem } from "../shorts/publish";
import { defaultPlatform } from "../shorts/store";
import type { Clip, Transcript } from "../transcripts/store";

/** What a finished clip's video says about itself, in the Library. `parts` is missing in clips made before it was noted. */
export type ClipVideo = { width: number; height: number; metadata?: { durationSec?: number; parts?: ClipRange[]; hasAiMedia?: boolean } };

const shape = ({ width, height }: ClipVideo): AspectRatio => (width > height ? "16:9" : width === height ? "1:1" : "9:16");

/** A finished clip for the posting tools of the Shorts studio. Its text is about what is said in it, in the language spoken. */
export function clipPublishItem({ sentences, language }: Pick<Transcript, "sentences" | "language">, clip: Clip & { assetId: string }, file: ClipVideo): PublishItem {
    const inside = sentencesInside(sentences, clip), name = clipName(clip, sentences), aspectRatio = shape(file), { parts, durationSec, hasAiMedia } = file.metadata ?? {};
    return {
        id: clip.id, name, locale: language,
        // Only a video with AI-generated media in it starts out with the note about that.
        draft: { platform: defaultPlatform(aspectRatio), title: name.slice(0, 100), description: "", hashtags: "", discloseAi: Boolean(hasAiMedia), ...clip.post },
        videos: [{ id: clip.assetId, assetId: clip.assetId, aspectRatio, resolution: Math.min(file.width, file.height) >= 1080 ? "1080p" : "720p", durationSec: durationSec ?? clip.endSec - clip.startSec }],
        about: { aspectRatio, title: clip.title, topic: clip.reason ?? "", captions: inside ? sentences.slice(inside.from, inside.to + 1).map(({ text }) => text) : [] },
        captions: () => clipCaptions(sentences, clip, parts),
    };
}
