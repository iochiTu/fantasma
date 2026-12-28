import { BUILTIN_BGM_IDS, appProjectId, renderCredits, renderSize, type AppCommandInput, type AppMake, type BuiltinBgmId } from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import { checkBrowserRenderSupport } from "@fantasmai/story-render";
import { ensureBuiltinAudioAsset } from "../shorts/audio-library";
import { checkShotReferences, cloudShortModels, generateShotVisual, generateShotVoice, lineCredits, plannedSeconds, renderProjectVideo, shotContinuesPrev, visualCredits, type PipelineProgress } from "../shorts/pipeline";
import { claimShort, noteProgress, shortRun } from "../shorts/runs";
import { scriptProblem, shotLengthFor, shotSeconds } from "../shorts/script";
import { deleteShortProject, makeShortProject, patchShortProject, readShortProject, readShortProjects, saveShortProject, type ShortProject, type ShortProjectShot } from "../shorts/store";
import { createTemplateProject } from "../shorts/templates";
import { fileDurationSec, libraryAsset, whenFilesLoaded } from "../stories/local-store";
import { shapeOf, viewShots } from "./frames";
import { fileSeconds, libraryFile } from "./library";
import { inTurns, makingIn, startMaking, whenThereIsRoom } from "./making";
import { CommandProblem } from "./problem";
import { editShort, missingIn, undoneShort, viewShort, withOldPictures, type ShortFile } from "./short-edits";
import type { Work } from "./work";

/** Assistants working on the Shorts of this browser. What becomes of a Short is worked out in short-edits.ts. */

const projectId = (id: string) => appProjectId("short", id);

async function shortOf(id: string): Promise<ShortProject> {
    await whenFilesLoaded();
    const project = await readShortProject(id);
    if (!project) throw new CommandProblem("no_such_project", "id");
    return project;
}

const file = (id: string) => { const asset = libraryAsset(id); return asset && { durationSec: fileDurationSec(asset) }; };
/** A frame the user has settled on stays the start of what is made again. */
const actionOf = (shot: ShortProjectShot) => (shot.approvedFrame ? "animate" as const : "generate" as const);

function view(project: ShortProject) {
    const models = cloudShortModels(project), running = shortRun(project.id) !== undefined;
    return {
        id: projectId(project.id), kind: "short",
        ...viewShort(project, { file, running, pictureCredits: (shot) => visualCredits(project, shot, actionOf(shot), models), lineCredits: (shot) => lineCredits(project, shot, models.speech) }),
        making: Math.max(makingIn(projectId(project.id)), running ? 1 : 0), seconds: Math.round(plannedSeconds(project) * 10) / 10,
    };
}

export async function listShorts() {
    const projects = await readShortProjects();
    return projects.map((project) => ({ id: projectId(project.id), kind: "short", title: project.title || project.topic || t("workbench:cloud.shorts.defaultTitle"), items: project.shots.length, updatedAt: project.updatedAt, ...(project.renders.length ? { finishedVideos: project.renders.length } : {}) }));
}

/** Whether a Short an assistant made is still as it made it. */
const untouched = (project: ShortProject, made: ShortProject) => !project.renders.length && project.shots.length === made.shots.length && !project.shots.some((shot) => shot.localAssetId || shot.voiceLocalAssetId) && project.title === made.title;

export async function createShort(input: AppCommandInput<"create_app_project">, { remember, locale }: Work) {
    const language = input.contentLocale ?? locale, plain = makeShortProject(language);
    const start = input.template ? createTemplateProject(plain, input.template, (key) => t(`workbench:cloud.shorts.templates.${key}`, { lng: language })) : plain;
    const made = await saveShortProject({ ...start, title: input.title, topic: input.idea ?? "", scriptMode: "manual", ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}) });
    remember({ projectId: projectId(made.id), title: input.title, created: true, undo: async () => {
        const now = await readShortProject(made.id);
        if (now && untouched(now, made)) await deleteShortProject(made.id);
    } });
    return view(made);
}

export const isShortBusy = (id: string) => shortRun(id) !== undefined;
export const readShort = async (id: string) => view(await shortOf(id));

export async function viewShortPictures(id: string, ids: readonly string[] | undefined, signal: AbortSignal) {
    const project = await shortOf(id), video = project.renders.find(({ assetId }) => libraryAsset(assetId));
    return viewShots({
        id: projectId(id), title: project.title || project.topic, shape: shapeOf(project.aspectRatio), video: video && { assetId: video.assetId, shape: shapeOf(video.aspectRatio) },
        shots: project.shots.map((shot) => ({ id: shot.id, text: shot.caption || shot.prompt, assetId: shot.localAssetId, trim: shot.clipTrim })),
    }, ids, signal);
}

const isBuiltin = (music: string): music is BuiltinBgmId => (BUILTIN_BGM_IDS as readonly string[]).includes(music);

export async function changeShort(id: string, { id: _id, ...input }: AppCommandInput<"edit_short">, { signal, remember }: Work) {
    const project = await shortOf(id);
    if (isShortBusy(id)) throw new CommandProblem("already_running", "id");
    if (Object.keys(input).every((key) => key === "mode")) throw new CommandProblem("nothing_to_change");
    const files = new Map<string, ShortFile>();
    const add = async (given: string, field: string, kinds: readonly ("image" | "video" | "audio")[]) => {
        const asset = await libraryFile(given, field, signal, kinds);
        files.set(given, { id: asset.id, kind: asset.kind as ShortFile["kind"], title: asset.title, durationSec: fileSeconds(asset) });
    };
    for (const [index, { file: given }] of (input.shots ?? []).entries()) if (given) await add(given, `shots.${index}.file`, ["image", "video"]);
    for (const [index, person] of (input.people ?? []).entries()) for (const [at, given] of (person.files ?? []).entries()) await add(given, `people.${index}.files.${at}`, ["image"]);
    // The clips a trim is for, to know how long they are.
    for (const edit of input.shots ?? []) {
        const clip = edit.trim && !edit.file ? project.shots.find((shot) => shot.id === edit.id)?.localAssetId : undefined, asset = clip && libraryAsset(clip);
        if (asset && asset.kind === "video") files.set(`file/${asset.id}`, { id: asset.id, kind: "video", title: asset.title, durationSec: fileSeconds(asset) });
    }
    let music: ShortFile | undefined;
    if (input.music && input.music !== "none") {
        if (isBuiltin(input.music)) {
            const title = t(`workbench:cloud.shorts.audioLibrary.bgm_${input.music}`), track = await ensureBuiltinAudioAsset(input.music, title);
            music = { id: track.assetId, kind: "audio", title, durationSec: track.durationSec };
        } else await add(input.music, "music", ["audio"]);
    }
    signal.throwIfAborted();
    let before: ShortProject | undefined;
    // On the Short as it is now: the user may have typed in it meanwhile.
    const after = await patchShortProject(id, (current) => { before = current; return editShort(current, input, { files, music }); });
    if (!before || !after) throw new CommandProblem("no_such_project", "id");
    const old = before;
    remember({ projectId: projectId(id), title: after.title || project.title, undo: async () => { await patchShortProject(id, (now) => undoneShort(old, after, now)); } });
    return view(after);
}

type Job = { id: string; after?: string; shot: ShortProjectShot; again: boolean };

/** What is to be made, and for how much. */
function plan(project: ShortProject, ids: readonly string[] | undefined, make: readonly AppMake[] | undefined) {
    const steps = new Set<AppMake>(make ?? ["pictures", "voices", "clips", "video"]), missing = missingIn(project, { file }), again = new Set(ids);
    const all = !ids || steps.has("video"), wanted = (shot: ShortProjectShot) => steps.has(shot.visualKind === "image" ? "pictures" : "clips");
    const lacks = new Set([...missing.pictures, ...missing.clips].map(({ id }) => id));
    const visuals = project.shots.filter((shot) => wanted(shot) && (again.has(shot.id) || (all && lacks.has(shot.id))));
    const lines = steps.has("voices") ? missing.voices.filter(({ id }) => all || again.has(id)) : [];
    const position = new Map(project.shots.map(({ id }, index) => [id, index]));
    const jobs: Job[] = visuals.map((shot) => ({ id: shot.id, shot, again: again.has(shot.id), ...(shotContinuesPrev(project, shot) ? { after: project.shots[position.get(shot.id)! - 1]!.id } : {}) }));
    return { jobs, lines, video: steps.has("video") };
}

/** The price of joining it: a little more than planned, since clips and lines come out a little longer or shorter than asked for. */
function videoCredits(project: ShortProject, lines: readonly ShortProjectShot[]) {
    const reading = new Set(lines.map(({ id }) => id));
    const longer = { ...project, shots: project.shots.map((shot) => (reading.has(shot.id) && shot.visualKind === "image" ? { ...shot, durationSec: Math.max(shotSeconds(shot), shotLengthFor(shot.caption)) } : shot)) };
    return renderCredits(plannedSeconds(longer) * 1.05 + 1);
}

export async function runShort(id: string, input: AppCommandInput<"run_app_project">, { command, signal, remember }: Work) {
    const project = await shortOf(id);
    for (const [index, shot] of (input.ids ?? []).entries()) if (!project.shots.some((item) => item.id === shot)) throw new CommandProblem("no_such_shot", `ids.${index}`);
    if (isShortBusy(id)) throw new CommandProblem("already_running", "id");
    const { jobs, lines, video } = plan(project, input.ids, input.make), models = cloudShortModels(project);
    if (!project.shots.length) throw new CommandProblem("no_shots", "id");
    if (!jobs.length && !lines.length && !video) throw new CommandProblem("nothing_to_make");
    const problem = scriptProblem(project);
    if (problem) throw new CommandProblem(problem.key === "tooLong" ? "too_long" : "missing", problem.key === "shotEmpty" ? `shots.${problem.number - 1}.shows` : "id");
    if (video && !(await checkBrowserRenderSupport(renderSize(project.aspectRatio, project.resolution)))) throw new CommandProblem("cant_render_here", "make");
    const price = (label: string, credits: number | null) => { if (credits === null) throw new CommandProblem("no_such_model", label); return credits; };
    const visuals = (kind: "image" | "video") => jobs.reduce((sum, { shot }) => sum + (shot.visualKind === kind ? price(shot.id, visualCredits(project, shot, actionOf(shot), models)) : 0), 0), pictures = visuals("image"), clips = visuals("video");
    const voices = lines.reduce((sum, shot) => sum + price(shot.id, lineCredits(project, shot, models.speech)), 0);
    const credits = { pictures, voices, clips, video: video ? videoCredits(project, lines) : 0 }, total = pictures + voices + clips + credits.video;
    const count = jobs.length + lines.length + (video ? 1 : 0), answer = { id: input.id, title: project.title, credits: total, creditsFor: credits };
    if (input.maxCredits === undefined || total > input.maxCredits) return { ...answer, status: "needs_ok", toMake: count };
    await checkShotReferences(project, jobs.map(({ shot }) => shot), "generate").catch((error: unknown) => { console.warn("[assistants] people of a Short", error); throw new CommandProblem("no_such_person", "people"); });
    signal.throwIfAborted();
    const release = claimShort(id, "assistant");
    if (!release) throw new CommandProblem("already_running", "id");
    const onProgress = (state: PipelineProgress) => noteProgress(id, state);
    startMaking(projectId(id), command.id, count, async (stop, done) => {
        const made = new Map<string, string>();
        try {
            // A line is as quick as a picture, so they don't wait for the clips.
            const work = [...lines.map((shot) => ({ id: `${shot.id}:voice`, voice: shot.id })), ...jobs];
            const complete = await inTurns(work, async (job) => {
                if ("voice" in job) await whenThereIsRoom(() => generateShotVoice(id, job.voice, { signal: stop, onProgress }), stop);
                else {
                    const next = await whenThereIsRoom(() => generateShotVisual(id, job.id, { signal: stop, onProgress, action: actionOf(job.shot) }), stop);
                    const assetId = next.shots.find((shot) => shot.id === job.id)?.localAssetId;
                    if (job.again && assetId) made.set(job.id, assetId);
                }
                done();
            }, stop);
            // Without something the user is paying for, the video would have to be made again.
            if (video && complete) await renderProjectVideo(id, { signal: stop, onProgress });
        } finally {
            release();
            if (made.size) remember({ projectId: projectId(id), title: project.title, undo: async () => { await patchShortProject(id, (now) => withOldPictures(now, project.shots, made)); } });
        }
    });
    return { ...answer, status: "started", making: count };
}
