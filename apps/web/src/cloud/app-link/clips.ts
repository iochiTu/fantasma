import { APP_LINK_LIMITS, appProjectId, renderSize, type AppCommandInput } from "@fantasmai/contracts";
import { WHOLE_PICTURE, checkBrowserRenderSupport, drawHookTitle, mediaInfo, videoStill } from "@fantasmai/story-render";
import { drawCaptions } from "@fantasmai/story-render/captions";
import { createBackdrop, cropAround, framingAt, isStacked, splitViews } from "@fantasmai/story-render/framing";
import { CLIP_CAPTION_BOTTOM, clipCaptions, clipTime, framingCovers, isSpeechLanguage, partsSeconds, shownParts } from "@fantasmai/transcribe";
import { MissingFileError, clipParts, exportClips, exportNow, sourceFile } from "../clipping/exports";
import { findSpeaker, hookTitlePlace } from "../clipping/framing";
import { changeLook, exportOptions, lookNow, styleOf, type Look } from "../clipping/look";
import { readFile } from "../stories/files";
import { libraryAsset, whenFilesLoaded } from "../stories/local-store";
import { chosenFile, runNow, startRun, stopRun } from "../transcripts/run";
import { deleteTranscript, patchTranscript, readTranscript, readTranscripts, type Clip, type Transcript } from "../transcripts/store";
import { clipCredits, editClips, lookChange, madeWithAi, readLines, undoneClips, viewClip, viewLook } from "./clip-edits";
import { framesOf } from "./frames";
import { libraryFile } from "./library";
import { makingIn, showMaking, startMaking } from "./making";
import { drawSheet } from "./picture";
import { appActivity, setActivity } from "./state";
import { CommandProblem } from "./problem";
import { undone } from "./undo";
import type { Work } from "./work";

/** Assistants working on long videos and the clips made of them (Clipping). What becomes of them is worked out in clip-edits.ts. */

const projectId = (id: string) => appProjectId("clips", id);
/** Videos whose words couldn't be written down, by the id they would have had. */
const unheard = new Set<string>();

async function videoOf(id: string): Promise<Transcript> {
    await whenFilesLoaded();
    const video = await readTranscript(id);
    if (!video) throw new CommandProblem(unheard.has(id) ? "cant_listen" : "no_such_project", "id");
    return video;
}

const fileIsHere = ({ id, assetId }: Transcript) => Boolean(chosenFile(id) ?? (assetId && libraryAsset(assetId)));
const isMade = (clip: Clip) => Boolean(clip.assetId && libraryAsset(clip.assetId));

export const isClipsBusy = (id: string) => runNow()?.id === id || exportNow()?.transcriptId === id;

export async function listClips() {
    return (await readTranscripts()).filter(({ kind }) => kind === "video").map((video) => ({ id: projectId(video.id), kind: "clips", title: video.title, items: video.clips?.length ?? 0, seconds: Math.round(video.durationSec), updatedAt: video.updatedAt }));
}

function view(video: Transcript, look: Look = lookNow()) {
    return {
        id: projectId(video.id), kind: "clips", title: video.title, seconds: Math.round(video.durationSec), language: video.language, clips: (video.clips ?? []).map((clip) => viewClip(video, clip, look, (id) => Boolean(libraryAsset(id)))),
        look: viewLook(look), making: Math.max(makingIn(projectId(video.id)), isClipsBusy(video.id) ? 1 : 0), ...(fileIsHere(video) ? {} : { fileMissing: true }),
    };
}

export async function createClips(input: AppCommandInput<"create_app_project">, { signal, remember }: Work) {
    if (!input.file) throw new CommandProblem("file_needed", "file");
    const asset = await libraryFile(input.file, "file", signal);
    if (asset.kind !== "video") throw new CommandProblem("not_a_video", "file");
    // Its words are the same however often they are written down.
    const known = (await readTranscripts()).find((video) => video.assetId === asset.id && video.stoppedAtSec === undefined);
    if (known) return { ...view(known), existing: true };
    const running = runNow();
    if (running) throw new CommandProblem("already_running", "file");
    const file = await readFile(asset.id, signal), { contentLocale = "" } = input, language = [contentLocale, contentLocale.split("-")[0]!].find(isSpeechLanguage);
    if (runNow()) throw new CommandProblem("already_running", "file");
    const listening = startRun({ file, title: input.title, kind: "video", assetId: asset.id }, { quality: "fast", ...(language ? { language } : {}) }, undefined, true), { id } = runNow()!;
    showMaking(`listen ${id}`, 1);
    let undone = false;
    void listening.then((outcome) => {
        if (outcome && "error" in outcome) {
            unheard.add(id);
            // There is nothing to open or take back.
            if (appActivity().change?.projectId === projectId(id)) setActivity({ change: undefined });
        }
        if (undone) void deleteTranscript(id);
    }).finally(() => showMaking(`listen ${id}`, 0));
    remember({ projectId: projectId(id), title: input.title, created: true, undo: async () => {
        if (runNow()?.id === id) { undone = true; stopRun(); return; }
        const video = await readTranscript(id);
        if (video && !video.clips?.length && !video.corrected) await deleteTranscript(id);
    } });
    return { id: projectId(id), kind: "clips", title: input.title, status: "listening", making: 1 };
}

export async function readClips(id: string, { fromSec, find }: AppCommandInput<"read_app_project">) {
    const run = runNow();
    if (run?.id === id && !run.clip) {
        const { event } = run;
        return { id: projectId(id), kind: "clips", title: run.title, status: "listening", making: 1, ...(event?.type === "progress" ? { heardUntilSec: Math.round(event.sentences.at(-1)?.endSec ?? 0) } : {}) };
    }
    const video = await videoOf(id), { lines, nextFromSec } = readLines(video.sentences, { fromSec, find }, APP_LINK_LIMITS.transcriptChars);
    const reactions = (video.sounds ?? []).filter(({ endSec }) => endSec > (fromSec ?? 0) && (nextFromSec === undefined || endSec <= nextFromSec)).slice(0, 60);
    return {
        ...view(video), ...(video.stoppedAtSec === undefined ? {} : { heardOnlyUntilSec: Math.round(video.stoppedAtSec) }),
        lines, ...(nextFromSec === undefined ? {} : { nextFromSec }), ...(video.sentences.length ? {} : { nobodySpeaks: true }),
        ...(reactions.length ? { reactions: reactions.map(({ kind, startSec, endSec }) => `${kind} ${Math.round(startSec)}-${Math.round(endSec)}`) } : {}),
    };
}

const openFile = async (video: Transcript, signal: AbortSignal) => {
    try { return await sourceFile(video, signal); } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof MissingFileError)) console.warn("[assistants] the long video can't be read", error);
        throw new CommandProblem("file_not_here", "id");
    }
};

export async function changeClips(id: string, { look, ...input }: AppCommandInput<"edit_clips">, { signal, remember }: Work) {
    let video = await videoOf(id);
    if (!look && !input.clips && !input.corrections) throw new CommandProblem("nothing_to_change");
    const lookBefore = lookNow(), lookAfter = { ...lookBefore, ...(look ? lookChange(look) : {}) }, options = { newId: () => crypto.randomUUID(), twoPeople: lookAfter.twoPeople, hookTitle: lookAfter.hookTitle !== "off" };
    // Everything else is checked first: looking for the speaker takes a while.
    editClips(video, { ...input, clips: input.clips?.map(({ shows: _, ...edit }) => edit) }, options);
    const wanted = (input.clips ?? []).flatMap((edit, index) => (edit.shows && !edit.remove ? [{ edit, index }] : []));
    if (wanted.length) {
        if (lookAfter.framing !== "follow") throw new CommandProblem("missing", "look.frame");
        if (exportNow()) throw new CommandProblem("already_running", "id");
        const { width, height } = renderSize(lookAfter.aspectRatio, "720p"), file = await openFile(video, signal);
        for (const { edit, index } of wanted) {
            const clip = video.clips?.find((item) => item.id === edit.id);
            // Its cut has to be settled before anyone is looked for in it.
            if (!clip || edit.startSec !== undefined || edit.endSec !== undefined) throw new CommandProblem("no_such_clip", `clips.${index}.shows`);
            if (!framingCovers(clip.framing, clip)) await findSpeaker(id, clip, file, { frameAspect: width / height, signal });
        }
        video = await videoOf(id);
    }
    let before: Transcript | undefined, after: Transcript | undefined;
    await patchTranscript(id, (now) => { before = now; after = editClips(now, input, options); return after; });
    if (!before || !after) throw new CommandProblem("no_such_project", "id");
    if (look) changeLook(lookChange(look));
    const was = before, is = after;
    remember({ projectId: projectId(id), title: video.title, undo: async () => {
        await patchTranscript(id, (now) => undoneClips(was, is, now));
        if (look) changeLook(undone(lookBefore, lookAfter, lookNow()));
    } });
    const lookChanged = look && JSON.stringify(lookBefore) !== JSON.stringify(lookAfter), old = is.clips?.filter(isMade).map((clip) => clip.id) ?? [];
    return { ...view(is, lookAfter), ...(lookChanged && old.length ? { madeWithOldLook: old } : {}) };
}

export async function runClips(id: string, input: AppCommandInput<"run_app_project">, { command, signal }: Work) {
    const video = await videoOf(id), look = lookNow(), all = video.clips ?? [];
    for (const [index, clip] of (input.ids ?? []).entries()) if (!all.some((item) => item.id === clip)) throw new CommandProblem("no_such_clip", `ids.${index}`);
    if (exportNow() ?? runNow()) throw new CommandProblem("already_running", "id");
    const clips = input.ids ? all.filter((clip) => input.ids!.includes(clip.id)) : all.filter((clip) => !isMade(clip));
    if (!clips.length) throw new CommandProblem(all.length ? "nothing_to_make" : "no_such_clip", "ids");
    if (!fileIsHere(video)) throw new CommandProblem("file_not_here", "id");
    if (!(await checkBrowserRenderSupport(renderSize(look.aspectRatio, look.resolution)))) throw new CommandProblem("cant_render_here", "id");
    const credits = clips.reduce((sum, clip) => sum + clipCredits(video, clip, look.removePauses), 0), answer = { id: input.id, title: video.title, credits };
    if (input.maxCredits === undefined || credits > input.maxCredits) return { ...answer, status: "needs_ok", toMake: clips.length };
    signal.throwIfAborted();
    const hasAiMedia = madeWithAi(video.assetId ? libraryAsset(video.assetId)?.metadata : undefined);
    startMaking(projectId(id), command.id, clips.length, async (stop, done) => { await exportClips(video, clips, exportOptions(look, hasAiMedia), done, stop); });
    return { ...answer, status: "started", making: clips.length };
}

// ── Pictures ────────────────────────────────────────────────────────────────

/** A clip as it will look at some of its moments, drawn like the page's preview. */
async function previewOf(video: Transcript, clip: Clip, look: Look, file: Blob, moments: number, signal: AbortSignal): Promise<Blob> {
    const size = renderSize(look.aspectRatio, "720p"), parts = clipParts(video, clip, look.removePauses), durationSec = partsSeconds(parts), style = styleOf(look.preset), cues = style ? clipCaptions(video.sentences, clip, parts) : [];
    const { width = 16, height = 9 } = await mediaInfo(file, "video"), picture = { width, height }, wide = width / height > size.width / size.height + 0.01;
    const framing = wide && look.framing === "follow" && framingCovers(clip.framing, clip) ? clip.framing : undefined, frame = look.framing === "whole" ? WHOLE_PICTURE : framing && shownParts(framing, look.twoPeople);
    const sheet = new OffscreenCanvas(size.width * moments, size.height), out = sheet.getContext("2d")!, one = new OffscreenCanvas(size.width, size.height), context = one.getContext("2d")!, backdrop = createBackdrop(size);
    for (let index = 0; index < moments; index++) {
        signal.throwIfAborted();
        // The first while its title is still up.
        const playedAt = index === 0 ? Math.min(1, durationSec / 2) : durationSec * (index / (moments - 1)) - (index === moments - 1 ? Math.min(1, durationSec / 4) : 0);
        const atSec = sourceTime(parts, playedAt), still = await createImageBitmap(await videoStill(file, { atSec, width, height, type: "image/jpeg", quality: 0.9 }));
        const now = frame && framingAt(frame, atSec), whole = now ? now.whole : look.framing === "fit", scale = whole ? Math.min(size.width / width, size.height / height) : Math.max(size.width / width, size.height / height), w = width * scale, h = height * scale;
        context.fillStyle = "black";
        context.fillRect(0, 0, size.width, size.height);
        if (now?.whole) backdrop(context, picture, (target, x, y, wideTo, highTo) => target.drawImage(still, x, y, wideTo, highTo));
        if (now?.split) for (const { from, to } of splitViews(now.split, picture, size)) context.drawImage(still, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height);
        else context.drawImage(still, (size.width - w) * (whole ? 0.5 : now ? cropAround(now.x, picture, size.width / size.height) : look.framing === "fill" ? clip.cropX ?? 0.5 : 0.5), (size.height - h) / 2, w, h);
        still.close();
        const between = Boolean(now?.split) && isStacked(size), time = clipTime(parts, atSec);
        if (style) drawCaptions(context, cues, time, { ...size, durationSec, style: between ? { ...style, position: "center" } : style, bottom: CLIP_CAPTION_BOTTOM });
        if (look.hookTitle !== "off" && clip.title.trim()) drawHookTitle(context, { text: clip.title.trim(), place: between ? "between" : hookTitlePlace(look.hookTitle, framing) }, time, size);
        out.drawImage(one, index * size.width, 0);
    }
    return sheet.convertToBlob({ type: "image/jpeg", quality: 0.85 });
}

/** The moment of the file that plays at a time of the clip. */
function sourceTime(parts: readonly { startSec: number; endSec: number }[], playedAt: number): number {
    let left = playedAt;
    for (const { startSec, endSec } of parts) {
        if (left <= endSec - startSec) return startSec + left;
        left -= endSec - startSec;
    }
    return parts.at(-1)!.endSec;
}

export async function viewClips(id: string, ids: readonly string[] | undefined, signal: AbortSignal) {
    const video = await videoOf(id), look = lookNow(), all = video.clips ?? [], title = video.title.slice(0, 200), result = { id: projectId(id), title: video.title };
    for (const [index, clip] of (ids ?? []).entries()) if (!all.some((item) => item.id === clip)) throw new CommandProblem("no_such_clip", `ids.${index}`);
    const clips = ids ? all.filter((clip) => ids.includes(clip.id)) : all;
    if (!clips.length) {
        // Before any clip is chosen: what the video looks like.
        const { picture, times } = await framesOf(await openFile(video, signal), 12, 3, 1200), drawn = await drawSheet([{ label: title, picture }], (3 * 16) / (4 * 9), signal);
        return { result: { ...result, framesAtSec: times.map(Math.round) }, picture: drawn && { data: drawn.data, label: `Frames of "${title}"` } };
    }
    const shown = clips.slice(0, ids ? 6 : 12), moments = ids ? 3 : 1, file = shown.every(isMade) ? undefined : await openFile(video, signal), cells = [];
    for (const clip of shown) {
        signal.throwIfAborted();
        const picture = isMade(clip) ? (await framesOf(await readFile(clip.assetId!, signal), moments, moments, 1200)).picture : await previewOf(video, clip, look, file!, moments, signal);
        cells.push({ label: `${clip.id.slice(0, 8)} · ${isMade(clip) ? "made" : "preview"}`, text: clip.title, picture });
    }
    const { width, height } = renderSize(look.aspectRatio, "720p"), drawn = await drawSheet(cells, (moments * width) / height, signal);
    const unsought = look.framing === "follow" && shown.some((clip) => !isMade(clip) && !framingCovers(clip.framing, clip));
    return {
        result: { ...result, ...(clips.length > shown.length ? { notShown: clips.slice(shown.length).map((clip) => clip.id) } : {}), ...(unsought ? { note: "The speaker is only looked for when a clip is made, so the frame of some previews is still in the middle." } : {}) },
        picture: drawn && { data: drawn.data, label: `Clips of "${title}"${moments > 1 ? ", each at its start, middle and end" : ", each at its start"}` },
    };
}
