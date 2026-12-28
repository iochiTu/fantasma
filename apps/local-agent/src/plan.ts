import {
    CAPTION_LOOKS, RENDER_LIMITS, renderClipSeconds, renderRequestSchema, renderTimeline, captionStyleSchema, audioCueSchema, aspectRatioSchema, frameModeSchema,
    RENDER_RESOLUTIONS, STILL_MOTIONS, type CaptionCue, type RenderRequest,
} from "@fantasmai/contracts";
import type { RenderOverlay } from "@fantasmai/story-render";
import { z } from "zod";
import { UserError, type LocalMedia } from "./library";

export const captionLook = z.enum(Object.keys(CAPTION_LOOKS) as [keyof typeof CAPTION_LOOKS, ...(keyof typeof CAPTION_LOOKS)[]]).optional()
    .describe("How captions look: \"viral\" (big, centered, word by word; best for shorts), \"karaoke\", \"drama\" (bottom, spoken word highlighted) or \"minimal\".");
const media = (what: string) => z.string().min(1).describe(what);

export const localRenderInput = {
    clips: z.array(z.object({
        media: media("A video or image id (m_… from add_local_files or download_media, or a Fantasmai asset id a_…, which is saved here first)."),
        startSec: z.number().nonnegative().optional().describe("Trim: where in the video to start."),
        endSec: z.number().positive().optional().describe("Trim: where in the video to stop."),
        durationSec: z.number().positive().max(60).optional().describe("Images: how long to show it. Default: its voice line's length, or 4 s."),
        motion: z.enum(STILL_MOTIONS).optional().describe("Images: \"zoom_in\" (slow push-in, default) or \"none\"."),
        caption: z.string().trim().min(1).max(300).optional().describe("Text shown on screen for as long as this clip plays."),
        subtitles: media("A subtitle file's id (.srt or .vtt) timed to this video; it follows the trim.").optional(),
        voice: media("An audio id played over this clip from its start.").optional(),
        sound: z.boolean().optional().describe("Whether the video's own sound is heard. Default true, or false when it has a voice."),
        crossfade: z.boolean().optional().describe("Dissolve from the clip before into this one."),
    })).min(1).max(RENDER_LIMITS.clips).describe("In playing order."),
    hasAiMedia: z.boolean().describe("true if any picture, clip or voice in it was made by AI (by Fantasmai or anything else). The file is then labelled as AI-generated."),
    title: z.string().trim().max(200).optional().describe("Also the file's name."),
    aspectRatio: aspectRatioSchema.optional().describe("9:16 (TikTok, Reels, Shorts), 16:9 or 1:1. Default: the first clip's shape."),
    frameMode: frameModeSchema.optional().describe("Clips of another shape: \"fill\" crops them to fill the frame (default), \"fit\" shows them whole with black bars."),
    resolution: z.enum(RENDER_RESOLUTIONS).optional().describe("Default 1080p."),
    captions: z.array(z.object({ text: z.string().trim().min(1).max(300), startSec: z.number().nonnegative(), endSec: z.number().positive() })).max(RENDER_LIMITS.captions).optional()
        .describe("Extra captions at times in the finished video. \\n breaks a line."),
    subtitles: media("A subtitle file's id timed to the finished video.").optional(),
    captionLook,
    captionStyle: captionStyleSchema.optional().describe("A look of your own instead: position (bottom, center, top), size (small, medium, large), color, outlineColor, animation (none, karaoke, pop, highlight), highlightColor (#RRGGBB)."),
    music: z.object({
        media: media("An audio id."),
        volume: z.number().min(0).max(1).optional().describe("0-1. Default 0.25."),
        startSec: z.number().nonnegative().optional().describe("Where in the track to start."),
        atSec: z.number().nonnegative().optional().describe("When in the video it starts."),
        duck: z.boolean().optional().describe("Turn it down while someone speaks. Default true."),
    }).optional().describe("Music under the whole video; it loops if it is shorter."),
    soundEffects: z.array(z.object({ media: media("An audio id."), atSec: audioCueSchema.shape.atSec, volume: z.number().min(0).max(1).optional() })).max(50).optional().describe("Sounds at times in the finished video."),
    overlays: z.array(z.object({
        media: media("A video or image id. Best with see-through parts: a transparent clip from render_code_clip or add_frame_sequence, a WebM (VP9 with alpha) or a PNG."),
        atSec: z.number().nonnegative().optional().describe("When it appears in the finished video. Default 0."),
        overClip: z.number().int().min(1).max(RENDER_LIMITS.clips).optional().describe("Instead of working out times: the number (1 = first) of the clip it goes over; atSec then counts from that clip's start, and it ends with the clip at the latest."),
        startSec: z.number().nonnegative().optional().describe("Videos: where in the file to start."),
        durationSec: z.number().positive().max(RENDER_LIMITS.maxDurationSec).optional().describe("How long it shows. Default: the rest of the video file; for an image, until the end. A video shown longer than it is stays on its last frame."),
        box: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().positive().max(1), height: z.number().positive().max(1) }).optional()
            .describe("Where it goes, as fractions of the frame from the top left, e.g. { \"x\": 0.05, \"y\": 0.7, \"width\": 0.5, \"height\": 0.2 }. It is shown whole in the middle of it. Default: the whole frame."),
        cover: z.boolean().optional().describe("Fill the frame, or the box, and crop what sticks out: for a cutaway (b-roll) that takes the place of the picture while its sound goes on. Default false: shown whole."),
        opacity: z.number().min(0).max(1).optional(),
        fadeSec: z.number().min(0).max(5).optional().describe("Fade in and out over this long. Default 0."),
    })).max(30).optional().describe("Graphics on top of the clips and under the captions, in drawing order: titles, lower thirds, charts, logos. Their own sound isn't heard."),
    watermark: z.string().trim().max(60).optional().describe("The creator's @handle, top left."),
};
export const localRenderSchema = z.object(localRenderInput);
export type LocalRenderInput = z.infer<typeof localRenderSchema>;

export type LocalRenderPlan = { request: RenderRequest; overlays: RenderOverlay[]; durationSec: number; ai: boolean; used: LocalMedia[]; warnings: string[] };

const LINE_TAIL_SEC = 0.4;
const DEFAULT_STILL_SEC = 4;

/** Every file id an edit names. */
export function planMediaIds(input: LocalRenderInput): string[] {
    return [...new Set([
        ...input.clips.flatMap((clip) => [clip.media, clip.voice, clip.subtitles]), input.subtitles, input.music?.media, ...(input.soundEffects ?? []).map((cue) => cue.media), ...(input.overlays ?? []).map((overlay) => overlay.media),
    ].filter((id): id is string => Boolean(id)))];
}

/** Turns an agent's edit into the render the shared renderer makes: checks the files and works out when captions show. */
export function planLocalRender(input: LocalRenderInput, files: ReadonlyMap<string, LocalMedia>, cues: ReadonlyMap<string, CaptionCue[]>): LocalRenderPlan {
    const warnings: string[] = [];
    const file = (id: string, kinds: LocalMedia["kind"][], use: string) => {
        const item = files.get(id);
        if (!item) throw new UserError(`There is no file "${id}".`);
        if (!kinds.includes(item.kind)) throw new UserError(`"${item.name}" (${id}) is ${item.kind === "subtitles" ? "a subtitle file" : `${item.kind === "audio" || item.kind === "image" ? "an" : "a"} ${item.kind} file`}, so it can't be ${use}.`);
        if (!item.usable) throw new UserError(`This computer's browser can't read "${item.name}" (${id}). Convert it to MP4 (H.264 video, AAC sound) and add that instead.`);
        return item;
    };
    const clips = input.clips.map((clip, index) => {
        const item = file(clip.media, ["video", "image"], "a clip");
        const voice = clip.voice ? file(clip.voice, ["audio"], "a voice line") : undefined;
        if (item.kind === "image") {
            if (clip.startSec !== undefined || clip.endSec !== undefined) throw new UserError(`Clip ${index + 1} is an image: give it durationSec, not startSec or endSec.`);
            const durationSec = clip.durationSec ?? (voice?.durationSec ? Math.min(60, Math.round((voice.durationSec + LINE_TAIL_SEC) * 10) / 10) : DEFAULT_STILL_SEC);
            return { assetId: item.id, durationSec, motion: clip.motion, voiceAssetId: voice?.id, crossfade: clip.crossfade };
        }
        if (clip.durationSec !== undefined) throw new UserError(`Clip ${index + 1} is a video: trim it with startSec and endSec, not durationSec.`);
        const length = item.durationSec ?? 0, startSec = clip.startSec ?? 0, endSec = Math.min(clip.endSec ?? length, length);
        if (endSec - startSec < 0.1) throw new UserError(`Clip ${index + 1} has nothing left to show: "${item.name}" is ${length} s long and it is trimmed to ${startSec}-${clip.endSec ?? length} s.`);
        if (clip.endSec !== undefined && clip.endSec > length + 0.05) warnings.push(`Clip ${index + 1} ends at ${length} s, where "${item.name}" ends, not at ${clip.endSec} s.`);
        const sound = clip.sound ?? !voice;
        if (clip.sound && item.hasSound === false) warnings.push(`"${item.name}" has no sound of its own.`);
        return { assetId: item.id, startSec, endSec, voiceAssetId: voice?.id, sound, crossfade: clip.crossfade };
    });
    const seconds = clips.map((clip) => renderClipSeconds(clip, files.get(clip.assetId)!.durationSec)!);
    const timeline = renderTimeline(clips, seconds);
    if (timeline.durationSec > RENDER_LIMITS.maxDurationSec) {
        throw new UserError(`The video would be ${Math.round(timeline.durationSec)} s long; the most is ${RENDER_LIMITS.maxDurationSec / 60} minutes. Trim clips with startSec and endSec, or make it in parts.`);
    }
    const captions: CaptionCue[] = [];
    const subtitleCues = (id: string) => {
        const item = file(id, ["subtitles"], "subtitles");
        const list = cues.get(id) ?? [];
        if (!list.length) warnings.push(`"${item.name}" has no captions in it.`);
        return list;
    };
    const spans: { startSec: number; endSec: number }[] = [];
    let at = 0;
    clips.forEach((clip, index) => {
        const given = input.clips[index]!;
        const startSec = at - timeline.overlaps[index]!;
        const fullEnd = startSec + seconds[index]!;
        // During a dissolve the next clip's caption takes over, so two captions never sit on top of each other.
        const endSec = fullEnd - (timeline.overlaps[index + 1] ?? 0);
        at = fullEnd;
        spans.push({ startSec, endSec: fullEnd });
        const voice = given.voice ? files.get(given.voice) : undefined;
        if (given.caption) captions.push({ text: given.caption, startSec, endSec, spokenSec: voice?.durationSec });
        if (given.subtitles) {
            const shift = startSec - ("startSec" in clip ? clip.startSec ?? 0 : 0);
            for (const cue of subtitleCues(given.subtitles)) {
                const from = Math.max(startSec, cue.startSec + shift), to = Math.min(endSec, cue.endSec + shift);
                if (to - from > 0.05) captions.push({ text: cue.text, startSec: from, endSec: to });
            }
        }
        if (voice?.durationSec && voice.durationSec > seconds[index]! + 0.2) warnings.push(`Clip ${index + 1}'s voice line is ${voice.durationSec} s but the clip plays ${Math.round(seconds[index]! * 10) / 10} s, so its end is cut off.`);
    });
    for (const cue of [...(input.captions ?? []), ...(input.subtitles ? subtitleCues(input.subtitles) : [])]) {
        if (cue.startSec >= timeline.durationSec) { warnings.push(`The caption "${cue.text.slice(0, 40)}" starts after the video ends, so it isn't shown.`); continue; }
        if (cue.endSec <= cue.startSec) throw new UserError(`The caption "${cue.text.slice(0, 40)}" ends before it starts.`);
        captions.push({ ...cue, endSec: Math.min(cue.endSec, timeline.durationSec) });
    }
    if (captions.length > RENDER_LIMITS.captions) throw new UserError(`That is ${captions.length} captions; the most is ${RENDER_LIMITS.captions}.`);
    captions.sort((a, b) => a.startSec - b.startSec);
    const round = (value: number) => Math.round(value * 1000) / 1000;
    const music = input.music && file(input.music.media, ["audio"], "music");
    const request = renderRequestSchema.parse({
        kind: "render", title: input.title, aspectRatio: input.aspectRatio, frameMode: input.frameMode ?? "fill", resolution: input.resolution ?? "1080p", clips,
        captions: captions.map((cue) => ({ text: cue.text, startSec: round(cue.startSec), endSec: round(cue.endSec), ...(cue.spokenSec ? { spokenSec: cue.spokenSec } : {}) })),
        captionStyle: input.captionStyle ?? (input.captionLook && CAPTION_LOOKS[input.captionLook]), watermark: input.watermark || undefined,
        music: music && { assetId: music.id, volume: input.music!.volume, startSec: input.music!.startSec, atSec: input.music!.atSec, duck: input.music!.duck ?? true },
        audioCues: input.soundEffects?.map((cue) => ({ assetId: file(cue.media, ["audio"], "a sound effect").id, atSec: cue.atSec, volume: cue.volume ?? 1 })),
    });
    const overlays = (input.overlays ?? []).flatMap((overlay, index): RenderOverlay[] => {
        const item = file(overlay.media, ["video", "image"], "an overlay"), name = `Overlay ${index + 1}`;
        const span = overlay.overClip === undefined ? { startSec: 0, endSec: timeline.durationSec } : spans[overlay.overClip - 1];
        if (!span) throw new UserError(`${name} goes over clip ${overlay.overClip}, but there are ${clips.length} clips.`);
        if (item.kind === "image" && overlay.startSec !== undefined) throw new UserError(`${name} is an image, so it has no startSec. Use atSec for when it appears.`);
        const from = overlay.startSec ?? 0, left = (item.durationSec ?? 0) - from;
        if (item.kind === "video" && left < 0.05) throw new UserError(`${name} starts at ${from} s, but "${item.name}" is ${item.durationSec} s long.`);
        const startSec = span.startSec + (overlay.atSec ?? 0), length = overlay.durationSec ?? (item.kind === "video" ? left : Infinity);
        const endSec = Math.min(startSec + length, span.endSec);
        if (endSec - startSec < 0.05) { warnings.push(`${name} would appear after ${overlay.overClip === undefined ? "the video" : "its clip"} ends, so it isn't shown.`); return []; }
        if (item.kind === "video" && !item.transparent && !overlay.box && !overlay.cover && (overlay.opacity ?? 1) === 1) warnings.push(`${name} ("${item.name}") has no see-through parts and covers the whole picture. Give it a box, or make it transparent.`);
        return [{ assetId: item.id, startSec: round(startSec), endSec: round(endSec), ...(from ? { trimStartSec: from } : {}), box: overlay.box, ...(overlay.cover ? { cover: true } : {}), opacity: overlay.opacity, fadeSec: overlay.fadeSec }];
    });
    const used = planMediaIds(input).map((id) => files.get(id)!);
    const ai = input.hasAiMedia || used.some((item) => item.ai);
    if (ai && !input.hasAiMedia) warnings.push("It contains AI-generated media, so the file is labelled as AI-generated.");
    return { request, overlays, durationSec: Math.round(timeline.durationSec * 100) / 100, ai, used, warnings };
}

export const storyEndInput = z.object({
    media: media("A local video or image id: a title card, a logo, an end card."),
    startSec: z.number().nonnegative().optional().describe("Videos: play from here."),
    endSec: z.number().positive().optional().describe("Videos: play up to here."),
    durationSec: z.number().positive().max(60).optional().describe("Images: how long to show it. Default 3."),
});

/** A story's render with a clip of the user's own before or after it. The story's captions move along with it. */
export function withStoryEnds(request: RenderRequest, ends: { intro?: z.infer<typeof storyEndInput>; outro?: z.infer<typeof storyEndInput> }, files: ReadonlyMap<string, LocalMedia>): RenderRequest {
    const clipOf = ({ media: id, startSec, endSec, durationSec }: z.infer<typeof storyEndInput>) => {
        const item = files.get(id);
        if (!item || !item.usable || (item.kind !== "video" && item.kind !== "image")) throw new UserError(`"${item?.name ?? id}" isn't a video or image this computer can read.`);
        if (item.kind === "image") return { clip: { assetId: item.id, durationSec: durationSec ?? 3, motion: "none" as const }, seconds: durationSec ?? 3 };
        const from = startSec ?? 0, to = Math.min(endSec ?? Infinity, item.durationSec ?? 0);
        if (to - from < 0.1) throw new UserError(`"${item.name}" is ${item.durationSec ?? 0} s long: choose a part inside it.`);
        return { clip: { assetId: item.id, startSec: from, endSec: to }, seconds: to - from };
    };
    const intro = ends.intro && clipOf(ends.intro), outro = ends.outro && clipOf(ends.outro);
    const later = intro?.seconds ?? 0, round = (value: number) => Math.round(value * 1000) / 1000;
    return {
        ...request,
        clips: [...(intro ? [intro.clip] : []), ...request.clips, ...(outro ? [outro.clip] : [])],
        captions: request.captions.map((cue) => ({ ...cue, startSec: round(cue.startSec + later), endSec: round(cue.endSec + later) })),
        ...(request.audioCues ? { audioCues: request.audioCues.map((cue) => ({ ...cue, atSec: round(cue.atSec + later) })) } : {}),
    };
}

/** Who to name for the downloaded files a video uses: author, licence and page. */
export function planAttribution(used: LocalMedia[]): string[] {
    return used.filter((item) => item.source).map(({ name, source }) => [
        `"${name}"`, source!.author && `by ${source!.author}`, source!.license && `(${source!.license})`, source!.pageUrl ?? source!.url,
    ].filter(Boolean).join(" "));
}
