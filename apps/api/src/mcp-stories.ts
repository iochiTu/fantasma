import { isAppStoryId, SHEET_TARGETS, STORY_BATCH_KINDS, STORY_LIMITS, aspectRatioSchema, clippableShots, storyRenderWarnings, storyShots, type StoryRecord } from "@fantasmai/contracts";
import { z } from "zod";
import { ApiError } from "./errors";
import { ADDS, CHANGES, DEVICE_NOTE, READS, RENDER_PRICE, STARTS, idempotencyKey, renderOn, type Tools } from "./mcp-common";
import { attachStoryCovers } from "./serialize";
import { storyBatchToContract, type StoryBatchRow } from "./store";
import { storyCastInput, storyScriptInput, storySettingsInput, storyShotInput } from "./story-edits";
import { AppNotThere, AppStories } from "./app-stories";
import { viewChange, viewStory } from "./story-view";

const storyId = z.string().min(1).max(110).describe("The story's id, from create_story or list_stories.");
/** The free story tools also work on stories of the user's browser. */
const anyStoryId = z.string().min(1).max(110).describe("The story's id, from create_story or list_stories; or \"story/…\" from list_app_projects, a story in the user's open web app.");
const shotId = z.string().min(1).max(100).describe("The shot's id, from get_story.");
const note = z.string().max(STORY_LIMITS.noteChars).optional().describe("Extra direction for this one try, e.g. \"closer, warmer light\".");
const resolution = z.enum(["720p", "1080p"]).optional().describe("Default 720p.");
const imageModel = z.string().optional().describe("An image model id from list_models. Default: the best one that takes reference images.");
const videoModel = z.string().optional().describe("A video model id from list_models that starts from a first frame. Default: the fast one.");
const isMade = (story: StoryRecord, sceneId?: string) => story.scenes.some((scene) => (!sceneId || scene.id === sceneId)
    && scene.shots.some((shot) => shot.keyframeAssetId || shot.voiceAssetId || shot.clipAssetId || shot.takes.length || shot.voiceTakes.length || shot.clipTakes.length));

/** A batch as agents follow it, with what to do next and, given its story, the files it made. */
export function batchResult(row: StoryBatchRow, story?: StoryRecord) {
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...batch } = storyBatchToContract(row);
    const made = story ? storyShots(story).filter((shot) => row.completedShotIds.includes(shot.id)).flatMap((shot) => {
        const assetId = batch.kind === "keyframe" ? shot.keyframeAssetId : batch.kind === "voice" ? shot.voiceAssetId : shot.clipAssetId;
        const seconds = batch.kind === "voice" ? shot.voiceSec : batch.kind === "clip" ? shot.clipSec : undefined;
        return assetId ? [{ shotId: shot.id, assetId, ...(seconds ? { durationSec: seconds } : {}) }] : [];
    }) : [];
    const next = batch.status === "running" ? `Call get_generation with id "${batch.id}" and waitSeconds 50 until status isn't "running". You can do other work meanwhile.`
        : batch.status === "canceled" ? undefined
            : `${batch.failed || batch.errorCode ? "Not everything was made (what failed wasn't charged): get_story shows which shots, and calling make_story_takes again makes only what is missing. " : ""}${batch.kind === "voice" ? "" : "Look at made[].assetId with view_files (four at a time) and make weak ones again. "}Then get_story says what comes next.`;
    return { batch: { ...batch, storyId: row.storyId }, ...(made.length ? { made } : {}), ...(next ? { next } : {}) };
}

/** Stories: writing them, making their pictures, voices and clips, and joining them. */
export function registerStoryTools({ server, run, jobResult, services, user, apiKeyId, sign, i18n }: Tools) {
    const { store, stories, storyEdits } = services;
    const options = (key?: string) => ({ locale: i18n.language, apiKeyId, idempotencyKey: key });
    const credits = (story: StoryRecord) => stories.missingCredits(story);
    const view = (story: StoryRecord) => ({ story: viewStory(story, { credits: credits(story) }) });
    /** After a change to one shot or person: only that, and where the story stands. The whole story again would be mostly what the agent knows. */
    const changed = (story: StoryRecord, what?: Parameters<typeof viewChange>[2]) => viewChange(story, credits(story), what);
    const take = async (result: Promise<{ takeId: string; jobId: string; notContinued?: true }>) => {
        const { jobId, notContinued } = await result;
        const job = await store.getJob(jobId, user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        return { ...await jobResult(job), ...(notContinued ? { warnings: ["This shot should go on from the one before, but that one has no clip yet or its last frame can't be read, so it starts from its own keyframe."] } : {}) };
    };
    const joined = async (result: Promise<{ story: StoryRecord; takeId: string; jobId: string }>, options: { clips: boolean }) => {
        const warnings = storyRenderWarnings((await result).story, options);
        return { ...await take(result), ...(warnings.length ? { warnings } : {}) };
    };

    /** Does something with a story of the user's open web app; without the web app, the answer is the link to it. */
    const inApp = async (id: string, work: (story: AppStories) => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> => {
        const story = new AppStories({ appLink: services.appLink, catalog: services.catalog, userId: user.id, apiKeyId });
        try {
            const result = await work(story);
            return { ...result, link: services.appLink.address({ project: id }, story.answered.origin) };
        } catch (error) {
            if (error instanceof AppNotThere) return error.reply;
            throw error;
        }
    };
    /** These work with the account's own stories. */
    const ofAccount = (id: string) => { if (isAppStoryId(id)) throw new ApiError("VALIDATION_FAILED", { storyId: ["in_the_browser"] }); };

    // ── Writing ──

    server.registerTool("create_story", {
        title: "Create story",
        description: `Starts an empty story (at least ${STORY_LIMITS.minTargetSec} s) to work on step by step yourself, with full control over every take. For a finished video use plan_video instead: it writes, prices and makes the same kind of story by itself. Vertical 9:16 unless told otherwise. For the next episode give previousStoryId, which keeps the cast, places and style. Free; the result says what to do next.`,
        inputSchema: {
            idea: z.string().min(1).max(STORY_LIMITS.ideaChars).describe("What it is about: premise, characters, tone, ending."),
            title: z.string().max(STORY_LIMITS.titleChars).optional(),
            aspectRatio: aspectRatioSchema.optional().describe("Default 9:16 (TikTok, Reels, Shorts), or the previous episode's."),
            targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).optional().describe("Planned length in seconds. Default 180; 60-90 suits short dramas."),
            contentLocale: z.string().min(2).max(35).optional().describe("BCP-47 language of the script and voices, e.g. \"es\". Default: the account's language."),
            stylePreset: z.string().max(40).optional().describe("The overall look, e.g. \"cinematic\", \"anime\", \"3d animation\", \"documentary\". update_story sets it in more detail."),
            previousStoryId: z.string().min(1).max(100).optional().describe("The episode before this one."),
        },
        annotations: ADDS,
    }, ({ stylePreset, aspectRatio: aspect, ...input }) => run(async () => view(await stories.create(user, {
        ...input,
        ...(aspect !== undefined || !input.previousStoryId ? { aspect: aspect ?? "9:16" } : {}),
        ...(stylePreset ? { style: { preset: stylePreset } } : {}),
    }, { locale: i18n.language }))));

    server.registerTool("save_story_script", {
        title: "Write or change a story's script",
        description: "Saves a script you wrote yourself: title, logline, characters, places, and scenes with their shots. Free, and usually better than draft_story_script because you know what the user wants. Also use it to add, reorder or remove scenes and shots: name existing ones by id and they keep their pictures, voices and clips. "
            + "Good shots: 4-6 s each, one clear action, one speaker, the subject and framing said outright; put spoken words in dialogue or voiceover, never in description. The result has the new ids, and missingCredits: the price of everything still to make. Show the user the script and that price before making anything.",
        inputSchema: { storyId: anyStoryId, ...storyScriptInput },
        annotations: CHANGES,
    }, ({ storyId: id, ...input }) => run(async () => {
        const lengths = storyEdits.shotLengths();
        const rounded = input.scenes.some((scene) => scene.shots?.some((shot) => shot.durationSec !== undefined && !lengths.includes(shot.durationSec)));
        const saved = isAppStoryId(id) ? await inApp(id, async (app) => ({ story: viewStory(await app.edits.saveScript(user, id, input), app.answered) })) : view(await storyEdits.saveScript(user, id, input));
        return { ...saved, ...(rounded ? { note: `Shot lengths were rounded to what the video model makes: ${lengths.join(", ")} s.` } : {}) };
    }));

    const replaceMade = z.boolean().optional().describe("true: also replace shots that already have pictures, voices or clips.");

    server.registerTool("draft_story_script", {
        title: "Have the script drafted",
        description: "A text model writes the title, logline, characters, places and scenes from the story's idea, replacing its scenes. Costs a few credits; save_story_script with your own script is free. Next: draft_story_shots for each scene.",
        inputSchema: { storyId, replaceMadeShots: replaceMade },
        annotations: ADDS,
    }, ({ storyId: id, replaceMadeShots }) => run(async () => {
        ofAccount(id);
        const story = await stories.get(user.id, id);
        if (isMade(story) && !replaceMadeShots) throw new ApiError("VALIDATION_FAILED", { storyId: ["has_made_shots"] });
        const result = await stories.draftScript(user, id, { version: story.version }, options());
        return { ...view(result.story), credits: result.credits };
    }));

    server.registerTool("draft_story_shots", {
        title: "Have a scene's shots drafted",
        description: "A text model writes one scene's shots (what they show, camera, length, dialogue, voiceover), replacing the scene's shots. Costs a few credits; writing them yourself with save_story_script is free.",
        inputSchema: {
            storyId, sceneId: z.string().min(1).max(100).describe("The scene's id, from get_story."),
            note: note.describe("What the shots should do, e.g. \"more close-ups, end on the letter\"."), videoModelId: videoModel, replaceMadeShots: replaceMade,
        },
        annotations: ADDS,
    }, ({ storyId: id, sceneId, note: direction, videoModelId, replaceMadeShots }) => run(async () => {
        ofAccount(id);
        const story = await stories.get(user.id, id);
        if (isMade(story, sceneId) && !replaceMadeShots) throw new ApiError("VALIDATION_FAILED", { sceneId: ["has_made_shots"] });
        const result = await stories.draftSceneShots(user, id, sceneId, { version: story.version, note: direction, videoModelId }, options());
        return { ...view(result.story), credits: result.credits };
    }));

    server.registerTool("update_story", {
        title: "Change a story's look, voice, music or captions",
        description: "Changes a story's settings: title, language, visual style (preset, palette, lighting, lens, what to avoid, reference images), narrator's voice, music, and caption look. Only the fields you give change. Set the look before making keyframes: pictures already made don't change. Free.",
        inputSchema: { storyId: anyStoryId, ...storySettingsInput },
        annotations: { ...CHANGES, destructiveHint: false },
    }, ({ storyId: id, ...input }) => run(async () => isAppStoryId(id)
        ? inApp(id, async (app) => viewChange(await app.edits.updateSettings(user, id, input), app.answered.credits)) : changed(await storyEdits.updateSettings(user, id, input))));

    server.registerTool("update_story_cast", {
        title: "Change a character or place",
        description: "Adds, changes or removes one character or place: its name, look, voice and reference images. Use it to pick a finished sheet (put its asset id in refAssetIds): until then shots don't follow the sheet, and the person looks different in every shot. Reference images can also be the user's own photos (upload_image). Only the fields you give change. Free.",
        inputSchema: { storyId: anyStoryId, ...storyCastInput },
        annotations: CHANGES,
    }, ({ storyId: id, ...input }) => run(async () => {
        const what: Parameters<typeof viewChange>[2] = { person: (item) => !input.remove && (input.id ? item.id === input.id : item.name.trim().toLowerCase() === input.name?.trim().toLowerCase()) };
        return isAppStoryId(id) ? inApp(id, async (app) => viewChange(await app.edits.updateCast(user, id, input), app.answered.credits, what)) : changed(await storyEdits.updateCast(user, id, input), what);
    }));

    server.registerTool("update_story_shot", {
        title: "Change a shot",
        description: "Changes one shot: what it shows, camera, length, characters, dialogue, voiceover, how it joins the shot before, which keyframe or clip it uses (another take, or any file of the account), which part of its clip plays, and whether it is in the video. Only the fields you give change. After changing a spoken line, its voice line has to be made again; after changing what it shows, make a new keyframe and then a new clip. Free.",
        inputSchema: { storyId: anyStoryId, shotId, ...storyShotInput },
        annotations: CHANGES,
    }, ({ storyId: id, shotId: shot, ...input }) => run(async () => isAppStoryId(id)
        ? inApp(id, async (app) => viewChange(await app.edits.updateShot(user, id, shot, input), app.answered.credits, { shotId: shot })) : changed(await storyEdits.updateShot(user, id, shot, input), { shotId: shot })));

    // ── Reading ──

    server.registerTool("list_stories", {
        title: "List stories",
        description: "The user's stories, last changed first: id, title, idea, shape, how many scenes and shots, length and a cover. Includes stories made in the phone app. Free.",
        inputSchema: {
            query: z.string().max(200).optional().describe("Only stories whose title or idea contains this."),
            limit: z.number().int().min(1).max(50).optional().describe("Default 20."),
        },
        annotations: READS,
    }, ({ query, limit }) => run(async () => ({
        stories: (await attachStoryCovers(store, user.id, await stories.list(user.id, limit ?? 20, undefined, query?.trim() || undefined), sign)).map((story) => ({
            id: story.id, title: story.title, idea: story.idea.length > 200 ? `${story.idea.slice(0, 199)}…` : story.idea, aspectRatio: story.aspect,
            scenes: story.sceneCount, shots: story.shotCount, plannedSec: story.durationSec,
            ...(story.coverAssetId ? { coverAssetId: story.coverAssetId } : {}), updatedAt: story.updatedAt,
        })),
    })));

    server.registerTool("get_story", {
        title: "Read a story",
        description: "A whole story: style, characters, places, and scenes with their shots, each with the asset ids of its keyframe, voice line and clip, what is being made or failed, how many of each are missing and what they cost, and what to do next. For links use list_files, to see pictures view_files. Free.",
        inputSchema: {
            id: anyStoryId,
            sceneId: z.string().min(1).max(100).optional().describe("Show only this scene's shots (for long stories)."),
            takes: z.boolean().optional().describe("true: also list each shot's other keyframes and clips, to pick one with update_story_shot."),
        },
        annotations: READS,
    }, ({ id, sceneId, takes }) => run(async () => {
        if (isAppStoryId(id)) return inApp(id, async (app) => { const story = await app.read(id); return { story: viewStory(story, { credits: app.answered.credits, sceneId, takes }) }; });
        const story = await stories.get(user.id, id);
        if (sceneId && !story.scenes.some((scene) => scene.id === sceneId)) throw new ApiError("VALIDATION_FAILED", { sceneId: ["not_found"] });
        return { story: viewStory(story, { credits: credits(story), sceneId, takes }), link: services.appLink.made(id) };
    }));

    // ── Making ──

    server.registerTool("make_story_sheet", {
        title: "Draw a character or place sheet",
        description: "Draws a reference sheet of one character (seen from three sides) or place, from its description, the story's style and the images already in its refAssetIds, so it looks the same in every shot. A photo of the person, or a picture from an earlier short, goes in refAssetIds first (update_story_cast): the sheet then follows it. Costs one image. When the job is done, look at it with view_files and put its asset id in refAssetIds with update_story_cast: that is what makes shots follow it. Make sheets before keyframes.",
        inputSchema: {
            storyId, target: z.enum(SHEET_TARGETS), targetId: z.string().min(1).max(100).describe("The character's or place's id, from get_story."), modelId: imageModel, note, idempotencyKey,
        },
        annotations: STARTS,
    }, ({ storyId: id, idempotencyKey: key, ...input }) => run(() => (ofAccount(id), take(stories.generateSheet(user, id, input, options(key))))));

    server.registerTool("make_story_takes", {
        title: "Make all missing keyframes, voice lines or clips",
        description: "Makes what is still missing across the story in one go: kind \"keyframe\" (each shot's still), \"voice\" (each spoken line read aloud) or \"clip\" (each still brought to life). The server starts them as others finish, so there is nothing to pace, and calling it again makes only what is missing. Order: keyframes, then voice lines, then clips, which need keyframes and cost the most. "
            + "First call it with estimateOnly: true, tell the user the price, and go on when they agree. Then follow batch.id with get_generation. A shot that will play a local or uploaded video needs neither keyframe nor clip: leave it out with shotIds.",
        inputSchema: {
            storyId, kind: z.enum(STORY_BATCH_KINDS),
            sceneId: z.string().min(1).max(100).optional().describe("Only this scene's shots."),
            shotIds: z.array(z.string().min(1).max(100)).max(STORY_LIMITS.maxShots).optional().describe("Only these shots. Default: every shot that still needs it."),
            modelId: z.string().optional().describe("An image or video model id from list_models. Default: the story's."),
            estimateOnly: z.boolean().optional().describe("true: only say what would be made and its price in credits. Also prices clips before their keyframes exist."),
        },
        annotations: STARTS,
    }, ({ storyId: id, estimateOnly, sceneId, ...given }) => run(async () => {
        ofAccount(id);
        const story = await stories.get(user.id, id);
        const scene = story.scenes.find((item) => item.id === sceneId);
        if (sceneId && !scene?.shots.length) throw new ApiError("VALIDATION_FAILED", { sceneId: [scene ? "empty" : "not_found"] });
        const input = { ...given, shotIds: scene ? scene.shots.map((shot) => shot.id).filter((shot) => !given.shotIds || given.shotIds.includes(shot)) : given.shotIds };
        if (!estimateOnly && !input.shotIds) {
            const running = story.batches.find((batch) => batch.status === "running" && batch.kind === input.kind);
            const row = running && await store.getStoryBatch(user.id, running.id);
            if (row) return { ...batchResult(row), link: services.appLink.made(id), existing: true };
        }
        const { shotIds, modelId, credits } = await stories.planBatch(user, id, input, { ahead: estimateOnly });
        if (estimateOnly) {
            const ready = clippableShots(storyShots(story));
            const waiting = input.kind === "clip" ? shotIds.filter((shot) => !ready.has(shot)).length : 0;
            return {
                kind: input.kind, count: shotIds.length, shotIds, modelId, credits, balance: await store.balance(user.id),
                ...(shotIds.length ? {} : { next: "Nothing of this kind is missing." }), ...(waiting ? { note: `${waiting} of these ${waiting === 1 ? "needs its" : "need their"} keyframe before the clip can be made.` } : {}),
            };
        }
        const { batch } = await stories.startBatch(user, id, { ...input, notify: false }, options());
        return { ...batchResult((await store.getStoryBatch(user.id, batch.id))!), link: services.appLink.made(id), estimatedCredits: credits };
    }));

    server.registerTool("make_story_keyframe", {
        title: "Draw one shot's keyframe",
        description: "Draws one shot's still from its description, its place, its characters' reference images, its scene's first picture and the story's style: to try again with a note, or after changing the shot. The first picture of a scene follows no other, so to change a scene's look redo that one, then the rest. The newest one is used (update_story_shot picks another), and a clip made from an older one is dropped. Costs one image. For all missing ones use make_story_takes.",
        inputSchema: { storyId, shotId, modelId: imageModel, note, idempotencyKey },
        annotations: STARTS,
    }, ({ storyId: id, shotId: shot, idempotencyKey: key, ...input }) => run(() => (ofAccount(id), take(stories.generateKeyframe(user, id, shot, input, options(key))))));

    server.registerTool("make_story_voice_line", {
        title: "Read one shot's line aloud",
        description: "Reads one shot's voiceover and dialogue in the character's or story's voice and language. Costs like generate_speech. For all missing ones use make_story_takes.",
        inputSchema: { storyId, shotId, idempotencyKey },
        annotations: STARTS,
    }, ({ storyId: id, shotId: shot, idempotencyKey: key }) => run(() => (ofAccount(id), take(stories.generateVoiceLine(user, id, shot, options(key))))));

    server.registerTool("make_story_clip", {
        title: "Animate one shot",
        description: "Turns one shot's keyframe into a silent video clip at the shot's length: to try again with a note, or after changing its keyframe. A \"continue\" shot starts from the last frame of the clip before it. Costs like generate_video. For all missing ones use make_story_takes.",
        inputSchema: { storyId, shotId, modelId: videoModel, note, idempotencyKey },
        annotations: STARTS,
    }, ({ storyId: id, shotId: shot, idempotencyKey: key, ...input }) => run(() => (ofAccount(id), take(stories.generateClip(user, id, shot, input, options(key))))));

    server.registerTool("use_story_clip", {
        title: "Use a video in a shot",
        description: "Plays one of the account's videos in a shot instead of an AI clip: the user's footage, a clip made with code (upload_video, or upload_local_file on their computer), or any generated clip. The shot keeps its voice line, caption and transition, and needs no keyframe. Free.",
        inputSchema: {
            storyId, shotId, assetId: z.string().min(1).max(100).describe("The video's asset id."),
            startSec: z.number().nonnegative().optional().describe("Play from here in the video."), endSec: z.number().positive().optional().describe("Play up to here."),
        },
        annotations: { ...CHANGES, destructiveHint: false },
    }, ({ storyId: id, shotId: shot, ...input }) => run(async () => { ofAccount(id); return changed(await stories.useClip(user, id, shot, input), { shotId: shot }); }));

    server.registerTool("render_story_animatic", {
        title: "Render a preview from stills",
        description: `A preview of the story before paying for clips: each keyframe held for its shot with a slow zoom, its voice line, captions and music. Shots without a keyframe are left out. ${RENDER_PRICE} ${DEVICE_NOTE}`,
        inputSchema: { storyId, resolution, renderOn, idempotencyKey },
        annotations: STARTS,
    }, ({ storyId: id, idempotencyKey: key, ...input }) => run(() => (ofAccount(id), joined(stories.renderAnimatic(user, id, input, options(key)), { clips: false }))));

    server.registerTool("render_story", {
        title: "Render the finished story",
        description: `Joins the story into one MP4: each shot's clip (or its slowly zooming still while it has none) with its voice line, captions, transitions and music. ${RENDER_PRICE} Follow it with get_generation, check it with view_files, then give the user its url. ${DEVICE_NOTE}`,
        inputSchema: { storyId, resolution, renderOn, idempotencyKey },
        annotations: STARTS,
    }, ({ storyId: id, idempotencyKey: key, ...input }) => run(() => (ofAccount(id), joined(stories.renderStory(user, id, input, options(key)), { clips: true }))));
}
