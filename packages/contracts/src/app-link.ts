import { z } from "zod";
import { SPEECH_VOICES } from "./catalog";

/**
 * The link between the user's assistants and their open web app (AGENT_PLATFORM_PLAN.md, part 4). What people make on the canvas
 * lives only in their browser, so an assistant's change is a command: the server keeps it (table `app_commands`), one tab with "Let my
 * assistants use this browser" on claims it, does it and answers. Nothing here deletes a project: that stays with the user.
 */

/** What a tab can be asked to do. The same names as the MCP tools. */
export const APP_COMMAND_TOOLS = ["list_app_projects", "read_app_project", "view_app_project", "create_app_project", "edit_canvas", "run_app_project"] as const;
export type AppCommandTool = (typeof APP_COMMAND_TOOLS)[number];

/** A tab reads the stream's pings and answers within these; hidden tabs run timers once a second at best, some once a minute. */
export const APP_LINK_LIMITS = { projects: 60, files: 60, prompts: 12, edits: 60, itemsPerEdit: 100, textChars: 8000, waitSec: 45, viewItems: 24, generatorCount: 8 } as const;

/** `canvas/<id>`: also the project's address in the web app. */
export const appProjectIdSchema = z.string().regex(/^canvas\/[A-Za-z0-9_-]{1,100}$/);
export const canvasProjectId = (id: string) => `canvas/${id}`;
export const canvasIdOf = (projectId: string) => projectId.slice("canvas/".length);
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

const waitSeconds = z.number().int().min(0).max(APP_LINK_LIMITS.waitSec).optional();

export const appCommandInputs = {
    list_app_projects: z.object({
        what: z.enum(["projects", "files", "prompts"]).default("projects").describe("projects: the canvases in the browser. files: pictures, clips and sounds in its Library. prompts: tried image prompts to learn from (give search)."),
        search: z.string().max(200).optional().describe("Words in the title or prompt."),
    }).strict(),
    read_app_project: z.object({
        id: appProjectIdSchema.describe("From list_app_projects or create_app_project."),
        ids: z.array(itemId).min(1).max(APP_LINK_LIMITS.itemsPerEdit).optional().describe("Only these items, with their full texts and prompts."),
        waitSeconds: waitSeconds.describe(`After run_app_project: wait up to this long (at most ${APP_LINK_LIMITS.waitSec}) for what is being made.`),
    }).strict(),
    view_app_project: z.object({
        id: appProjectIdSchema,
        ids: z.array(itemId).min(1).max(APP_LINK_LIMITS.viewItems).optional().describe("Only these items, larger. Default: the whole canvas."),
    }).strict(),
    create_app_project: z.object({
        kind: z.enum(["canvas"]).default("canvas"),
        title: z.string().trim().min(1).max(120).describe("In the user's language, e.g. \"Mood board: tea house\"."),
    }).strict(),
    edit_canvas: z.object({
        id: appProjectIdSchema,
        edits: z.array(canvasEditSchema).min(1).max(APP_LINK_LIMITS.edits).describe("Done in order, all or none, as one step the user can undo."),
    }).strict(),
    run_app_project: z.object({
        id: appProjectIdSchema,
        ids: z.array(itemId).min(1).max(APP_LINK_LIMITS.itemsPerEdit).optional().describe("Which generators. Default: every one that has made nothing yet."),
        maxCredits: z.number().int().min(0).max(1_000_000).optional().describe("The most the user agreed to for this. Left out, or lower than the price, nothing starts and the answer names the price."),
    }).strict(),
} as const satisfies Record<AppCommandTool, z.ZodTypeAny>;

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
    "stopped_by_user", "user_is_working", "app_failed",
] as const;
export type AppCommandProblem = (typeof APP_COMMAND_PROBLEMS)[number];

const MAX_PICTURE_CHARS = 2_500_000;
export const APP_ANSWER_MAX_BYTES = 3 * 1024 * 1024;
/** POST /v1/app-commands/:id/answer */
export const appAnswerSchema = z.object({
    link: appLinkIdSchema,
    result: z.record(z.unknown()).optional(),
    /** JPEG, base64. */
    picture: z.object({ data: z.string().max(MAX_PICTURE_CHARS).regex(/^[A-Za-z0-9+/]+=*$/), label: z.string().max(500) }).optional(),
    problem: z.object({ issue: z.enum(APP_COMMAND_PROBLEMS), field: z.string().max(100).default("_") }).optional(),
}).strict().refine((answer) => Boolean(answer.result) !== Boolean(answer.problem), { message: "one_of_result_or_problem" });
export type AppAnswer = z.infer<typeof appAnswerSchema>;

/** Generations a tab starts for a command name it, so they count for the assistant's key and its limit (POST /v1/generations). */
export const APP_COMMAND_HEADER = "X-App-Command";

/** The web app's address opens Agents & API at the switch with `?assistants=link`. */
export const ASSISTANTS_PARAM = "assistants";

/** Pages of the web app an assistant may open or name, and nothing else. */
export const APP_PAGES = {
    home: "/", canvases: "/canvas", library: "/assets", shorts: "/shorts", stories: "/extensions/builtin%3Afantasmai-stories", clipping: "/clipping", transcripts: "/transcripts",
    assistants: `/?${ASSISTANTS_PARAM}=link`,
} as const;
export type AppPage = keyof typeof APP_PAGES;

/** The address of a page or project of the web app. */
export function appAddress(webUrl: string, target: { page?: AppPage; project?: string }): string {
    const path = target.project ? `/${appProjectIdSchema.parse(target.project)}` : APP_PAGES[target.page ?? "home"];
    return `${webUrl.replace(/\/+$/, "")}${path}`;
}
