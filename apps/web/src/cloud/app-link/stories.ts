import {
    appProjectId, clippableShots, renderCredits, renderSize, shotClipCredits, shotClipRunning, shotNeedsKeyframe, shotNeedsVoice, shotUpdateRequestSchema, shotVoiceLine, snapDuration,
    speechCredits, storyImageModel, storyScriptRequestSchema, storyShots, storySpeechModel, storyUpdateRequestSchema, storyVideoModel, takeIsRunning,
    type AppCommandInput, type Shot, type StoryRecord,
} from "@fantasmai/contracts";
import { checkBrowserRenderSupport } from "@fantasmai/story-render";
import { ZodError } from "zod";
import { cloudFetch } from "../api";
import { catalogEntries } from "../channels";
import { storiesApi } from "../stories/api";
import { LocalStoryError, applyScript, applyShotUpdate, applyUpdate, deriveStory, type LocalStory } from "../stories/local-model";
import { changeStory, deleteStory, libraryAsset, readStory, storyFiles, whenFilesLoaded } from "../stories/local-store";
import { generateClip, generateKeyframe, generateVoiceLine, renderStory, stopRender, type TakeStart } from "../stories/takes";
import { shapeOf, viewShots } from "./frames";
import { libraryFile, libraryId } from "./library";
import { inTurns, makingIn, pause, startMaking, whenThereIsRoom } from "./making";
import { CommandProblem } from "./problem";
import { planStory, undoneStory, withFiles, withOldTakes, type MadeShot, type Priced, type StoryJob } from "./story-edits";
import type { Work } from "./work";

/**
 * Assistants working on the stories of this browser. They use the tools they know from the account's stories (get_story,
 * save_story_script…): the server works out the change (story-edits.ts there) and this applies it like the page's own.
 */

const projectId = (id: string) => appProjectId("story", id);
const RESOLUTION = "720p";

async function storyOf(id: string): Promise<LocalStory> {
    await whenFilesLoaded();
    const doc = await readStory(id);
    if (!doc) throw new CommandProblem("no_such_project", "id");
    return doc;
}

const models = () => { const entries = [...catalogEntries()]; return { image: storyImageModel(entries), video: storyVideoModel(entries), speech: storySpeechModel(entries) }; };
type Models = ReturnType<typeof models>;
const priceOf = (kind: Priced, shot: Shot, { image, video, speech }: Models): number | null =>
    kind === "pictures" ? (image?.pricing.unit === "image" ? Math.ceil(image.pricing.credits) : null) : kind === "voices" ? (speech ? speechCredits(speech, shotVoiceLine(shot)) : null) : video ? shotClipCredits(video, shot) : null;
const total = (kind: Priced, shots: readonly Shot[], given: Models) => shots.reduce<number | null>((sum, shot) => { const price = priceOf(kind, shot, given); return sum === null || price === null ? null : sum + price; }, 0);

/** The story as the server reads it (it makes the assistant's view of it), files by their Library ids and without the takes' long prompts. */
async function answerOf(doc: LocalStory) {
    const story = deriveStory(doc, storyFiles()), shots = storyShots(story), given = models();
    const record = await withFiles(JSON.parse(JSON.stringify(story, (key, value: unknown) => (key === "prompt" ? "" : value))) as StoryRecord, libraryId) as StoryRecord;
    return {
        id: projectId(doc.id), kind: "story", title: doc.title || doc.idea.slice(0, 120), making: makingIn(projectId(doc.id)), story: { ...record, id: projectId(doc.id) },
        credits: {
            keyframes: total("pictures", shots.filter(shotNeedsKeyframe), given), voiceLines: total("voices", shots.filter(shotNeedsVoice), given),
            clips: total("clips", shots.filter((shot) => !shot.clipAssetId && !shotClipRunning(shot)), given),
        },
    };
}

export async function listStories() {
    return (await storiesApi.list()).stories.map(({ id, title, idea, shotCount, updatedAt }) => ({ id: projectId(id), kind: "story", title: title || idea, items: shotCount, updatedAt }));
}

export async function createStoryFor(input: AppCommandInput<"create_app_project">, { remember }: Work) {
    const { story } = await storiesApi.create({ title: input.title, idea: input.idea ?? input.title, aspect: input.aspectRatio ?? "9:16", contentLocale: input.contentLocale });
    remember({ projectId: projectId(story.id), title: input.title, created: true, undo: async () => {
        const now = await readStory(story.id);
        if (now && now.version === story.version && !now.takes.length) await deleteStory(story.id);
    } });
    return answerOf(await storyOf(story.id));
}

const isRunning = (doc: LocalStory) => doc.takes.some(takeIsRunning);
export const isStoryBusy = async (id: string) => makingIn(projectId(id)) > 0 || isRunning(await storyOf(id));
export const readStoryFor = async (id: string) => answerOf(await storyOf(id));

export async function viewStoryPictures(id: string, ids: readonly string[] | undefined, signal: AbortSignal) {
    const story = deriveStory(await storyOf(id), storyFiles()), shape = shapeOf(story.aspect), video = story.render?.assetId;
    return viewShots({
        id: projectId(id), title: story.title || story.idea.slice(0, 120), shape, video: video && libraryAsset(video) ? { assetId: video, shape } : undefined,
        shots: storyShots(story).map((shot) => ({ id: shot.id, text: shotVoiceLine(shot) || shot.description, assetId: shot.clipAssetId ?? shot.keyframeAssetId, trim: shot.clipAssetId ? shot.clipTrim : undefined })),
    }, ids, signal);
}

const problemIn = (error: unknown): unknown => {
    if (error instanceof ZodError) return new CommandProblem("invalid", error.issues[0]?.path.join(".").slice(0, 200) || "_");
    if (!(error instanceof LocalStoryError)) return error;
    if (error.code === "STORY_CHANGED") return new CommandProblem("story_changed", "id");
    if (error.code === "NOT_FOUND") return new CommandProblem("no_such_shot", "shotId");
    const [field = "_", [issue] = []] = Object.entries(error.fields ?? {})[0] ?? [];
    return new CommandProblem(issue === "past_end" ? "past_end" : issue === "no_clip" ? "not_a_video" : issue === "not_found" ? "no_such_file" : "invalid", field);
};

export async function changeStoryFor(id: string, { what, shotId, body }: AppCommandInput<"change_story">, { signal, remember }: Work) {
    await storyOf(id);
    const changes = await withFiles(body, async (given, field, kind) => (await libraryFile(given, field, signal, [kind])).id);
    signal.throwIfAborted();
    const files = storyFiles();
    let before: LocalStory | undefined;
    const apply = (doc: LocalStory): LocalStory => {
        const now = new Date().toISOString(), at = (version: number) => { if (version !== doc.version) throw new LocalStoryError("STORY_CHANGED"); };
        before = doc;
        if (what === "update") { const request = storyUpdateRequestSchema.parse(changes); at(request.version); return applyUpdate(doc, request, files, now); }
        if (what === "script") { const request = storyScriptRequestSchema.parse(changes); at(request.version); return applyScript(doc, request, files, now); }
        const { version, ...request } = shotUpdateRequestSchema.parse(changes);
        at(version);
        return applyShotUpdate(doc, shotId ?? "", request, files, now);
    };
    let after: LocalStory | undefined;
    try { after = await changeStory(id, apply); } catch (error) { throw problemIn(error); }
    if (!before || !after) throw new CommandProblem("no_such_project", "id");
    const was = before, is = after;
    remember({ projectId: projectId(id), title: is.title || is.idea.slice(0, 120), undo: async () => { await changeStory(id, (now) => undoneStory(was, is, now)); } });
    return answerOf(is);
}

// ── Making ──────────────────────────────────────────────────────────────────

/** About how long the video is once everything is made: a line may take a little longer than its shot was planned. */
function plannedSec(story: StoryRecord, jobs: readonly StoryJob[], { video }: Models) {
    const animated = new Set(jobs.filter(({ kind }) => kind === "clips").map(({ shot }) => shot.id)), made = new Set(jobs.filter(({ kind }) => kind === "pictures").map(({ shot }) => shot.id));
    return storyShots(story).filter((shot) => !shot.hidden && (shot.clipAssetId || shot.keyframeAssetId || animated.has(shot.id) || made.has(shot.id))).reduce((sum, shot) => {
        if (animated.has(shot.id)) return sum + (video?.durationsSec?.length ? snapDuration(shot.durationSec, video.durationsSec) : shot.durationSec);
        if (shot.clipAssetId) return sum + (shot.clipTrim ? shot.clipTrim.endSec - shot.clipTrim.startSec : shot.clipSec ?? shot.durationSec);
        return sum + Math.max(shot.durationSec, shot.voiceSec ?? shotVoiceLine(shot).length / 12);
    }, 0);
}

const LOOK_MS = 700;
/** Waits for a take's file. Stopped, what is being made for it is stopped too. */
async function takeMade(storyId: string, { takeId, jobId }: TakeStart, signal: AbortSignal): Promise<string> {
    try {
        for (;;) {
            const take = (await readStory(storyId))?.takes.find(({ id }) => id === takeId);
            if (!take || !takeIsRunning(take)) {
                if (take?.status === "succeeded" && take.assetId) return take.assetId;
                throw new Error(`The take ${takeId} ended as ${take?.status ?? "gone"} (${take?.errorCode ?? "no code"})`);
            }
            await pause(LOOK_MS, signal);
        }
    } catch (error) {
        if (signal.aborted) await cloudFetch(`/v1/generations/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }).catch(() => undefined);
        throw error;
    }
}

export async function runStory(id: string, input: AppCommandInput<"run_app_project">, { command, signal, remember }: Work) {
    const doc = await storyOf(id), story = deriveStory(doc, storyFiles()), shots = storyShots(story), title = doc.title || doc.idea.slice(0, 120);
    for (const [index, shot] of (input.ids ?? []).entries()) if (!shots.some((item) => item.id === shot)) throw new CommandProblem("no_such_shot", `ids.${index}`);
    if (await isStoryBusy(id)) throw new CommandProblem("already_running", "id");
    if (!shots.length) throw new CommandProblem("no_shots", "id");
    const { jobs, video } = planStory(story, input.ids, input.make), given = models();
    if (!jobs.length && !video) {
        const wantsClips = input.make?.includes("clips") && shots.some((shot) => !shot.clipAssetId) && !clippableShots(shots).size;
        throw new CommandProblem(wantsClips ? "pictures_first" : "nothing_to_make", "make");
    }
    if (video && !jobs.some(({ kind }) => kind !== "voices") && !shots.some((shot) => !shot.hidden && (shot.clipAssetId || shot.keyframeAssetId))) throw new CommandProblem("pictures_first", "make");
    if (video && !(await checkBrowserRenderSupport(renderSize(story.aspect, RESOLUTION)))) throw new CommandProblem("cant_render_here", "make");
    const credits = { pictures: 0, voices: 0, clips: 0, video: video ? renderCredits(plannedSec(story, jobs, given) * 1.05 + 1) : 0 };
    for (const { kind, shot } of jobs) {
        const price = priceOf(kind, shot, given);
        if (price === null) throw new CommandProblem("no_such_model", shot.id);
        credits[kind] += price;
    }
    const sum = credits.pictures + credits.voices + credits.clips + credits.video, count = jobs.length + (video ? 1 : 0), answer = { id: input.id, title, credits: sum, creditsFor: credits };
    if (input.maxCredits === undefined || sum > input.maxCredits) return { ...answer, status: "needs_ok", toMake: count };

    const before = new Map<string, MadeShot>(shots.map((shot) => [shot.id, { picture: shot.keyframeAssetId, clip: shot.clipAssetId }]));
    const trims = new Map(doc.scenes.flatMap((scene) => scene.shots.map((shot) => [shot.id, shot.clipTrim] as const)));
    startMaking(projectId(id), command.id, count, async (stop, done) => {
        const made = new Map<string, MadeShot>();
        // The newest take is the shot's, but not over one that was picked: what was asked for again is picked too.
        const pick = async (shotId: string, update: { keyframeAssetId?: string; clipAssetId?: string }) => {
            await changeStory(id, (now) => applyShotUpdate(now, shotId, update, storyFiles(), new Date().toISOString()));
        };
        try {
            const complete = await inTurns(jobs, async ({ kind, shot, again }) => {
                const now = storyShots(deriveStory(await storyOf(id), storyFiles())).find((item) => item.id === shot.id);
                // The user may have taken the shot out, or made this themselves meanwhile.
                if (!now || (!again && (kind === "pictures" ? !shotNeedsKeyframe(now) : kind === "voices" ? !shotNeedsVoice(now) : now.clipAssetId || shotClipRunning(now)))) { done(); return; }
                const note = input.note && again ? { note: input.note } : {};
                const start = await whenThereIsRoom(() => (kind === "pictures" ? generateKeyframe(id, shot.id, note, stop) : kind === "voices" ? generateVoiceLine(id, shot.id, undefined, stop) : generateClip(id, shot.id, note, stop)), stop);
                const assetId = await takeMade(id, start, stop);
                if (again && kind !== "voices") {
                    await pick(shot.id, kind === "pictures" ? { keyframeAssetId: assetId } : { clipAssetId: assetId });
                    made.set(shot.id, { ...made.get(shot.id), [kind === "pictures" ? "picture" : "clip"]: assetId });
                }
                done();
            }, stop);
            if (video && complete) {
                const cancel = () => stopRender(id);
                stop.addEventListener("abort", cancel, { once: true });
                try { await takeMade(id, await renderStory(id, { resolution: RESOLUTION }, stop), stop); } finally { stop.removeEventListener("abort", cancel); }
            }
        } finally {
            const changed = new Map([...made].filter(([shotId]) => before.get(shotId)?.picture || before.get(shotId)?.clip));
            if (changed.size) remember({ projectId: projectId(id), title, undo: async () => { await changeStory(id, (now) => withOldTakes(now, before, changed, trims)); } });
        }
    });
    return { ...answer, status: "started", making: count };
}

