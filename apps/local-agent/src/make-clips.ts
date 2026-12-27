import { CAPTION_LOOKS, aspectRatioSchema, captionStyleSchema, frameModeSchema, renderRequestSchema, renderSize, RENDER_LIMITS, RENDER_RESOLUTIONS, type RenderRequest } from "@fantasmai/contracts";
import { MAX_CLIP_SEC, clipCaptions, cropAround, keptParts, sentenceRange, sentencesInside, type ClipRange, type TimeRange, type TranscriptSentence } from "@fantasmai/transcribe";
import { z } from "zod";
import { UserError, type LocalMedia } from "./library";
import { captionLook } from "./plan";

/** The Clipping section's work for agents: moments of one long video, each its own captioned video. */
export const makeClipsInput = {
    media: z.string().min(1).describe("The long video's id."),
    transcript: z.string().min(1).describe("Its transcript's id, from transcribe_media, or a subtitle file timed to it."),
    clips: z.array(z.object({
        startSec: z.number().nonnegative().describe("About where it starts: the start of its first sentence in read_transcript."),
        endSec: z.number().positive().describe("About where it ends: the end of its last sentence."),
        title: z.string().trim().min(1).max(200).describe("A hook that is true to what is said. Also the file's name."),
        speakerX: z.number().min(0).max(1).optional().describe("Where the speaker is in a wide picture, from 0 (left edge) to 1 (right edge), so the crop keeps them in the middle. Look with view_local_media first. Default 0.5."),
    })).min(1).max(20).describe("The moments to make, best first."),
    hasAiMedia: z.boolean().describe("true if the video's pictures or sound were made by AI. The files are then labelled as AI-generated."),
    aspectRatio: aspectRatioSchema.optional().describe("Default 9:16 (TikTok, Reels, Shorts)."),
    frameMode: frameModeSchema.optional().describe("\"fill\" crops a wide picture around the speaker (default), \"fit\" shows all of it with black bars."),
    resolution: z.enum(RENDER_RESOLUTIONS).optional().describe("Default 1080p."),
    captions: z.boolean().optional().describe("What is said, a few words at a time on screen. Default true."),
    captionLook,
    captionStyle: captionStyleSchema.optional().describe("A look of your own instead: position (bottom, center, top), size (small, medium, large), color, outlineColor, animation (none, karaoke, pop, highlight), highlightColor (#RRGGBB). Default: large, popping words in the middle."),
    exactTimes: z.boolean().optional().describe("Cut exactly at startSec and endSec. Default false: cuts move to the nearest whole sentences."),
    removePauses: z.boolean().optional().describe("Take out pauses longer than half a second, leaving a short breath, so the clip is tighter. Good for people talking to the camera; leave it out when something is shown in silence. The picture jumps where a pause was. Default false."),
    recheckCaptions: z.boolean().optional().describe("Listen to each clip again with the accurate model before captioning it. Better words, and cuts that miss fewer of them, when the transcript was made with fast; takes about as long as the clips play. Corrections made to the subtitle file aren't used then."),
};
export const makeClipsSchema = z.object(makeClipsInput);
export type MakeClipsInput = z.infer<typeof makeClipsSchema>;

export type PlannedClip = ClipRange & { title: string; cropX: number };

/** Large words in the middle, as the web app's first caption style. */
const DEFAULT_STYLE = { position: "center", size: "large", color: "#FFFFFF", outlineColor: "#101010", animation: "pop", highlightColor: "#FFE600" } as const;

/** Where each clip really starts and ends, and what part of the picture it keeps. */
export function planClips(input: MakeClipsInput, item: LocalMedia, sentences: readonly TranscriptSentence[]): { clips: PlannedClip[]; warnings: string[] } {
    if (item.kind !== "video") throw new UserError(`"${item.name}" isn't a video.`);
    if (!item.usable) throw new UserError(`This computer's browser can't read "${item.name}". Convert it to MP4 (H.264 video, AAC sound) and add that instead.`);
    const length = item.durationSec ?? 0, warnings: string[] = [], frame = renderSize(input.aspectRatio ?? "9:16", "1080p");
    const clips = input.clips.map((clip, index): PlannedClip => {
        const name = `Clip ${index + 1}`;
        if (clip.endSec <= clip.startSec) throw new UserError(`${name} ends before it starts.`);
        if (clip.startSec >= length) throw new UserError(`${name} starts at ${clip.startSec} s, but "${item.name}" is ${length} s long.`);
        const inside = input.exactTimes ? null : sentencesInside(sentences, clip);
        if (!inside && !input.exactTimes) warnings.push(`${name} has no sentence of the transcript in it, so it is cut exactly where you said.`);
        const range = inside ? sentenceRange(sentences, inside.from, inside.to, length) : { startSec: clip.startSec, endSec: Math.min(clip.endSec, length) };
        const seconds = range.endSec - range.startSec;
        if (seconds > MAX_CLIP_SEC) throw new UserError(`${name} is ${Math.round(seconds)} s long; the most is ${MAX_CLIP_SEC} s.`);
        if (seconds < 1) throw new UserError(`${name} is shorter than a second.`);
        const cropX = item.width && item.height ? cropAround(clip.speakerX ?? 0.5, { width: item.width, height: item.height }, frame.width / frame.height) : 0.5;
        return { ...range, title: clip.title, cropX };
    });
    return { clips, warnings };
}

/** What a clip plays of its video, one part after another. */
export const clipParts = (input: MakeClipsInput, { startSec, endSec }: ClipRange, pauses?: readonly TimeRange[]): ClipRange[] =>
    (input.removePauses && pauses ? keptParts({ startSec, endSec }, pauses) : [{ startSec, endSec }]);

export function clipRequest(input: MakeClipsInput, item: LocalMedia, clip: PlannedClip, sentences: readonly TranscriptSentence[], pauses?: readonly TimeRange[]): RenderRequest {
    const parts = clipParts(input, clip, pauses);
    return renderRequestSchema.parse({
        kind: "render", title: clip.title, aspectRatio: input.aspectRatio ?? "9:16", frameMode: input.frameMode ?? "fill", resolution: input.resolution ?? "1080p",
        clips: parts.map((part) => ({ assetId: item.id, ...part })),
        ...(input.captions === false ? {} : { captions: clipCaptions(sentences, clip, parts).slice(0, RENDER_LIMITS.captions), captionStyle: input.captionStyle ?? (input.captionLook ? CAPTION_LOOKS[input.captionLook] : DEFAULT_STYLE) }),
    });
}
