import {
    MAX_WAIT_SEC, RENDER_SECONDS_PER_CREDIT, SERVER_RENDER_CREDIT_MULTIPLIER, SERVER_RENDER_LIMITS, SHOW_FILES_IN_CHAT, agentHandOver, askWhatNext, idempotencyKeySchema, renderPlaceSchema,
    type ApiErrorCode, type Asset, type GenerationJob, type GenerationRequest,
} from "@fantasmai/contracts";
import type { I18n } from "@fantasmai/i18n";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ZodError, z } from "zod";
import { ApiError, errorBody, validationError } from "./errors";
import { logger } from "./log";
import { jobToContract, type Signer } from "./serialize";
import type { Services } from "./services";
import type { JobRow, UserRow } from "./store";

/** What the hosted MCP server's tools share (mcp.ts, mcp-stories.ts, mcp-files.ts). */

export type AgentContext = {
    services: Services;
    user: UserRow;
    apiKeyId?: string;
    sign: Signer;
    i18n: I18n;
    requestId?: string;
    /** The server's own address. */
    address?: string;
};

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type ToolResult = { content: Content[]; structuredContent?: Record<string, unknown>; isError?: boolean; /** For the card in the chat, never read by the assistant. */ _meta?: Record<string, unknown> };

/** What an agent should do about an error, beside the message its user reads. */
const CODE_HINTS: Partial<Record<ApiErrorCode, string>> = {
    INSUFFICIENT_CREDITS: "The account has too few credits, so nothing started. Tell the user the price (estimate_cost) and the balance (get_account). Only they can add credits, in Fantasmai itself (account menu). Cheaper ways: fewer or shorter clips, still images instead of clips, the lowest resolution.",
    API_KEY_LIMIT_REACHED: "This key or connected app has spent the credits its user allowed it. Only they can raise the cap: Fantasmai web app, Assistants.",
    VIDEO_LIMIT_REACHED: "This would cost more than the user agreed to for this video, so nothing started. Ask them for a higher maxCredits, or choose a cheaper version (version \"pictures\" costs the least).",
    MODERATION_BLOCKED: "The safety check refused this. Change what it asks for, or ask the user; don't reword it to get around the check.",
    MODEL_UNAVAILABLE: "No such model, or it is switched off now. Leave modelId out, or take an id from list_models.",
    NOT_FOUND: "This account has nothing with that id. Look it up with list_files, list_stories, get_story or list_generations.",
    IDEMPOTENCY_KEY_REUSED: "This idempotencyKey belongs to an earlier, different request. Use a new one for new work.",
    STORY_CHANGED: "The story was changed at the same moment, perhaps on the user's phone. Read it again with get_story, then repeat.",
    PROJECT_CHANGED: "The long video's clips were changed at the same moment. Read them again with read_app_project, then repeat.",
    ASSET_IN_USE: "An unfinished job uses this file. Wait for it, or stop it with cancel_generation.",
    STORAGE_QUOTA_EXCEEDED: "The account's cloud storage is full. Offer the user to delete files they no longer need (list_files, delete_asset).",
    STORAGE_NEEDS_CREDITS: "The account keeps more than the free amount and has no credits for it. The user can delete files (list_files, delete_asset) or add credits in Fantasmai itself.",
    PROVIDER_FAILED: "The model's provider failed; it isn't your request. Try again, and if it fails again use another model.",
    INTERNAL: "Fantasmai failed; it isn't your request. Check list_generations before repeating a paid call, and repeat it with the same idempotencyKey.",
};

/** Who makes a video that is too large for our server. */
export const LONG_VIDEO_NOTE = `A video of more than ${SERVER_RENDER_LIMITS.maxDurationSec / 60} minutes or ${SERVER_RENDER_LIMITS.clips} clips is joined on the user's computer: by their open web app (Chrome, Edge or Safari) with "Put videos together on this computer" on (Assistants), or by the local Fantasmai app.`;

/** What the issue codes in an error's `fields` mean. */
const ISSUE_HINTS: Record<string, string> = {
    no_such_recipe: "No such recipe or version here. list_account_recipes lists the recipes, and read_account_recipe the versions of one.",
    recipe_changed: "Another edit has been saved. Read the latest recipe, preserve its changes and check conflicts with the user.",
    recipe_restore: "To go back to an earlier version give restoreVersion, edit and summary, without recipe or fromVideoId.",
    recipe_script: "Read the recipe. Write the original script yourself using its steps and the episode inputs, then include script in plan_video. This avoids a paid text draft.",
    recipe_example: "Choose a finished video in this account with get_video, or remove the example link.",
    recipe_local: "This needs files on the user's computer. Use the local agent or ask if an alternative would work for this episode. Only then describe it in recipeAdaptation.",
    recipe_graphics: "Prepare the graphics on a computer and include the clip. Or offer a simpler episode first and describe it in recipeAdaptation only after the user agrees.",
    recipe_footage: "This recipe needs footage. Find the user's clip with list_files or send the uploadVideo link from get_account. Use the chosen clip in the script.",
    recipe_format: "Keep the recipe's reference format. To use a different reference, first make a separate recipe.",
    recipe_format_gone: "The studied format this recipe follows was deleted, and with it the check that episodes don't repeat the original. Tell the user. If they agree, save the recipe without formatId (read the version, then recipe with edit); or study the video again, save_format, and save the recipe with the new formatId.",
    no_such_look: "The user has no saved look with that name: save_brand without anything lists them.",
    look_name_taken: "Another look has that name. Change that one by its name, or give this one another.",
    too_many_looks: "The user has as many looks as fit. Change one of them instead, by its name.",
    recipe_name_taken: "That name is taken. Find it with list_account_recipes before updating, or give the copy a new title.",
    recipe_inputs: "Give inputs under the names the recipe asks for, listed in the error. Take the values from the user's request, and ask only for what they left out.",
    recipe_input_names: "Two inputs of the recipe have the same name. Give each its own.",
    recipe_private: "A recipe is for any episode, so what the error names has to go: write what belongs there instead, such as \"the user's logo\".",
    // What zod calls a value of the wrong kind or size.
    too_small: "It is missing, empty or too small.",
    too_big: "It is too long or too large.",
    invalid_type: "It is missing or of the wrong type.",
    invalid_value: "It isn't one of the allowed values.",
    invalid_format: "It isn't written the way this field needs.",
    unrecognized_keys: "There is no such field; check the names.",
    END_BEFORE_START: "The end has to be after the start.",
    no_renderer: "This isn't about a model: this server can't join videos now. Everything already made is safe in the account. Try again later; or, if the user turns on \"Put videos together on this computer\" (web app, Assistants) and keeps it open, use renderOn \"device\"; or the local agent joins it on their computer for free.",
    story_not_file: "That is a story, not a file. Only the user can delete one: phone app, Stories, open it, Delete story.",
    url_or_data_required: "Give either url or data, not both.",
    unsupported_type: "The file isn't a type this tool takes. The link must lead to the file itself, not to a page about it.",
    too_large: "The file is too large.",
    too_long: "It would be longer than a video may be, or, for a clip of a long video, than 5 minutes.",
    needs_computer: `${LONG_VIDEO_NOTE} None is connected now: ask the user to turn it on or open it, then try again.`,
    unsupported: "The model doesn't offer that value (list_models shows its durationsSec, resolutions, aspectRatios and capabilities). For captions: this server can't burn them in.",
    conflict: "Use referenceAssetIds or firstFrameAssetId, not both.",
    not_found: "No such id in this account.",
    not_video: "It must be a video or an image.",
    not_audio: "It must be an audio file.",
    no_duration: "That video's length is unknown, so it can't be joined.",
    not_for_images: "Images have no startSec or endSec; give durationSec.",
    only_for_images: "durationSec and motion are for images; trim a video with startSec and endSec.",
    no_keyframe: "The shot has no picture to start from: make_story_keyframe first.",
    no_keyframes: "No shot has a picture or a clip yet, so there is nothing to show.",
    no_line: "The shot has no voiceover or dialogue: add one with update_story_shot.",
    empty: "Nothing is left to make: every shot has it, it is being made, or (for clips) the shot has no keyframe yet.",
    locked: "The user marked it as final. Ask them, then send locked: false with the change.",
    not_in_cast: "No character has that name or id. Add them in cast, or fix the name.",
    // Long videos kept in the account (clipping.ts).
    needs_the_app: "That needs the web app with the video in it: leave it out, or ask the user to open the web app.",
    too_many_projects: "The account keeps 200 long videos: the user can delete some in the web app or on the phone.",
    too_much_text: "The account keeps no more text of long videos: the user can delete some in the web app or on the phone.",
    // From the user's open web app (app-link.ts).
    no_such_project: "The user's browser has no project with that id; it may be in another browser. list_app_projects shows what is there.",
    no_such_item: "Nothing on the canvas has that id. read_app_project shows the ids; one of your own works only later in the same call.",
    no_such_file: "The web app couldn't get that file. Take an a_… id from list_files or a file/… id from list_app_projects with what \"files\".",
    no_such_model: "The web app has no such model for this. Leave modelId out, or take an id from list_models.",
    missing: "This edit can't be done without it.",
    not_a_generator: "That item can't generate: it is a text, a group or a file. Write texts yourself; for a picture, clip or sound use add_generator.",
    cant_change: "Only text items have a text. For a picture, clip or sound change its prompt.",
    group_needs_two: "A group needs at least two items that aren't groups themselves.",
    cant_connect: "Those two can't be connected: to has to be a picture, clip or sound item that generates, and from a different item.",
    already_running: "It is being made now. Wait with read_app_project and waitSeconds.",
    nothing_to_make: "Everything asked for is made. To make something again, name it in ids.",
    name_taken: "Two new items have the same id, or one has the id of an item that is there. Choose another.",
    stopped_by_user: "The user pressed Stop in the web app. Don't try again by yourself: say what is done and what isn't, and ask how to go on.",
    user_is_working: "The user is in the middle of something else in the web app, so the canvas wasn't opened and nothing was started. Ask them to open it (the bar at the bottom offers it), then repeat this call.",
    app_failed: "The web app couldn't do it. Read the project again and try once more; if it fails again, tell the user.",
    own_video_only: "Only the user's own video has a sound to keep: give the shot one with file.",
    no_such_clip: "No clip has that id (read_app_project lists them). A new one needs startSec, endSec and title, without an id. For shows, make the clip first and change it in a second call.",
    no_such_line: "The transcript has no line with that number: take it from the start of a line in read_app_project.",
    no_such_person: "Nobody here has that name, or a shot names someone as [@Name] who isn't in people.",
    nothing_to_change: "The call changes nothing: give at least one field to change.",
    no_picture_yet: "Nothing here has a picture yet: run_app_project makes them.",
    nothing_to_see: "There is no finished video yet: run_app_project joins it.",
    file_needed: "It starts from a long video. list_app_projects with what \"files\" shows what is in the web app's Library. If it isn't there, ask the user to add it (Library, or Tools, Clips from a long video, in the web app), then try again.",
    file_not_here: "The long video itself isn't in the web app any more. Ask the user to choose it again on its page (the link), then repeat this.",
    too_short: "It is shorter than a second.",
    no_two_people: "Two people weren't found in the picture there. view_app_project shows what is.",
    cant_listen: "This browser couldn't write down what is said. Ask the user to try it in Chrome or Edge, or to add a shorter file.",
    cant_render_here: "This browser can't join videos. Ask the user to open the web app in Chrome, Edge or Safari on a computer.",
    pictures_first: "Clips and the video start from the shots' pictures: make \"pictures\" first, or in the same call.",
    story_changed: "The user changed the story at the same moment. Read it again, then repeat the change.",
    invalid: "The web app doesn't take that value here. Read the project again and check the field.",
    in_the_browser: "That story is in the user's browser (its id starts with \"story/\"): run_app_project makes everything for it, view_app_project shows it. This tool is for stories of the account.",
    over_max_credits: "This would cost more than the maxCredits of the call it belongs to.",
    cant_draw: "This server can't draw words into pictures now. A cover can also be made in the web app (Shorts, Cover), or by the Fantasmai app on the user's computer (save_local_image).",
    not_an_image: "It must be an image.",
    opening_shows_file: "Shot 1 shows a file of the user, so other openings can only change what is said: leave their description out.",
    opening_too_late: "It was started with another opening. To compare finished versions: change_video with copy true and the other opening's words in shot 1.",
    no_such_opening: "It has no opening with that number: get_video lists them until it is started.",
    no_such_video: "No video has that id: get_video without an id lists the latest. For a story made another way, give previousStoryId.",
    empty_opening: "An opening needs something else to say or show.",
    used_twice: "Two of them have the same id. Give each its own, or leave the ids out and use names.",
    not_in_locations: "No place has that name or id. Add it in locations, or fix the name.",
    would_remove_made_shots: "These shots already have pictures, voices or clips. Name them (by id) to keep them, or pass removeMadeShots: true if the user agrees.",
    has_made_shots: "This would replace scenes whose shots already have pictures, voices or clips. Use save_story_script or update_story_shot to change parts, or pass replaceMadeShots: true if the user agrees.",
    only_for_characters: "Places have no voice.",
    no_clip: "The shot has no clip to trim.",
    past_end: "That is after the end of the video or clip, or too close to it: check how long it is.",
    required: "This is required here.",
    limit_required: "start_video needs maxCredits: the price the user agreed to, or the budget they named. It never spends more.",
    needs_at_least: "The limit is too low for even the cheapest version; the number is what it needs. Ask the user, or make it shorter with change_video.",
    price: "The account has too few credits for it; the number is its price. start_video with version \"pictures\" costs the least; only the user can add credits, in Fantasmai itself (account menu).",
    already_done: "It is finished: get_video gives the file. To change it, change_video first, then start_video.",
    not_written: "Its script isn't written yet, so there is nothing to change: start_video with this id has it written, or plan_video starts another.",
    still_running: "It is being made. Wait with get_video, then change it; or stop_video first (what is made is kept).",
    no_such_format: "This account has no such format: list_formats lists them. A new one comes from studying a video, then save_format.",
    no_such_study: "Nothing was measured under that id: study the video first (study_video in the Fantasmai app on the user's computer, or study_upload), then save_format with the studyId it gives.",
    study_on_computer: "That study is on the user's computer: call save_format of the Fantasmai app there.",
    study_too_long: "The server studies videos up to 5 minutes. study_video, in the Fantasmai app on the user's computer, takes any length.",
    study_unavailable: "This server can't measure videos now. study_video in the Fantasmai app on the user's computer can.",
    not_a_video: "It must be a video that can be read.",
    copied_words: "These words are the original's, in the same order. Say it in new sentences about the user's subject: keep what the line does, not what it says.",
    after_the_end: "That is after the end of the video that was studied.",
    out_of_order: "Each part has to end later than the one before it.",
    too_many_formats: "The account keeps 200 formats: delete some with delete_format, if the user agrees.",
    others_video: "That video was studied as someone else's, so it can't play in the user's own. Have the shot made instead, or use their own files. If it is theirs, study it again with whose \"mine\".",
    others_picture: "That picture comes from a video that was studied as someone else's, so our models can't work from it. Describe a new picture in words, or use the user's own photos. If the video is theirs, study it again with whose \"mine\".",
    takes_from_original: "A new video may follow how another one is built, not who or what is in it: no real person, known character, song or logo. Invent people and places of the user's own, use Fantasmai's music, and name only their own shop or product.",
    no_shots: "There are no shots. For plan_video, give a script with at least one, or leave script out and it is written from the brief. In the web app, write them first (edit_short, or save_story_script).",
    no_such_shot: "It has no shot with that number or id: get_video with script true, get_story or read_app_project lists them.",
    untranslated: "These shots say something, so a copy in another language needs their line too: give voiceover (or dialogue) for each of them in shots.",
    not_ready_to_join: "Not everything is made yet: get_video says how far it is.",
    video_id: "That is a video from plan_video: use get_video to follow it and stop_video to stop it.",
    LAST_FRAME_NEEDS_FIRST_FRAME: "lastFrameAssetId needs a firstFrameAssetId.",
};

export function errorHint(error: ApiError, maxJobs: number): string | undefined {
    if (error.code === "RATE_LIMITED") return `Too much at once: an account runs ${maxJobs} jobs at a time. Wait for one with get_generation (waitSeconds ${MAX_WAIT_SEC}), then repeat this. For a story, make_story_takes makes every shot and waits by itself.`;
    // Some issues name what they are about after a colon ("not_in_cast: Mia"). They say more than the code does.
    const issues = [...new Set(Object.values(error.fields ?? {}).flat().flatMap((issue) => ISSUE_HINTS[issue.split(":")[0]!] ?? []))];
    return issues.join(" ") || CODE_HINTS[error.code];
}

const text = (value: unknown): Content => ({ type: "text", text: JSON.stringify(value) });

export function ok(result: Record<string, unknown>): ToolResult {
    return { content: [text(result)], structuredContent: result };
}

/** A file as tools show it: what an agent needs to use it or give it to the user. */
export function agentFile({ id, kind, url, width, height, durationSec }: Asset) {
    return { id, kind, url, ...(width && height ? { width, height } : {}), ...(durationSec === undefined ? {} : { durationSec }) };
}

/** A job as agents get it. The API's own names every file it was made from and repeats its prompt in each result. */
export function agentJob({ id, kind, status, modelId, progress, heldCredits, chargedCredits, errorCode, render, results }: GenerationJob) {
    const finished = status !== "queued" && status !== "running";
    return {
        id, kind, status, ...(kind === "render" ? {} : { modelId }),
        // While it runs this is what it may cost; afterwards, what it did.
        ...(finished ? { chargedCredits: chargedCredits ?? 0 } : { heldCredits, ...(progress.total > 1 ? { progress } : {}) }),
        ...(errorCode ? { errorCode } : {}), ...(render ? { render } : {}),
        results: results.map(agentFile),
    };
}
export type AgentJob = ReturnType<typeof agentJob>;

type StoryTarget = { storyId: string; target: string; targetId: string };

/** What a job needs from the agent now, in words. */
export function jobNext(job: GenerationJob, story?: StoryTarget): string | undefined {
    if (job.status === "queued" || job.status === "running") {
        const usual = job.kind === "video" ? "A clip usually takes a few minutes" : job.kind === "render" ? job.render?.on === "device" ? "The user's open web app makes it" : "A render takes about as long as the video, or less" : "It usually takes under a minute";
        return `${usual}. Call get_generation with this id and waitSeconds ${MAX_WAIT_SEC} until status is succeeded, failed or canceled.`;
    }
    if (job.status === "failed") return `${(job.errorCode && CODE_HINTS[job.errorCode]) ?? "It failed."} What didn't succeed wasn't charged.`;
    if (job.status === "canceled") return undefined;
    if (job.kind === "render" && job.render?.on === "device") return `The video is on the user's computer, in the web app's Library. The link opens the Library there, in the browser that made it: say so, and ${agentHandOver("hosted")}`;
    if (story?.target === "character" || story?.target === "location") {
        return `Look at it with view_files. If it is right, pick it: update_story_cast with kind "${story.target}", id "${story.targetId}" and refAssetIds ["${job.results[0]?.id}"] (add ids already in the list that you want to keep). Until then no shot follows it.`;
    }
    if (story && job.kind !== "render") return `${job.kind === "audio" ? "" : "Look at it with view_files. "}The shot uses it now; get_story says what comes next.`;
    if (job.kind === "render" && story?.target !== "animatic") return `Look at it with view_files and fix what is wrong. Then ${agentHandOver("hosted")} results[].url is the file itself, but that address runs out; link doesn't.`;
    const see = job.kind === "image" ? "Look at it with view_files before building on it. " : job.kind !== "audio" ? "Check it with view_files. " : "";
    return `${see}Use results[].id in other tools; results[].url downloads the file (it runs out, list_files gives a new one). If this is what the user asked for, not a step on the way, let them see it: give them link, its page in Fantasmai.${SHOW_FILES_IN_CHAT} ${askWhatNext("hosted")}`;
}

export type Tools = AgentContext & {
    server: McpServer;
    /** Runs a tool body; API errors come back to the agent as a code, a message in the user's language and a hint of what to do. */
    run(body: () => Promise<Record<string, unknown>>): Promise<ToolResult>;
    /** The same for a tool whose answer a card shows (video-card.ts): `card` is only for the card. */
    runForCard(body: () => Promise<{ result: Record<string, unknown>; card: Record<string, unknown> }>): Promise<ToolResult>;
    runWithImages(body: () => Promise<{ result: Record<string, unknown>; images: { data: string; mimeType: string; label: string }[]; /** There will be pictures, later. */ waiting?: boolean }>): Promise<ToolResult>;
    /** A job as agents get it, with the page that shows it to the user and what to do next. */
    jobResult(job: JobRow): Promise<{ job: AgentJob; link?: string; next?: string }>;
    start(request: GenerationRequest, key?: string): Promise<Record<string, unknown>>;
};

export function toolsFor(context: AgentContext, server: McpServer): Tools {
    const { services, user, apiKeyId, sign, i18n, requestId } = context;
    const guard = async (body: () => Promise<ToolResult>): Promise<ToolResult> => {
        try {
            return await body();
        } catch (error) {
            const known = error instanceof ApiError ? error : error instanceof ZodError ? validationError(error) : null;
            if (!known) logger.error("[api] MCP tool failed", { requestId, error });
            const apiError = known ?? new ApiError("INTERNAL");
            const hint = errorHint(apiError, services.config.maxActiveJobsPerUser);
            return { isError: true, content: [text({ ...errorBody(apiError, i18n), ...(hint ? { hint } : {}) })] };
        }
    };
    const jobResult = async (row: JobRow) => {
        const job = await jobToContract(services.store, row, sign);
        const story = job.status === "succeeded" ? await services.store.storyTargetOfJob(row.id) : undefined, next = jobNext(job, story);
        const onDevice = job.status === "succeeded" && job.kind === "render" && job.render?.on === "device";
        const link = job.status === "failed" || job.status === "canceled" ? undefined
            : onDevice ? services.appLink.address({ page: "library" }) : services.appLink.made(story && story.target !== "animatic" ? story.storyId : job.id);
        return { job: agentJob(job), ...(link ? { link } : {}), ...(next ? { next } : {}) };
    };
    return {
        ...context, server, jobResult,
        run: (body) => guard(async () => ok(await body())),
        runForCard: (body) => guard(async () => { const { result, card } = await body(); return { ...ok(result), _meta: { "fantasmai/card": card } }; }),
        runWithImages: (body) => guard(async () => {
            const { result, images, waiting } = await body();
            // Only as content: a client that reads structuredContent instead would drop the pictures.
            // Nothing to see is a failure, or an assistant goes on as if it had looked.
            return { ...(images.length || waiting ? {} : { isError: true }), content: [text(result), ...images.flatMap(({ label, ...image }): Content[] => [{ type: "text", text: label }, { type: "image", ...image }])] };
        }),
        async start(request, key) {
            const { job, existing } = await services.jobs.create(user, request, { apiKeyId, idempotencyKey: key });
            return { ...await jobResult(job), ...(existing ? { existing: true } : {}) };
        },
    };
}

// ── Inputs and annotations several tools share ───────────────────────────────

export const assetId = z.string().min(1).max(100);
// The same key rules as the REST API's Idempotency-Key header (printable ASCII, up to 255 characters).
export const idempotencyKey = idempotencyKeySchema.optional()
    .describe("Any string that is new for each piece of work, e.g. a UUID. Repeating a call with the same one returns the first job instead of paying again, so always send it.");
export const renderOn = renderPlaceSchema.optional().describe("Where it is made. \"auto\" (default): the user's open web app if they turned that on, else the server. "
    + "\"server\": when you need a download link. \"device\": only the user's web app, waiting up to 2 hours for them to open it.");
export const RENDER_PRICE = `Costs ${SERVER_RENDER_CREDIT_MULTIPLIER} credits per started ${RENDER_SECONDS_PER_CREDIT} s of video on the server, 1 when the user's web app makes it.`;
export const DEVICE_NOTE = "If render.on is \"device\", the finished video is only on the user's computer (the Library in the web app): results stays empty.";

/** For tools' `annotations`: what a call can do, so clients know when to ask their user. */
export const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Starts a paid job; with its idempotencyKey a repeat changes nothing. */
export const STARTS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
export const CHANGES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
/** Fetches a link the agent gives. */
export const FETCHES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
