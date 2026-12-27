import { CAPTION_LOOKS, aspectRatioSchema, captionStyleSchema, renderRequestSchema, renderSize, RENDER_LIMITS, RENDER_RESOLUTIONS, type RenderRequest } from "@fantasmai/contracts";
import { WHOLE_PICTURE, cropAround, type FramingPart } from "@fantasmai/story-render/framing";
import { HOOK_TITLE_SEC, type HookTitle } from "@fantasmai/story-render/title";
import type { RenderOverlay } from "@fantasmai/story-render/overlays";
import { MAX_CLIP_SEC, TWO_PEOPLE, clipCaptions, cutawayTime, findPairs, followSpeaker, keptParts, sentenceRange, sentencesInside, shownParts, titlePlace, type ClipRange, type FacesResult, type TimeRange, type TranscriptSentence } from "@fantasmai/transcribe";
import { z } from "zod";
import { UserError, type LocalMedia } from "./library";
import { captionLook } from "./plan";

/** The Clipping section's work for agents: moments of one long video, each its own captioned video. */
export const makeClipsInput = {
    media: z.string().min(1).describe("The long video's id."),
    transcript: z.string().min(1).optional().describe("Its transcript's id, from transcribe_media, or a subtitle file timed to it. Leave it out only when nobody speaks: the clips then have no captions and are cut exactly where you say."),
    clips: z.array(z.object({
        startSec: z.number().nonnegative().describe("About where it starts: the start of its first sentence in read_transcript."),
        endSec: z.number().positive().describe("About where it ends: the end of its last sentence."),
        title: z.string().trim().min(1).max(200).describe(`A hook, true to what is said, in the video's language and at most about 60 characters. It is on screen for the first ${HOOK_TITLE_SEC} seconds (see hookTitle), so don't repeat the clip's first sentence. Also the file's name.`),
        speakerX: z.number().min(0).max(1).optional().describe("Only to choose the place yourself: the crop then stays still around it for the whole clip, from 0 (left edge) to 1 (right edge). Look with view_local_media first. Leave it out and the crop follows whoever speaks."),
        cutaways: z.array(z.object({
            media: z.string().min(1).describe("A local video's or image's id. It fills the frame, so what sticks out is cropped; its own sound isn't heard."),
            startSec: z.number().nonnegative().describe("When it appears, in the LONG video's seconds like the clip itself: the start of the line it goes over."),
            endSec: z.number().positive().describe("When the speaker is seen again: the end of that line. A video that is shorter ends sooner; a picture moves slowly closer meanwhile."),
            fileStartSec: z.number().nonnegative().optional().describe("Videos: where in the file to start. Default 0."),
        })).max(20).optional().describe("Shown in the place of the speaker, who is still heard, with the captions on top: what a line talks about (b-roll). 2-6 s each and a few per clip; keep the hook and the payoff on the speaker."),
    })).min(1).max(20).describe("The moments to make, best first."),
    hasAiMedia: z.boolean().describe("true if the video's, or a cutaway's, pictures or sound were made by AI. The files are then labelled as AI-generated."),
    aspectRatio: aspectRatioSchema.optional().describe("Default 9:16 (TikTok, Reels, Shorts)."),
    frameMode: z.enum(["follow", "fill", "blur", "fit"]).optional().describe("How a wide picture fits. \"follow\" (default) finds the faces and crops around whoever speaks, moving with them and at every cut; shots without a face are shown whole. \"fill\" is one still crop at speakerX (default the middle). \"blur\" shows all of it on a blurred copy of itself, good for screens and slides. \"fit\" shows all of it with black bars."),
    twoPeople: z.enum(TWO_PEOPLE).optional().describe("With frameMode \"follow\", when two people sit too far apart for one crop: \"turns\" (default) gives each half of the frame while they take turns quickly, and the speaker all of it during a longer answer. \"always\" shows both in every shot that has the two of them, good for reactions. \"never\" shows only whoever speaks. In a tall frame they are one above the other, with the captions and the title between them; else side by side."),
    resolution: z.enum(RENDER_RESOLUTIONS).optional().describe("Default 1080p."),
    captions: z.boolean().optional().describe("What is said, a few words at a time on screen. Default true."),
    captionLook: captionLook.describe("How captions look, if not the default: big popping words in the lower third, under the speaker's face. \"karaoke\", \"drama\" (spoken word highlighted) and \"minimal\" sit there too; \"viral\" is in the middle, over the face of someone who talks to the camera."),
    captionStyle: captionStyleSchema.optional().describe("A look of your own instead: position (bottom, center, top), size (small, medium, large), color, outlineColor, animation (none, karaoke, pop, highlight), highlightColor (#RRGGBB). Default: large, popping words at the bottom, above the apps' buttons."),
    hookTitle: z.enum(["auto", "top", "low", "off"]).optional().describe(`Each clip's title on its first ${HOOK_TITLE_SEC} seconds, dark letters in a white box. "auto" (default) puts it where it covers less of the faces found by frameMode "follow", else at the top. "top" or "low" (just above the captions) if you looked and know better. "off" when the video already shows a title, or the user wants none. It is never put over the captions.`),
    exactTimes: z.boolean().optional().describe("Cut exactly at startSec and endSec. Default false: cuts move to the nearest whole sentences."),
    removePauses: z.boolean().optional().describe("Take out pauses longer than half a second, leaving a short breath, so the clip is tighter. Good for people talking to the camera; leave it out when something is shown in silence. The picture jumps where a pause was. Default false."),
    recheckCaptions: z.boolean().optional().describe("Listen to each clip again with the accurate model before captioning it. Better words, and cuts that miss fewer of them, when the transcript was made with fast; takes about as long as the clips play. Corrections made to the subtitle file aren't used then."),
};
export const makeClipsSchema = z.object(makeClipsInput);
export type MakeClipsInput = z.infer<typeof makeClipsSchema>;

/** `follow`: the crop goes where the speaker is, once they have been looked for. */
export type PlannedClip = ClipRange & { title: string; cropX: number; follow: boolean; cutaways?: Cutaways };

export type Cutaways = NonNullable<MakeClipsInput["clips"][number]["cutaways"]>;
/** A clip's cutaways as they lie over what it plays (`parts`), and what is wrong with the ones left out. */
export function clipCutaways(cutaways: Cutaways, parts: readonly ClipRange[], files: ReadonlyMap<string, LocalMedia>, clip: string): { overlays: RenderOverlay[]; warnings: string[] } {
    const warnings: string[] = [];
    const overlays = cutaways.flatMap(({ media, startSec, endSec, fileStartSec = 0 }, index): RenderOverlay[] => {
        const item = files.get(media)!, name = `${clip}, cutaway ${index + 1}`, still = item.kind === "image";
        if (still && fileStartSec) throw new UserError(`${name} is an image, so it has no fileStartSec.`);
        const fileSec = still ? undefined : (item.durationSec ?? 0) - fileStartSec;
        if (fileSec !== undefined && fileSec <= 0) throw new UserError(`${name}: "${item.name}" is ${item.durationSec} s long, so nothing is left after ${fileStartSec} s.`);
        const time = cutawayTime(parts, { startSec, endSec, fileSec });
        if (!time) { warnings.push(`${name} isn't shown: less than a second of it falls in the clip. Its startSec and endSec count in the long video, not in the clip.`); return []; }
        return [{ assetId: item.id, ...time, ...(fileStartSec ? { trimStartSec: fileStartSec } : {}), cover: true, zoom: still }];
    });
    return { overlays, warnings };
}

/** The large words of `viral`, but under the speaker, whose face is in the middle. The web app's first caption style too. */
const DEFAULT_STYLE = { ...CAPTION_LOOKS.viral, position: "bottom" } as const;

const aspectOf = (input: MakeClipsInput) => { const { width, height } = renderSize(input.aspectRatio ?? "9:16", "1080p"); return width / height; };

/** What the frame shows over a clip, unless it is one still crop. `faces`: what was found in it. */
export function clipFraming(input: MakeClipsInput, clip: ClipRange, faces: FacesResult | null): readonly FramingPart[] | undefined {
    if (!faces) return input.frameMode === "blur" ? WHOLE_PICTURE : undefined;
    const { startSec, endSec } = clip;
    return shownParts({ startSec, endSec, parts: followSpeaker(faces, clip, aspectOf(input)), pairs: findPairs(faces, clip) }, input.twoPeople ?? "turns");
}

/** How much of what a clip plays shows the `whole` picture, because no face was found there, or two people (`split`). */
export function secondsShown(what: "whole" | "split", framing: readonly FramingPart[], played: readonly ClipRange[]): number {
    const parts = framing.map((part, index) => ({ shown: part[what], startSec: part.startSec, endSec: framing[index + 1]?.startSec ?? Infinity })).filter(({ shown }) => shown);
    return parts.reduce((sum, part) => sum + played.reduce((all, { startSec, endSec }) => all + Math.max(0, Math.min(endSec, part.endSec) - Math.max(startSec, part.startSec)), 0), 0);
}

/** Where each clip really starts and ends, and what part of the picture it keeps. */
export function planClips(input: MakeClipsInput, item: LocalMedia, sentences: readonly TranscriptSentence[]): { clips: PlannedClip[]; warnings: string[] } {
    if (item.kind !== "video") throw new UserError(`"${item.name}" isn't a video.`);
    if (!item.usable) throw new UserError(`This computer's browser can't read "${item.name}". Convert it to MP4 (H.264 video, AAC sound) and add that instead.`);
    const length = item.durationSec ?? 0, warnings: string[] = [], frameAspect = aspectOf(input), wide = Boolean(item.width && item.height && item.width / item.height > frameAspect + 0.01);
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
        const cropX = item.width && item.height ? cropAround(clip.speakerX ?? 0.5, { width: item.width, height: item.height }, frameAspect) : 0.5;
        return { ...range, title: clip.title, cropX, follow: wide && (input.frameMode ?? "follow") === "follow" && clip.speakerX === undefined, ...(clip.cutaways?.length ? { cutaways: clip.cutaways } : {}) };
    });
    return { clips, warnings };
}

const styleOf = (input: MakeClipsInput) => input.captionStyle ?? (input.captionLook ? CAPTION_LOOKS[input.captionLook] : DEFAULT_STYLE);

/** The title shown on a clip's first seconds, if any. `faces`: what was found in it. */
export function clipHookTitle(input: MakeClipsInput, clip: PlannedClip, faces: FacesResult | null): HookTitle | undefined {
    const { hookTitle = "auto" } = input, framing = clipFraming(input, clip, faces), captions = input.captions === false ? undefined : styleOf(input).position ?? "bottom";
    if (hookTitle === "off") return undefined;
    // Out of the way of captions the agent put elsewhere.
    if (captions === "top" || captions === "center") return { text: clip.title, place: captions === "top" ? "low" : "top" };
    return { text: clip.title, place: hookTitle !== "auto" ? hookTitle : faces && framing ? titlePlace(faces, clip.startSec, aspectOf(input), framing) : "top" };
}

/** What a clip plays of its video, one part after another. */
export const clipParts = (input: MakeClipsInput, { startSec, endSec }: ClipRange, pauses?: readonly TimeRange[]): ClipRange[] =>
    (input.removePauses && pauses ? keptParts({ startSec, endSec }, pauses) : [{ startSec, endSec }]);

export function clipRequest(input: MakeClipsInput, item: LocalMedia, clip: PlannedClip, sentences: readonly TranscriptSentence[], pauses?: readonly TimeRange[]): RenderRequest {
    const parts = clipParts(input, clip, pauses);
    return renderRequestSchema.parse({
        kind: "render", title: clip.title, aspectRatio: input.aspectRatio ?? "9:16", frameMode: input.frameMode === "fit" ? "fit" : "fill", resolution: input.resolution ?? "1080p",
        clips: parts.map((part) => ({ assetId: item.id, ...part })),
        ...(input.captions === false ? {} : { captions: clipCaptions(sentences, clip, parts).slice(0, RENDER_LIMITS.captions), captionStyle: styleOf(input) }),
    });
}
