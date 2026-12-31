import { z } from "zod";
import { BUILTIN_BGM_IDS } from "./builtin-audio";
import { SPEECH_VOICES, aspectRatioSchema, speechVoiceSchema } from "./catalog";
import { RENDER_RESOLUTIONS } from "./render";
import { SHORT_LIMITS } from "./shorts";
import { clipTrimSchema } from "./story";

/**
 * The link between the user's assistants and their open web app (AGENT_PLATFORM_PLAN.md, part 4). Canvases, Shorts, the
 * web's Stories and clips live only in their browser, so an assistant's change is a command: the server keeps it (table `app_commands`), one tab with "Let my
 * assistants use this browser" on claims it, does it and answers. Nothing here deletes a project: that stays with the user.
 */

/** What a tab can be asked to do. The same names as the MCP tools, but for `change_story`: the story tools' changes (mcp-stories.ts) to a story of the browser. */
export const APP_COMMAND_TOOLS = ["list_app_projects", "read_app_project", "view_app_project", "create_app_project", "edit_canvas", "edit_short", "edit_clips", "change_story", "run_app_project"] as const;
export type AppCommandTool = (typeof APP_COMMAND_TOOLS)[number];

/** A tab reads the stream's pings and answers within these; hidden tabs run timers once a second at best, some once a minute. */
export const APP_LINK_LIMITS = { projects: 60, files: 60, prompts: 12, edits: 60, itemsPerEdit: 100, textChars: 8000, waitSec: 45, viewItems: 24, generatorCount: 8, shots: 60, clips: 60, transcriptChars: 24_000 } as const;

/** `clips`: a long video's words and the short clips made of it (Clipping). */
export const APP_PROJECT_KINDS = ["canvas", "short", "story", "clips"] as const;
export type AppProjectKind = (typeof APP_PROJECT_KINDS)[number];
/** `<kind>/<id>`: a project of the user's browser. */
export const appProjectIdSchema = z.string().regex(/^(canvas|short|story|clips)\/[A-Za-z0-9_-]{1,100}$/);
const projectIdOf = (kind: AppProjectKind) => z.string().regex(new RegExp(`^${kind}/[A-Za-z0-9_-]{1,100}$`));
export const appProjectId = (kind: AppProjectKind, id: string) => `${kind}/${id}`;
export function appProjectOf(projectId: string): { kind: AppProjectKind; id: string } {
    const at = projectId.indexOf("/");
    return { kind: projectId.slice(0, at) as AppProjectKind, id: projectId.slice(at + 1) };
}
/** Whether a story id names one of the browser's stories, not of the account's. */
export const isAppStoryId = (id: string) => id.startsWith("story/");
/** `file/<id>`: a file in the Library of the user's browser. */
export const LIBRARY_FILE = /^file\/[A-Za-z0-9_-]{1,100}$/;

const itemId = z.string().min(1).max(100);
const place = z.number().finite().min(-1_000_000).max(1_000_000);

export const CANVAS_EDITS = ["add_text", "add_file", "add_generator", "change", "connect", "disconnect", "group", "ungroup", "arrange", "remove"] as const;
export const CANVAS_GENERATORS = ["image", "video", "audio"] as const;
export const CANVAS_ARRANGEMENTS = ["row", "column", "grid"] as const;

/** One change. Flat on purpose: some assistants can't read a choice of several shapes. `canvasEditProblem` says what is missing. */
export const canvasEditSchema = z.object({
    do: z.enum(CANVAS_EDITS),
    id: itemId.optional().describe("change: the item. add_…, group: a name of your own for the new item (\"hero\"), to use in later edits of the same call; the answer gives its real id."),
    ids: z.array(itemId).min(1).max(APP_LINK_LIMITS.itemsPerEdit).optional().describe("group, ungroup, arrange, remove: the items."),
    text: z.string().max(APP_LINK_LIMITS.textChars).optional().describe("add_text, change: what a text item says. Plain text: shown as it is, without Markdown."),
    fontSize: z.number().int().min(10).max(96).optional().describe("add_text, change: 14 unless given; about 32 for a title."),
    file: z.string().min(1).max(200).optional().describe("add_file: a file of the account (a_…, from generate_image, upload_image or list_files) or of the web app's own Library (file/…, from list_app_projects)."),
    kind: z.enum(CANVAS_GENERATORS).optional().describe("add_generator: what it will make. Nothing is made or paid for until run_app_project."),
    prompt: z.string().max(4000).optional().describe("add_generator, change: what to make. For audio, the words to read."),
    modelId: z.string().max(100).optional().describe("add_generator, change: a model from list_models. Default: the one the user has chosen."),
    shape: z.string().regex(/^\d{1,2}:\d{1,2}$/).optional().describe("add_generator, change: \"1:1\", \"9:16\", \"16:9\"… The nearest the model offers."),
    count: z.number().int().min(1).max(APP_LINK_LIMITS.generatorCount).optional().describe("add_generator, change: how many versions of one picture, kept in one item. For different pictures side by side, add one generator each."),
    seconds: z.number().int().min(1).max(60).optional().describe("add_generator, change: a clip's length."),
    voice: z.enum(SPEECH_VOICES).optional().describe("add_generator, change: who reads."),
    from: itemId.optional().describe("connect, disconnect: the item that is used (a picture, a text)."),
    to: itemId.optional().describe("connect, disconnect: the generator that uses it, as a reference or as part of its prompt."),
    references: z.array(itemId).max(9).optional().describe("add_generator: items it works from (the same person, product or style). The same as connecting them."),
    name: z.string().max(120).optional().describe("add_…, group, change: the title shown above the item."),
    as: z.enum(CANVAS_ARRANGEMENTS).optional().describe("arrange: how. Default grid."),
    columns: z.number().int().min(1).max(20).optional().describe("arrange as a grid: how many across."),
    x: place.optional().describe("add_…, change, arrange: left edge. Left out, new items go beside what is there."),
    y: place.optional().describe("add_…, change, arrange: top edge."),
    width: z.number().finite().min(40).max(4000).optional().describe("add_text, change: how wide."),
    height: z.number().finite().min(40).max(4000).optional().describe("add_text, change: how high. Leave it out: it follows the text."),
}).strict();
export type CanvasEdit = z.infer<typeof canvasEditSchema>;

const NEEDS: Record<CanvasEdit["do"], readonly (keyof CanvasEdit)[]> = {
    add_text: ["text"], add_file: ["file"], add_generator: ["kind", "prompt"], change: ["id"], connect: ["from", "to"], disconnect: ["from", "to"],
    group: ["ids"], ungroup: ["ids"], arrange: ["ids"], remove: ["ids"],
};

/** The field an edit can't do without. */
export function missingInEdit(edit: CanvasEdit): keyof CanvasEdit | undefined {
    return NEEDS[edit.do].find((field) => edit[field] === undefined || edit[field] === "");
}

// ── Shorts ──────────────────────────────────────────────────────────────────

/** The ready-made Shorts of the web app (shorts/templates.ts). */
export const SHORT_TEMPLATES = ["ad", "faceless", "drama", "news", "animation", "explainer", "realEstate", "presenter"] as const;
/** What a picture in a Short's cast stands for. */
export const SHORT_PERSON_KINDS = ["character", "product", "location", "outfit", "style"] as const;

const captionLooks = z.enum(["off", "viral", "karaoke", "drama", "minimal"]);
const appFile = z.string().max(200).regex(/^(file\/|a_)./, "a file/… id from list_app_projects with what \"files\", or an a_… id from list_files");

export const shortShotEditSchema = z.object({
    id: itemId.optional().describe("An existing shot, to change or keep; {id} alone keeps it as it is. Without it the shot is new."),
    shows: z.string().trim().max(1000).optional().describe("What the picture shows: who, doing what, where, framing, light. The picture or clip is made from it. A made one stays until run_app_project makes the shot again."),
    says: z.string().trim().max(400).optional().describe(`The line read aloud and shown as its caption, best under ${SHORT_LIMITS.captionChars} characters. "" for none. A changed line has to be read again.`),
    seconds: z.number().min(1).max(60).optional().describe("How long it is. Left out, long enough to say its line. An AI clip gets the nearest length its model makes."),
    picture: z.enum(["clip", "still"]).optional().describe("clip: an AI video. still: a picture that slowly moves closer, for a fraction of the credits. Default: as the Short makes its others."),
    file: appFile.optional().describe("Plays the user's own video or picture instead: a file/… id (list_app_projects, what \"files\"), or an a_… id of the account. Also picks another take of the shot (takes in read_app_project)."),
    keepSound: z.boolean().optional().describe("With the user's own video: whether its sound is heard. Default true unless the shot has a line to read."),
    trim: clipTrimSchema.nullable().optional().describe("Play only this part of its clip, in seconds; null plays all of it."),
    continues: z.boolean().optional().describe("true: its clip starts from the last picture of the shot before, for one unbroken action."),
}).strict();
export type ShortShotEdit = z.infer<typeof shortShotEditSchema>;

export const shortPersonEditSchema = z.object({
    name: z.string().trim().min(1).max(60).describe("One with this name is changed, else a new one is added."),
    kind: z.enum(SHORT_PERSON_KINDS).optional().describe("Default character."),
    description: z.string().trim().max(1000).optional().describe("What it looks like."),
    files: z.array(appFile).min(1).max(6).optional().describe("Pictures that show it (file/… or a_…). Needed for a new one."),
    inEveryShot: z.boolean().optional().describe("Default true. false: only in shots whose shows names it as [@Name]."),
    remove: z.boolean().optional(),
}).strict();

const shortInputs = {
    title: z.string().trim().max(120).optional(),
    mode: z.enum(["replace_all", "add_or_change"]).optional().describe("How to read shots. \"add_or_change\" (default): those with an id change in place, new ones go at the end. \"replace_all\": shots is the whole Short in order; shots left out are removed (their files stay in Assets)."),
    shots: z.array(shortShotEditSchema).min(1).max(APP_LINK_LIMITS.shots).optional(),
    removeShots: z.array(itemId).min(1).max(APP_LINK_LIMITS.shots).optional().describe("Shots to take out, by id."),
    pictures: z.enum(["clip", "still"]).optional().describe("How new shots are made unless they say otherwise."),
    aspectRatio: aspectRatioSchema.optional(),
    resolution: z.enum(RENDER_RESOLUTIONS).optional(),
    contentLocale: z.string().min(2).max(35).optional().describe("BCP-47 language its lines are read in."),
    style: z.string().trim().max(300).optional().describe("The look of every picture made from now on, e.g. \"warm film photography, soft window light\"."),
    voiceover: z.boolean().optional().describe("Whether an AI voice reads the lines."),
    voice: speechVoiceSchema.optional().describe("Who reads. Lines read in another voice have to be read again."),
    captions: captionLooks.optional().describe("viral: big popping words in the middle. karaoke and drama: at the bottom, the spoken word lit. minimal: small and still."),
    music: z.string().max(200).regex(new RegExp(`^(${BUILTIN_BGM_IDS.join("|")}|none|(file/|a_).+)$`), `one of ${BUILTIN_BGM_IDS.join(", ")}, none, or a sound of the user's by its file/… or a_… id`).optional().describe(`Built in and free: ${BUILTIN_BGM_IDS.join(", ")}. Or a sound of the user's (file/… or a_…), or "none".`),
    musicVolume: z.number().min(0).max(1).optional(),
    crossfade: z.boolean().optional().describe("Whether shots melt into each other."),
    watermark: z.string().trim().max(60).optional().describe("A small line on the whole video, e.g. \"@teahouse\". \"\" for none."),
    outro: z.object({ title: z.string().trim().max(80), subtitle: z.string().trim().max(120).optional() }).strict().nullable().optional().describe("A closing card. null for none."),
    people: z.array(shortPersonEditSchema).min(1).max(8).optional().describe("People, products or places that must look the same in every shot, by pictures of them."),
};

// ── Clips ───────────────────────────────────────────────────────────────────

export const clipEditSchema = z.object({
    id: itemId.optional().describe("An existing clip, to change. Without it the clip is new and needs startSec, endSec and title."),
    startSec: z.number().nonnegative().optional().describe("About where it starts, in the long video's seconds: the start of its first line."),
    endSec: z.number().positive().optional().describe("About where it ends: the end of its last line. Cuts move to whole sentences."),
    exactTimes: z.boolean().optional().describe("true: cut exactly there."),
    title: z.string().trim().min(1).max(100).optional().describe("A hook of at most about 60 characters, true to what is said, in the video's language. On screen for the first seconds, so don't repeat the first line."),
    why: z.string().trim().max(300).optional().describe("Why people would watch it, in the user's language: they see it beside the clip."),
    cropX: z.number().min(0).max(1).optional().describe("With frame \"fill\": what part of a wide picture stays, 0 its left edge, 1 its right."),
    shows: z.enum(["speaker", "both", "whole"]).optional().describe("With frame \"follow\": whoever speaks, two people one above the other (where two are seen), or the whole picture. For the part at atSec, else the whole clip."),
    atSec: z.number().nonnegative().optional().describe("For shows: a moment of the part to change, in the long video's seconds."),
    remove: z.boolean().optional(),
}).strict();
export type ClipEdit = z.infer<typeof clipEditSchema>;

/** What can be changed without the video itself: in the web app, on the phone and in the account alike. */
export const clippingEditInputs = {
    clips: z.array(clipEditSchema).min(1).max(APP_LINK_LIMITS.clips).optional().describe("The best first."),
    corrections: z.array(z.object({ line: z.number().int().min(0).describe("The line's number in read_app_project."), text: z.string().trim().min(1).max(1000) }).strict()).min(1).max(200).optional()
        .describe("Words the transcript got wrong (names, terms): the captions follow."),
};
const clipsInputs = {
    ...clippingEditInputs,
    look: z.object({
        aspectRatio: aspectRatioSchema.optional().describe("Default 9:16."),
        frame: z.enum(["follow", "fill", "blur", "fit"]).optional().describe("How a wide picture fits: follow whoever speaks, one still crop at cropX, all of it on a blurred copy (slides, screens), or all of it with black bars."),
        twoPeople: z.enum(["turns", "always", "never"]).optional().describe("With frame \"follow\", when two people sit far apart: share the frame while they take turns, in every shot of both, or never."),
        captions: captionLooks.optional(),
        title: z.enum(["auto", "top", "low", "off"]).optional().describe("Where the clip's title is on its first seconds. auto: away from the faces."),
        removePauses: z.boolean().optional().describe("Take out long pauses."),
        resolution: z.enum(RENDER_RESOLUTIONS).optional(),
    }).strict().optional().describe("How every clip looks. Kept as the user's choice in the Clipping page."),
};

/** What run_app_project makes of a Short, a Story or clips. */
export const APP_MAKE = ["pictures", "voices", "clips", "video"] as const;
export type AppMake = (typeof APP_MAKE)[number];

const waitSeconds = z.number().int().min(0).max(APP_LINK_LIMITS.waitSec).optional();

export const appCommandInputs = {
    list_app_projects: z.object({
        what: z.enum(["projects", "files", "prompts"]).default("projects").describe("projects: what is in the browser. files: pictures, clips and sounds in its Library (Assets). prompts: tried image prompts to learn from (give search)."),
        kind: z.enum(APP_PROJECT_KINDS).optional().describe("Only these projects. clips: long videos whose words are written down, with the clips made of them."),
        search: z.string().max(200).optional().describe("Words in the title or prompt."),
    }).strict(),
    read_app_project: z.object({
        id: appProjectIdSchema.describe("From list_app_projects or create_app_project."),
        ids: z.array(itemId).min(1).max(APP_LINK_LIMITS.itemsPerEdit).optional().describe("Canvas: only these items, with their full texts and prompts."),
        fromSec: z.number().nonnegative().optional().describe("Clips: lines of the long video from here (nextFromSec of the last answer)."),
        find: z.string().trim().min(1).max(200).optional().describe("Clips: only lines with these words."),
        waitSeconds: waitSeconds.describe(`While something is being made: wait up to this long (at most ${APP_LINK_LIMITS.waitSec}) for it.`),
    }).strict(),
    view_app_project: z.object({
        id: appProjectIdSchema,
        ids: z.array(itemId).min(1).max(APP_LINK_LIMITS.viewItems).optional().describe("Only these items, shots or clips, larger. For a Short or Story also [\"video\"]: the finished video. Default: all of it."),
    }).strict(),
    create_app_project: z.object({
        kind: z.enum(APP_PROJECT_KINDS).default("canvas"),
        title: z.string().trim().min(1).max(120).describe("In the user's language, e.g. \"Mood board: tea house\"."),
        aspectRatio: aspectRatioSchema.optional().describe("Short, story: default 9:16."),
        contentLocale: z.string().min(2).max(35).optional().describe("Short, story: BCP-47 language of its lines. Clips: the language spoken, if you know it."),
        idea: z.string().trim().max(1000).optional().describe("Short, story: what it is about."),
        template: z.enum(SHORT_TEMPLATES).optional().describe("Short: start from a ready-made one, its shots already written, to rewrite with edit_short. Usually write your own instead."),
        file: appFile.optional().describe("Clips: the long video, a file/… id from list_app_projects with what \"files\". The browser then writes down what is said, for free."),
    }).strict(),
    edit_canvas: z.object({
        id: projectIdOf("canvas"),
        edits: z.array(canvasEditSchema).min(1).max(APP_LINK_LIMITS.edits).describe("Done in order, all or none, as one step the user can undo."),
    }).strict(),
    edit_short: z.object({ id: projectIdOf("short"), ...shortInputs }).strict(),
    edit_clips: z.object({ id: projectIdOf("clips"), ...clipsInputs }).strict(),
    change_story: z.object({
        id: projectIdOf("story"),
        /** The bodies of the API's own routes for a story (PATCH, PUT /script, PATCH /shots/:id), checked by the tab. */
        what: z.enum(["update", "script", "shot"]),
        shotId: itemId.optional(),
        body: z.record(z.unknown()),
        /** The same for every change of one tool call: they are undone together. */
        step: z.string().max(60),
    }).strict(),
    run_app_project: z.object({
        id: appProjectIdSchema,
        ids: z.array(itemId).min(1).max(APP_LINK_LIMITS.itemsPerEdit).optional().describe("Canvas: which generators. Short, story: shots to make again, although they have something. Clips: which clips. Default: everything not made yet."),
        make: z.array(z.enum(APP_MAKE)).min(1).optional().describe("Short, story: only these steps. pictures: stills; voices: lines read aloud; clips: AI videos; video: joins it all. E.g. [\"pictures\"] to look at the stills first. Default: all that is missing, then the video."),
        note: z.string().trim().max(500).optional().describe("Story, with ids: what should be different this time, e.g. \"closer, less plastic skin\"."),
        maxCredits: z.number().int().min(0).max(1_000_000).optional().describe("The most the user agreed to for this. Left out, or lower than the price, nothing starts and the answer names the price."),
    }).strict(),
} as const satisfies Record<AppCommandTool, z.ZodTypeAny>;
export type AppCommandInput<T extends AppCommandTool> = z.infer<(typeof appCommandInputs)[T]>;

export const appCommandIdSchema = z.string().regex(/^ac_[0-9a-f-]{36}$/);
/** One browser (its storage), whichever tab of it answers. */
export const appLinkIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** GET /v1/app-link/events: this browser takes its user's assistants' commands while the stream is open. */
export const appLinkQuerySchema = z.object({ link: appLinkIdSchema });

/** paused: the user pressed Stop. off: they turned the switch off, and the server forgets the browser. used: they are looking at it now. */
export const APP_LINK_STATES = ["on", "used", "paused", "off"] as const;
/** PUT /v1/app-link */
export const appLinkStateSchema = z.object({ link: appLinkIdSchema, state: z.enum(APP_LINK_STATES) }).strict();
export type AppLinkState = z.infer<typeof appLinkStateSchema>["state"];

/** A `command` event, and the answer to POST /v1/app-commands/:id/claim. */
export const appCommandSchema = z.object({
    id: appCommandIdSchema,
    tool: z.enum(APP_COMMAND_TOOLS),
    input: z.record(z.unknown()),
    /** The assistant's key or connected app, by the name the user knows it by. */
    from: z.string(),
    /** How long the tab has to answer. */
    answerWithinSec: z.number(),
});
export type AppCommand = z.infer<typeof appCommandSchema>;
export const appCommandResponseSchema = z.object({ command: appCommandSchema });

/** Why a tab refused, as issue codes the assistant gets a hint for (mcp-common.ts on the server). */
export const APP_COMMAND_PROBLEMS = [
    "no_such_project", "no_such_item", "no_such_file", "no_such_model", "missing", "not_a_generator", "cant_change", "group_needs_two", "cant_connect", "already_running", "nothing_to_make", "name_taken",
    "no_shots", "no_such_shot", "own_video_only", "no_such_clip", "no_such_line", "no_such_person", "not_found", "nothing_to_change", "no_words", "no_picture_yet", "nothing_to_see", "file_needed", "file_not_here", "not_a_video", "too_short", "too_long", "past_end", "no_two_people",
    "cant_listen", "cant_render_here", "pictures_first", "story_changed", "invalid",
    "stopped_by_user", "user_is_working", "app_failed",
] as const;
export type AppCommandProblem = (typeof APP_COMMAND_PROBLEMS)[number];

/** A change that can't be made, as the assistant hears of it: the server adds what to do (ISSUE_HINTS in mcp-common.ts). */
export class CommandProblem extends Error {
    constructor(readonly issue: AppCommandProblem, readonly field = "_") {
        super(`${field}: ${issue}`);
        this.name = "CommandProblem";
    }
}

const MAX_PICTURE_CHARS = 2_500_000;
export const APP_ANSWER_MAX_BYTES = 3 * 1024 * 1024;
/** POST /v1/app-commands/:id/answer */
export const appAnswerSchema = z.object({
    link: appLinkIdSchema,
    result: z.record(z.unknown()).optional(),
    /** JPEG, base64. */
    picture: z.object({ data: z.string().max(MAX_PICTURE_CHARS).regex(/^[A-Za-z0-9+/]+=*$/), label: z.string().max(500) }).optional(),
    problem: z.object({ issue: z.enum(APP_COMMAND_PROBLEMS), field: z.string().max(200).default("_") }).optional(),
}).strict().refine((answer) => Boolean(answer.result) !== Boolean(answer.problem), { message: "one_of_result_or_problem" });
export type AppAnswer = z.infer<typeof appAnswerSchema>;

/** Generations and renders a tab starts for a command name it, so they count for the assistant's key and its limit (POST /v1/generations, /v1/renders/browser). */
export const APP_COMMAND_HEADER = "X-App-Command";

/** The page where assistants are connected, and the place on it with the switches for this browser. */
export const ASSISTANTS_PATH = "/assistants";
export const THIS_BROWSER_HASH = "#this-browser";
/** The address of those switches before that page was there. It still works. */
export const ASSISTANTS_PARAM = "assistants";

/** Pages of the web app an assistant may open or name, and nothing else. */
export const APP_PAGES = {
    home: "/", canvases: "/canvas", library: "/assets", shorts: "/shorts", stories: "/stories", clipping: "/clipping", transcripts: "/transcripts",
    assistants: `${ASSISTANTS_PATH}${THIS_BROWSER_HASH}`,
} as const;
export type AppPage = keyof typeof APP_PAGES;

/** Where a project is in the web app. */
export function appProjectPath(projectId: string): string {
    const { kind, id } = appProjectOf(appProjectIdSchema.parse(projectId));
    return kind === "canvas" ? `/canvas/${id}` : kind === "short" ? `${APP_PAGES.shorts}/${id}` : kind === "clips" ? `${APP_PAGES.clipping}/${id}` : `${APP_PAGES.stories}/${id}`;
}

/** The project an address of the web app shows, if it is one. */
export function projectAt(link: string): string | undefined {
    const [, page, id] = /\/(canvas|shorts|stories|clipping)\/([^/?#]+)$/.exec(link) ?? [], kind = page && ({ canvas: "canvas", shorts: "short", stories: "story", clipping: "clips" } as const)[page];
    const project = appProjectIdSchema.safeParse(`${kind}/${id}`);
    return project.success ? project.data : undefined;
}

/**
 * What was made in the account has a page of its own in the web app: a file (a_…), a job with all its results (job_…), or a story with its
 * finished video (st_…). Unlike a file's own link, the page's address goes on working; only its owner, signed in, sees anything there.
 */
export const MADE_PATH = "/made";
export const madeIdSchema = z.string().regex(/^(a|job|st)_[A-Za-z0-9-]{1,100}$/);

export function madeAddress(webUrl: string, id: string): string {
    return `${webUrl.replace(/\/+$/, "")}${MADE_PATH}/${encodeURIComponent(id)}`;
}

/** The address of a page or project of the web app. */
export function appAddress(webUrl: string, target: { page?: AppPage; project?: string }): string {
    return `${webUrl.replace(/\/+$/, "")}${target.project ? appProjectPath(target.project) : APP_PAGES[target.page ?? "home"]}`;
}
