import { createHash, randomUUID } from "node:crypto";
import {
    BRAND_LIMITS, MAX_PLANS_AT_ONCE, MAX_VIDEO_PHOTOS, ASK_AGAIN_ABOVE_CREDITS, BUILTIN_BGM_IDS, CAPTION_LOOKS, CLOSING_CARD_SEC, PRODUCTION_DEFAULTS, PRODUCTION_JOINS, PRODUCTION_KINDS, PRODUCTION_VERSIONS, RENDER_LIMITS, STORY_LIMITS, VIDEO_TEMPLATES, VIDEO_TEMPLATE_IDS, VIDEO_TEMPLATE_PLANS, aspectRatioSchema,
    brandCaptions, builtinAudioTrack, chooseClips, clipsToMake, continuesFrom, cutText, episodeNote, finishedWarnings, fitsServer, formatLength, formatNote, hasPicture, joiningCredits, lengthForVoice, naturalShotSeconds, pictureToWaitFor, picturesToMake, planFormatInput, plannedLength, productionPrice,
    seasonSchema, sheetsWorthMaking, shotClipCredits, shotVoiceLine, speechVoiceSchema, spokenSeconds, storyClipLengths, storyRenderPlan, storyShots, storyVideoModel, synthesizeBuiltinAudio, takeIsRunning, templateNote, voicesToMake,
    accountRecipeId, recipeNeeds, recipeVersion, type AccountRecipe, type ApiErrorCode, type BuiltinAudioId, type ProductionOpening, type ProductionPlan, type ProductionWait, type ProductionWarning, type Shot, type StoryDraftContext, type StoryRecord, type VideoFormat,
} from "@fantasmai/contracts";
import { z } from "zod";
import type { AssetService } from "./agents";
import type { BrandService, SavedLook } from "./brand";
import type { Catalog } from "./catalog";
import type { Database } from "./db";
import type { DeviceRenderJobs } from "./device-jobs";
import { ApiError } from "./errors";
import type { FormatService } from "./formats";
import { i18nFor, requestLocale } from "./i18n";
import type { JobService } from "./jobs";
import { ProductionStore, type ProductionPart, type ProductionRow, type ProductionState, type ProductionWriting } from "./production-store";
import type { PushService } from "./push";
import type { RecipeService } from "./recipes";
import type { AssetRow, JobRow, Store, UserRow } from "./store";
import type { StoryService } from "./stories";
import { storyCharacterInput, storyLocationInput, type StoryEdits } from "./story-edits";

/**
 * One sentence, one video: a production is a story the server makes from start to finish by itself (AGENT_PLATFORM_PLAN.md, part 2).
 * An assistant plans it, the user agrees to a price, and the job runner then moves it on, step by step, until the video is there,
 * whether or not the chat stays open. It never spends more than its limit: each hold is checked against it (Store.productionAllows).
 * All its state is in the database. A server works on one while it holds its lease, so two servers never make the same part twice.
 */

const id = z.string().trim().min(1).max(100);
const text = (max: number) => z.string().trim().max(max);
const seconds = z.number().finite().nonnegative().max(3600);
/** How long a place's name may be (locationInputSchema). */
const PLACE_NAME_CHARS = 60;

const shotWords = {
    description: text(1000).min(1).describe("What the picture shows: who, doing what, where, framing, light. No spoken words here."),
    camera: text(200).optional().describe("Framing and movement, e.g. \"close-up, slow push in\"."),
    voiceover: text(1000).optional().describe("What the narrator says over it. One short sentence."),
    dialogue: text(1000).optional().describe("What a character says instead, as \"Name: words\". One speaker per shot."),
    characters: z.array(id).max(STORY_LIMITS.maxCast).optional().describe("Who or which product is in the picture, by name from cast."),
    durationSec: z.number().positive().max(30).optional().describe("Leave it out: the shot is then as long as its line. Rounded to a length the video model makes, usually at least 4: for 15 s write 4 shots."),
    transition: z.enum(["cut", "crossfade", "continue"]).optional(),
};
const shotFiles = {
    pictureAssetId: id.optional().describe("Use this image instead of making one: the user's photo, or a picture made before."),
    videoAssetId: id.optional().describe("Play this video instead of making a picture."),
    startSec: seconds.optional().describe("Play videoAssetId from here."),
    endSec: seconds.optional().describe("…to here."),
    videoOnComputer: z.boolean().optional().describe("Only the local Fantasmai app sets this: a file on the user's computer plays here."),
    animate: z.boolean().optional().describe("true: worth an AI clip before others. false: always a still."),
};

const lookInput = z.object({
    preset: text(40).min(1).optional().describe("e.g. \"cinematic\", \"anime\", \"3d animation\", \"documentary\"."),
    palette: text(300).optional(), lighting: text(300).optional(), lens: text(300).optional(),
    avoid: text(300).optional().describe("What pictures must not show."),
    refAssetIds: z.array(id).max(STORY_LIMITS.maxRefAssets).optional().describe("Images whose look every picture follows."),
}).strict();
const openingInput = z.object({
    voiceover: shotWords.voiceover, dialogue: shotWords.dialogue, camera: shotWords.camera, characters: shotWords.characters,
    description: shotWords.description.optional().describe("What it shows, if that is different too."),
}).strict().refine((opening) => opening.voiceover || opening.dialogue || opening.description, "empty_opening");
const captionsInput = z.enum(["off", "viral", "karaoke", "drama", "minimal"]);
const musicInput = z.string().trim().min(1).max(100).describe(`Built-in music (${BUILTIN_BGM_IDS.join(", ")}), an audio asset's id, or "none".`);

export const planVideoInput = {
    brief: text(STORY_LIMITS.ideaChars).min(1).describe("What the user wants, in their words, with every fact it needs (names, prices, dates)."),
    kind: z.enum(PRODUCTION_KINDS).optional().describe("Default \"short\". It sets the length, music, captions and how much moves, unless you say otherwise."),
    targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).optional().describe("Length in seconds. Default: 30 short, 15 ad, 60 drama, 90 documentary."),
    language: z.string().min(2).max(35).optional().describe("BCP-47 language of everything said, e.g. \"es\". Default: the account's."),
    aspectRatio: aspectRatioSchema.optional().describe("Default 9:16; 16:9 for a documentary."),
    script: z.object({
        title: text(STORY_LIMITS.titleChars).min(1).optional(),
        logline: text(STORY_LIMITS.loglineChars).optional(),
        cast: z.array(storyCharacterInput).max(STORY_LIMITS.maxCast).optional().describe("People, animals or products in more than one shot. With refAssetIds (the user's photos) pictures show exactly that; without, one is drawn first so it looks the same everywhere."),
        locations: z.array(storyLocationInput).max(STORY_LIMITS.maxLocations).optional(),
        scenes: z.array(z.object({
            title: text(STORY_LIMITS.titleChars).optional(), location: id.optional().describe("By name. One that isn't in locations is added."),
            shots: z.array(z.object({ ...shotWords, ...shotFiles }).strict()).min(1).max(STORY_LIMITS.maxShotsPerScene),
        }).strict()).min(1).max(STORY_LIMITS.maxScenes).describe("A short is one scene."),
    }).strict().optional().describe("The script you wrote, which is free and usually better. Without it our text model writes one from the brief, for a few credits."),
    openings: z.array(openingInput).min(1).max(4).optional().describe("Other ways to open it, to compare: instead of shot 1, each with its own angle (a twist, a question, the result first). Two make three with the script's own. Free: only the one start_video names is made."),
    look: lookInput.optional(),
    voice: speechVoiceSchema.optional().describe("The narrator's voice."),
    captions: captionsInput.optional(),
    music: musicInput.optional(),
    version: z.enum(PRODUCTION_VERSIONS).optional().describe("How much moves: \"pictures\" (stills that slowly zoom, cheapest), \"some_clips\" (the most important shots are AI clips) or \"all_clips\". Default: by kind."),
    maxCredits: z.number().int().positive().max(1_000_000).optional().describe("The most the user wants to spend, if they said. The plan is made to fit."),
    previousStoryId: id.optional().describe("Next episode: keeps that story's cast, places, look and shape."),
    previousVideoId: id.optional().describe("Next episode of a video from plan_video, best once that one is finished: as previousStoryId, and its kind, length, version and season go on too."),
    season: seasonSchema.optional().describe("A series, planned before its first episode: what happens in each one. It is kept, and get_video of a finished episode says what comes next."),
    episode: z.number().int().positive().max(100).optional().describe("Which episode this is. Default: 1, or the one after previousVideoId."),
    template: z.enum(VIDEO_TEMPLATE_IDS).optional().describe(`A proven order of shots with a look and voice to match: ${VIDEO_TEMPLATE_IDS.map((name) => `${name} (${VIDEO_TEMPLATE_PLANS[name].for})`).join(", ")}. get_guide topic "templates" says what each shot does.`),
    brandName: text(BRAND_LIMITS.nameChars).min(1).optional().describe("Another of the user's saved looks than their usual one, by the name save_brand lists."),
    brand: z.boolean().optional().describe("false: without the look saved with save_brand, which every new video gets by itself. true: also for storyId."),
    formatId: planFormatInput,
    recipeId: accountRecipeId.optional().describe("Use read_account_recipe first. Write a fresh script following its steps. Only supply settings that override the recipe for this episode."),
    recipeVersion: recipeVersion.optional().describe("Pin the exact version you read with recipeId."),
    recipeAdaptation: z.string().trim().min(1).optional().describe("Only for an alternative the user agreed to for this episode. State what replaces a missing technique or source. Never change the stored recipe."),
    inputs: z.record(z.string(), z.string().trim().min(1)).optional().describe("Episode values by recipe input name. Use them in your script."),
    photos: z.array(id).min(1).max(MAX_VIDEO_PHOTOS).optional().describe("The user's photos (image asset ids) of the one product, person or animal it is about, when you give no cast: pictures are drawn after them, so details may differ. Say so."),
    storyId: id.optional().describe("Finish this story instead of starting a new one: only what it still misses is made. An episode of a recipe keeps its recipe, version and inputs."),
};
const planSchema = z.object(planVideoInput).strict();
type PlanRequest = z.infer<typeof planSchema>;
export type PlanVideoInput = z.input<typeof planSchema>;

export const startVideoInput = {
    id: id.describe("The video's id, from plan_video."),
    opening: z.number().int().positive().max(5).optional().describe("Which of the plan's openings to make. Default: 1, the script's own."),
    maxCredits: z.number().int().positive().max(1_000_000).optional().describe("Required for a new plan: the most it may spend, as agreed with the user. The server never passes it. Going on after a stop keeps the old limit; give this to allow that much more from now."),
    version: z.enum(PRODUCTION_VERSIONS).optional().describe("Another version than the plan's, from its versions."),
    showPicturesFirst: z.boolean().optional().describe(`Wait for the user's word once the pictures are ready, before clips are paid for. Default: only when it costs more than ${ASK_AGAIN_ABOVE_CREDITS} credits. false when the user wants no more questions.`),
    joinOn: z.enum(PRODUCTION_JOINS).optional().describe("Who joins the video. \"auto\" (default): the user's open web app if they allowed that, else the server. \"server\": when you need a link."),
    joiningOnComputer: z.boolean().optional().describe("Only the local Fantasmai app sends this, while it joins the video on the user's computer."),
};
const startSchema = z.object(startVideoInput).strict();

export const changeVideoInput = {
    id: id.describe("The video's id."),
    shots: z.array(z.object({
        shot: z.union([z.number().int().positive(), id]).describe("Its number in the video, from 1, or its id."),
        ...Object.fromEntries(Object.entries(shotWords).map(([key, field]) => [key, field.optional()])) as { [K in keyof typeof shotWords]: z.ZodOptional<(typeof shotWords)[K]> },
        ...shotFiles,
        note: text(STORY_LIMITS.noteChars).optional().describe("Extra direction for making its picture again, e.g. \"darker, at night\"."),
        redo: z.enum(["picture", "clip"]).optional().describe("Make it again: the picture (and its clip), or only the clip."),
        remove: z.boolean().optional(),
    }).strict()).max(STORY_LIMITS.maxShots).optional().describe("Only the shots that change, and in them only what changes."),
    look: lookInput.optional().describe("A new look: every picture is made again."),
    voice: speechVoiceSchema.optional().describe("A new narrator: every line is read again."),
    captions: captionsInput.optional(),
    music: musicInput.optional(),
    title: text(STORY_LIMITS.titleChars).min(1).optional(),
    copy: z.boolean().optional().describe("true: leaves this video as it is and makes the change in a copy with the same pictures and clips, e.g. with another opening, to compare the two."),
    copyInLanguage: z.string().min(2).max(35).optional().describe("Leaves this video as it is and plans a copy in another language, with the same pictures and clips: give the translated voiceover or dialogue of every shot in shots."),
    version: z.enum(PRODUCTION_VERSIONS).optional().describe("Turn more shots into clips, or no more."),
    maxCredits: z.number().int().positive().max(1_000_000).optional().describe("The most the user wants to spend on the change, if they said."),
};
const changeSchema = z.object(changeVideoInput).strict();

const refuse = (field: string, issue: string) => new ApiError("VALIDATION_FAILED", { [field]: [issue] });

type PlanScript = NonNullable<PlanRequest["script"]>;
type ShotPlan = { shotId: string; animate?: boolean; videoOnComputer?: boolean };
type Named = { id?: string; name?: string };
const sameName = (a: string | undefined, b: string) => a?.trim().toLowerCase() === b.trim().toLowerCase();

/** The list without the ids an assistant made up for its new entries ("mug"), and what each of those is called. */
function withoutOwnIds<T extends Named>(given: T[], known: Named[], field: string): { list: T[]; nameOf: (item: string) => string } {
    const names = new Map<string, string>();
    const list = given.map((entry, index) => {
        // Without a name it was meant to be one the story has: refused as such later.
        if (!entry.id || !entry.name || known.some((item) => item.id === entry.id)) return entry;
        const { id: own, ...rest } = entry;
        if (names.has(own)) throw refuse(`${field}.${index}.id`, "used_twice");
        names.set(own, entry.name);
        return rest as T;
    });
    return { list, nameOf: (item) => names.get(item) ?? item };
}

/**
 * A new script as assistants write it: with ids of their own for people and places, and places named only in a scene. Those get
 * their names back, and such a place is added, so a plan isn't refused for something that is clear.
 */
export function withOwnNames(script: PlanScript, story: Pick<StoryRecord, "cast" | "locations">): PlanScript {
    const cast = withoutOwnIds(script.cast ?? [], story.cast, "cast"), places = withoutOwnIds(script.locations ?? [], story.locations, "locations");
    const locations = [...places.list];
    const isKnown = (place: string) => [...story.locations, ...locations].some((item) => item.id === place || sameName(item.name, place));
    const placeName = (given: string): string => {
        const place = places.nameOf(given);
        if (isKnown(place)) return place;
        // A long one is a description: its beginning is the name.
        const name = cutText(place, PLACE_NAME_CHARS).trim();
        if (!isKnown(name)) locations.push({ name, ...(name === place ? {} : { description: place }) });
        return name;
    };
    const scenes = script.scenes.map((scene) => ({
        ...scene, ...(scene.location ? { location: placeName(scene.location) } : {}),
        shots: scene.shots.map((shot) => ({ ...shot, ...(shot.characters ? { characters: shot.characters.map(cast.nameOf) } : {}) })),
    }));
    return { ...script, ...(script.cast ? { cast: cast.list } : {}), ...(locations.length ? { locations } : {}), scenes };
}

/** The work is interrupted: the user has to do something first, it can't be finished, or (neither given) the user stopped it. */
class Halt extends Error {
    constructor(readonly waitingFor?: ProductionWait, readonly errorCode?: ApiErrorCode) {
        super(waitingFor ?? errorCode ?? "stopped");
    }
}
/** Someone else has it now: the user stopped it, or the lease ran out. */
class Lost extends Error {}

const WAITS: Partial<Record<ApiErrorCode, ProductionWait>> = { INSUFFICIENT_CREDITS: "credits", VIDEO_LIMIT_REACHED: "limit", API_KEY_LIMIT_REACHED: "key_limit" };
const LEASE_MS = 120_000;
/** How long the user's computer has to join a video, or to say that it is still at it, before the server does. */
const COMPUTER_GRACE_MS = 4 * 60_000;
/** A production that breaks this often in a row is given up. */
const MAX_BROKEN = 10;
const AT_ONCE = 8;
/** Scripts one server writes at the same time: each is a text model's answer to wait for. */
const WRITING_AT_ONCE = 12;
type PartKind = "sheet" | "picture" | "voice" | "clip" | "render";
/** Worth one more try: the fault was the provider's or ours, not the request's. */
const RETRIED = new Set<ApiErrorCode>(["PROVIDER_FAILED", "RENDER_FAILED", "INTERNAL"]);

export type ProductionDeps = {
    recipes: RecipeService;
    database: Database; store: Store; catalog: Catalog; stories: StoryService; edits: StoryEdits; jobs: JobService; assets: AssetService; formats: FormatService; brands: BrandService;
    devices: Pick<DeviceRenderJobs, "available">; push?: Pick<PushService, "productionStopped" | "productionFinished">; now: () => number; log: Pick<Console, "info" | "error">;
};
type Options = { locale: string; apiKeyId?: string };
type PlanOptions = Options & {
    /** The client's name for this request: asked again, it finds the same video. */
    requestKey?: string;
    /** How long to wait for a script our text model writes. The work goes on without anyone waiting. */
    waitMs?: number;
    signal?: AbortSignal;
    /** The script is one the user pasted, not an assistant's. */
    pasted?: true;
    /** Our text model follows the recipe: there is no assistant who could. */
    writerFollows?: true;
};
type ChangeOptions = Options & Pick<PlanOptions, "requestKey"> & { /** What our text model charged for the words of the change. */ draftCredits?: number };
/** What a plan is made of besides its story, found before a script is written and still so afterwards. */
type PlanAbout = Pick<ProductionPlan, "kind" | "version" | "formatId" | "recipe" | "season" | "episode">;

const AGAIN_CHARS = 500;

/** What one pass works with. */
type Pass = { row: ProductionRow; user: UserRow; lease: string };

const newState = (draftCredits = 0): ProductionState => ({ run: 0, draftCredits, parts: {}, reworded: [], warnings: [] });
/** What is still true of a video once it is planned again: what was agreed, and the last one that was finished. */
const lasting = ({ state }: ProductionRow): Pick<ProductionState, "agreed" | "finished"> => {
    const finished = finishedVideo(state);
    return { ...(state.agreed ? { agreed: state.agreed } : {}), ...(finished ? { finished } : {}) };
};
/** The last finished video. Those from before it was noted have it in their parts. */
export function finishedVideo(state: ProductionState): ProductionState["finished"] {
    const render = state.parts["render:video"];
    return state.finished ?? (state.joinedSec ? { joinedSec: state.joinedSec } : render?.done ? { jobId: render.jobs.at(-1) } : undefined);
}

/** Waits for work that goes on anyway, at most this long. */
async function atMost(work: Promise<unknown>, ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, ms); })]).finally(() => clearTimeout(timer));
}
/** The shots of the video in order: "shot 2" is the second one people see. */
export const videoShots = (story: StoryRecord) => storyShots(story).filter((shot) => !shot.hidden);

/** What this plan has been charged and may cost, counted from when it was first started, its script included. */
export function productionMoney(row: ProductionRow, used: { spent: number }): { spent: number; script: number; most?: number } {
    // The script is a part of the first plan only.
    const base = row.state.base ?? used.spent, script = base === 0 || !row.state.draftCounted ? row.state.draftCredits : 0;
    return { spent: used.spent - base + script, script, ...(row.creditLimit === undefined || row.state.base === undefined ? {} : { most: row.creditLimit - base + script }) };
}

/** What shots show, then what is said in them, one line after the other: a sentence spread over several shots is still one. */
const shotTexts = (shots: { description?: string; voiceover?: string | null; dialogue?: string | null }[], field: string) => [
    ...shots.map(({ description }, index) => ({ field: `${field}.${index}`, text: description ?? "" })),
    ...shots.map(({ voiceover, dialogue }, index) => ({ field: `${field}.${index}`, text: [voiceover, dialogue].filter(Boolean).join("\n") })),
];
/** Everything a plan says, by the field it is in. */
const scriptTexts = ({ brief, script, openings }: z.infer<typeof planSchema>) => [
    { field: "brief", text: brief },
    { field: "script.title", text: [script?.title, script?.logline].filter(Boolean).join("\n") },
    ...(script?.cast ?? []).map(({ name, description }, index) => ({ field: `script.cast.${index}`, text: [name, description].filter(Boolean).join("\n") })),
    ...shotTexts(script?.scenes.flatMap((scene) => scene.shots) ?? [], "script.shots"),
    ...shotTexts(openings ?? [], "openings"),
];

/** The same of a story as it is now, however it was written: other tools change it too. Its shots are numbered as in change_video, from 1. */
const storyTexts = (story: StoryRecord) => [
    { field: "title", text: [story.title, story.logline].filter(Boolean).join("\n") },
    ...story.cast.map(({ name, description }) => ({ field: "cast", text: [name, description].filter(Boolean).join("\n") })),
    ...shotTexts(videoShots(story), "shot").map(({ field, text }) => ({ field: field.replace(/\d+$/, (index) => String(Number(index) + 1)), text })),
];

/** Shot 1 as an opening to choose. */
const openingOf = (story: Pick<StoryRecord, "cast">, { description, camera, voiceover, dialogue, characterIds }: Shot): ProductionOpening => ({
    description, camera, voiceover, dialogue, characters: characterIds.flatMap((item) => story.cast.find((person) => person.id === item)?.name ?? []),
});

/** What is said last in a video, for the one that goes on from it. */
const lastLines = (story: StoryRecord) => videoShots(story).map(shotVoiceLine).filter(Boolean).slice(-2).join(" ");

/** An episode's values under the names its recipe gives them, however they are written. `kept` are those it had with another version. */
function episodeInputs({ inputs: fields = [] }: AccountRecipe, given: Record<string, string> = {}, kept: Record<string, string> = {}): Record<string, string> {
    const value = (from: Record<string, string>, name: string) => Object.entries(from).find(([key]) => sameName(key, name))?.[1];
    const values = Object.fromEntries(fields.flatMap(({ name }) => { const found = value(given, name) ?? value(kept, name); return found === undefined ? [] : [[name, found]]; }));
    const missing = fields.filter(({ name, optional }) => !optional && !(name in values)).map(({ name }) => name);
    const unknown = Object.keys(given).filter((key) => !fields.some(({ name }) => sameName(key, name)));
    if (missing.length || unknown.length) throw refuse("inputs", `recipe_inputs: ${[
        ...(missing.length ? [`missing ${missing.join(", ")}`] : []), ...(unknown.length ? [`no such input: ${unknown.join(", ")}`] : []),
        fields.length ? `this recipe asks for ${fields.map(({ name, optional }) => optional ? `${name} (optional)` : name).join(", ")}` : "this recipe asks for nothing: leave inputs out",
    ].join("; ")}`);
    return values;
}

/** The same episode's values with some of them changed. Its recipe may be gone, so a name it doesn't know is only added. */
const inputsAgain = (kept: Record<string, string>, given: Record<string, string> = {}) => ({
    ...kept, ...Object.fromEntries(Object.entries(given).map(([key, value]) => [Object.keys(kept).find((name) => sameName(key, name)) ?? key, value])),
});

/** What a format says about a whole video. What the assistant gives counts more. */
function likeFormat(format: VideoFormat) {
    const targetSec = formatLength(format);
    return {
        aspectRatio: format.aspectRatio, ...(targetSec ? { targetSec: Math.max(STORY_LIMITS.minTargetSec, targetSec) } : {}),
        ...(format.captions ? { captions: format.captions.look } : {}), ...(format.sound?.music ? { music: format.sound.music } : {}),
    };
}

export class ProductionService {
    readonly db: ProductionStore;

    constructor(private readonly deps: ProductionDeps) {
        this.db = new ProductionStore(deps.database, deps.now);
    }

    private get models() {
        return this.deps.catalog.publicEntries();
    }

    async get(userId: string, productionId: string): Promise<ProductionRow> {
        const row = await this.db.get(userId, productionId);
        if (!row) throw new ApiError("NOT_FOUND");
        return row;
    }

    // ── Planning ──

    /**
     * Writes (or has written) the script as a story, and works out what to make of it. Only a script our text model writes costs anything:
     * the server then goes on with it by itself (`write`), and what is answered after `waitMs` may still be `writing`.
     */
    async plan(user: UserRow, input: unknown, { locale, apiKeyId, requestKey, waitMs = 0, signal, pasted, writerFollows }: PlanOptions): Promise<ProductionRow> {
        const known = requestKey && await this.db.ofRequest(user.id, requestKey);
        if (known) return known.status === "writing" ? this.written(known, waitMs, signal) : known;
        const asked = planSchema.parse(input);
        const { stories, edits, formats, brands } = this.deps;
        const last = asked.storyId ? await this.db.ofStory(user.id, asked.storyId) : undefined, before = last?.plan;
        const { recipe, used, goesOn } = await this.episodeRecipe(user, asked, before, writerFollows);
        // A story that follows this recipe already has its settings, with what the user changed for this episode.
        const given = goesOn && before ? { kind: before.kind, version: before.version, ...asked } : recipe ? planSchema.parse({
            ...recipe.defaults, ...asked, ...(recipe.defaults?.look ? { look: { ...recipe.defaults.look, ...asked.look } } : {}),
        }) : asked;
        const formatId = given.formatId ?? recipe?.formatId;
        const followed = formatId ? await formats.find(user.id, formatId) : undefined;
        if (formatId && !followed) throw given.formatId ? refuse("formatId", "no_such_format") : refuse("recipeId", "recipe_format_gone");
        // Its lines go on being kept from repeating the original's; the format's own settings aren't put on it again.
        const like = followed ?? (goesOn && before?.formatId ? await formats.find(user.id, before.formatId) : undefined);
        if (like) await formats.refuseCopies(user, like, scriptTexts(given), apiKeyId);
        const request = followed && !goesOn ? { ...likeFormat(followed.format), ...given } : given;
        const earlier = request.previousVideoId ? await this.before(user.id, request.previousVideoId) : undefined;
        const template = request.template ? { ...VIDEO_TEMPLATES[request.template], ...VIDEO_TEMPLATE_PLANS[request.template] } : undefined;
        const kind = request.kind ?? template?.kind ?? earlier?.plan.kind ?? "short", usual = PRODUCTION_DEFAULTS[kind];
        const defaults = {
            ...usual, targetSec: template?.targetSec ?? earlier?.story.targetSec ?? usual.targetSec, version: template?.version ?? earlier?.plan.version ?? usual.version,
            ...(template ? { music: template.music ?? usual.music, stylePreset: template.style, note: templateNote(request.template!) } : {}),
        };
        const previousStoryId = request.previousStoryId ?? earlier?.story.id, isNew = !request.storyId && !previousStoryId;
        const season = request.season ?? earlier?.plan.season, episode = request.episode ?? (earlier ? (earlier.plan.episode ?? 1) + 1 : season ? 1 : undefined);
        const music = await this.music(user, request.music ?? (isNew ? defaults.music : undefined), apiKeyId);
        // The user's own look is on every new video. One that goes on with another keeps that one's voice and captions.
        // The next episode wears what the one before did.
        if (earlier && request.brand === undefined && !request.brandName) {
            if (earlier.plan.brand === false) request.brand = false;
            else if (earlier.plan.brand) request.brandName = (await brands.find(user.id, earlier.plan.brand))?.name;
        }
        const brand = (await this.look(user.id, request))?.brand;
        const captions = given.captions ?? (isNew ? brand?.captions : undefined) ?? request.captions;
        const settings = {
            ...(request.look ? this.lookSettings(request.look) : {}), voice: request.voice ?? (isNew ? brand?.voice ?? template?.voice : undefined), musicAssetId: music,
            ...(isNew && brand?.colors?.accent && captions !== "off" ? { captions: "on" as const, captionStyle: brandCaptions(CAPTION_LOOKS, captions ?? defaults.captions, brand) } : { captions }),
            ...(brand ? { watermark: brand.handle, logoAssetId: brand.logoAssetId } : request.brand === false && !isNew ? { watermark: "", logoAssetId: null } : {}),
        };
        const same = createHash("sha256").update(JSON.stringify([apiKeyId ?? "", asked])).digest("hex");
        if (!request.script && !request.storyId) {
            const writing = await this.db.writing(user.id);
            // An assistant that got no answer in time asks again: it is given the one that is being written, not a second one to pay for.
            const twin = requestKey ? undefined : writing.find(({ state }) => state.writing?.same === same);
            if (twin) return this.written(twin, waitMs, signal);
            if (writing.length >= MAX_PLANS_AT_ONCE) throw new ApiError("RATE_LIMITED");
        }
        const options = { locale, apiKeyId };
        let story: StoryRecord;
        let shotPlans: ShotPlan[] = [];
        const started = request.storyId ? undefined : await stories.create(user, {
            idea: request.brief, title: request.script?.title ?? season?.episodes[(episode ?? 1) - 1]?.title, targetSec: request.targetSec ?? defaults.targetSec, contentLocale: request.language,
            ...(request.aspectRatio || !previousStoryId ? { aspect: request.aspectRatio ?? template?.aspectRatio ?? (kind === "documentary" ? "16:9" : "9:16") } : {}),
            ...(previousStoryId ? { previousStoryId } : { style: { preset: defaults.stylePreset, captionStyle: CAPTION_LOOKS[defaults.captions] } }),
        }, options);
        const storyId = started?.id ?? request.storyId!;
        try {
            const changes = { ...settings, ...(started ? {} : { targetSec: request.targetSec, contentLocale: request.language, aspectRatio: request.aspectRatio }) };
            story = Object.values(changes).some((value) => value !== undefined) ? await edits.updateSettings(user, storyId, changes) : started ?? await stories.get(user.id, storyId);
            if (request.photos) story = await this.withPhotos(user, story, request.photos, kind, locale);
            const about: PlanAbout = {
                kind, version: request.version ?? defaults.version, ...(like ? { formatId: like.id } : {}), ...(used ? { recipe: used } : {}), ...(season ? { season } : {}), ...(episode ? { episode } : {}),
            };
            const state = { ...newState(), ...(last ? lasting(last) : {}) };
            const create = async (row: Pick<ProductionRow, "plan" | "state"> & { status?: "writing" }) => {
                const created = await this.db.create({ userId: user.id, apiKeyId, storyId, requestKey, ...row });
                if (created) return created;
                // The same request came twice at once: the other one goes on, and this one leaves nothing behind.
                if (started) await stories.delete(user.id, started.id).catch(() => undefined);
                return this.db.ofRequest(user.id, requestKey!).then((first) => first!);
            };
            const photos = request.photos || earlier?.plan.fromPhotos ? { fromPhotos: true as const } : {}, pictured = story.cast.at(-1)?.name;
            // What the photos show is in every shot of a script that says nothing about who is where.
            if (request.photos && pictured && request.script && !request.script.scenes.some((scene) => scene.shots.some((shot) => shot.characters?.length))) {
                request.script = { ...request.script, scenes: request.script.scenes.map((scene) => ({ ...scene, shots: scene.shots.map((shot) => ({ ...shot, characters: [pictured] })) })) };
            }
            if (request.script) ({ story, shotPlans } = await this.saveScript(user, story, request.script));
            else if (!storyShots(story).length) {
                const follows = [
                    ...(recipe && used ? [`Follow this format of the user's: ${recipe.steps}`, ...Object.entries(used.inputs).map(([name, value]) => `${name}: ${value}`)] : []),
                    ...(like ? [formatNote(like.format, story.targetSec, Math.min(...storyClipLengths(this.models)))] : []),
                ];
                // A series without a plan of its episodes goes on with its story only where it tells one.
                const subject = earlier && !season && kind !== "drama" ? [earlier.story.title, earlier.story.logline].filter(Boolean).join(": ") : undefined;
                const rules = { note: follows.join("\n") || defaults.note, plot: episode ? episodeNote({ season, episode, ending: earlier && lastLines(earlier.story), about: subject }) : "" };
                state.writing = { request, same, locale, shots: {}, ...rules };
                const plan: ProductionPlan = {
                    ...about, ...photos, rules, writtenHere: true, ...(started ? { ownStory: true as const } : {}), clipShotIds: [], sheetIds: [], ownShotIds: [], redo: { pictures: [], clips: [] }, notes: {}, askBeforeClips: false, joinOn: "auto", resolution: "720p",
                };
                return await this.written(await create({ plan, state, status: "writing" }), waitMs, signal);
            }
            const plan = await this.planned(user, story, { request, about, shotPlans, state, isNew: Boolean(started), apiKeyId });
            return await create({ plan: { ...plan, ...photos, ...(pasted ? { pasted } : {}), ...(started ? { ownStory: true as const } : {}), ...(!started && before?.ownStory ? { ownStory: true as const } : {}), ...(!request.script && before?.writtenHere ? { writtenHere: true as const } : {}) }, state });
        } catch (error) {
            // Nothing half-planned stays behind in the user's stories.
            if (started) await stories.delete(user.id, started.id).catch(() => undefined);
            throw error;
        }
    }

    /** What to make of a story whose script is there: its sheets, clips and closing card, within the budget. `state` hears what couldn't be done. */
    private async planned(user: UserRow, story: StoryRecord, { request, about, shotPlans, state, isNew, apiKeyId }: {
        request: PlanRequest; about: PlanAbout; shotPlans: ShotPlan[]; state: ProductionState; isNew: boolean; apiKeyId?: string;
    }): Promise<ProductionPlan> {
        const { edits, formats, brands } = this.deps;
        const like = about.formatId ? await formats.find(user.id, about.formatId) : undefined;
        const look = await this.look(user.id, request), brand = look?.brand;
        if (!videoShots(story).length) throw refuse("script", "no_shots");
        if (like && request.storyId) await formats.refuseCopies(user, like, storyTexts(story), apiKeyId);
        const ownShotIds = shotPlans.filter((shot) => shot.videoOnComputer).map((shot) => shot.shotId);
        const openings = request.openings ? this.openings(story, request.openings, ownShotIds) : undefined;
        // A story that is planned again may end on its card already.
        let cardShotId = isNew ? undefined : await brands.cardShot(user.id, videoShots(story));
        if (!cardShotId && brand?.closing) {
            const card = await brands.card(user, brand, story.aspect, apiKeyId);
            if (card) ({ story, shotId: cardShotId } = await edits.addPicture(user, story.id, { description: "Closing card", assetId: card.id, seconds: CLOSING_CARD_SEC }));
            else state.warnings.push({ code: "card_missing" });
        }
        const base = { ...about, ...(look ? { brand: look.id } : request.brand === false || !request.storyId ? { brand: false as const } : {}), sheetIds: sheetsWorthMaking(story), ownShotIds, redo: { pictures: [], clips: [] }, ...(cardShotId ? { cardShotId } : {}) };
        const most = Math.max(0, (request.maxCredits ?? ASK_AGAIN_ABOVE_CREDITS) - state.draftCredits);
        // Sheets are the first thing to do without when the budget is small: people then look a little different from shot to shot.
        const bare = productionPrice(story, { ...base, clipShotIds: [] }, this.models);
        if (base.sheetIds.length && request.maxCredits && bare && bare.total > most) base.sheetIds = [];
        if (plannedLength(story, { ...base, clipShotIds: [] }, this.models) > RENDER_LIMITS.maxDurationSec || storyShots(story).length > RENDER_LIMITS.clips) throw refuse("script", "too_long");
        const clipShotIds = chooseClips(story, base, this.models, {
            most, animate: shotPlans.filter((shot) => shot.animate).map((shot) => shot.shotId), still: shotPlans.filter((shot) => shot.animate === false).map((shot) => shot.shotId),
        });
        return { ...base, clipShotIds, ...(openings ? { openings } : {}), notes: {}, askBeforeClips: false, joinOn: ownShotIds.length ? "computer" : "auto", resolution: "720p" };
    }

    /** The saved look a plan gets: the usual one, another by name, or none. */
    private async look(userId: string, { brand, brandName, storyId }: Pick<PlanRequest, "brand" | "brandName" | "storyId">): Promise<SavedLook | undefined> {
        if (!(brand ?? (Boolean(brandName) || !storyId))) return undefined;
        const found = await this.deps.brands.find(userId, brandName);
        if (!found && brandName) throw refuse("brandName", "no_such_look");
        return found;
    }

    // ── A plan nobody has started yet ──

    /** Whether everything about it can still be changed for nothing. */
    isOpen(row: ProductionRow): boolean {
        return row.status === "planned" && row.state.base === undefined && !row.state.writing;
    }
    private requireOpen(row: ProductionRow): void {
        if (!this.isOpen(row)) throw refuse("id", "not_a_plan");
    }

    /** Has our text model write a plan's script again, by the same rules and with what the user wants to be different. */
    async rewrite(user: UserRow, row: ProductionRow, note: string, { locale, unlike }: { locale: string; /** What another video says, which this one shouldn't. */ unlike?: string }): Promise<ProductionRow> {
        this.requireOpen(row);
        const { plan } = row;
        if (!plan.writtenHere || plan.versionOf) throw refuse("id", "not_written_here");
        if ((await this.db.writing(user.id)).length >= MAX_PLANS_AT_ONCE) throw new ApiError("RATE_LIMITED");
        const story = await this.deps.stories.get(user.id, row.storyId), rules = plan.rules ?? { note: PRODUCTION_DEFAULTS[plan.kind].note, plot: "" };
        const said = (words: string) => cutText(words.replace(/\s+/g, " "), AGAIN_CHARS);
        const brandName = plan.brand ? (await this.deps.brands.find(user.id, plan.brand))?.name : undefined;
        const request: Partial<PlanRequest> = { brief: story.idea, brand: plan.brand !== false && Boolean(plan.brand && brandName), ...(brandName ? { brandName } : {}) };
        const { openings: _openings, cardShotId: _card, ...kept } = plan;
        const state: ProductionState = {
            ...newState(row.state.draftCredits), run: row.state.run, ...lasting(row),
            writing: {
                request, same: randomUUID(), locale, shots: {}, note: rules.note, again: true,
                plot: [
                    rules.plot, `Write it anew. The user wants: ${note}`,
                    `Use none of these sentences of the last try: "${said(videoShots(story).map(shotVoiceLine).join(" "))}"`, ...(unlike ? [`Nor these of another video of theirs: "${said(unlike)}"`] : []),
                ].filter(Boolean).join("\n"),
            },
        };
        const writing = await this.db.rewrite(user.id, row.id, { ...kept, rules }, state);
        if (!writing) throw refuse("id", "not_a_plan");
        return this.written(writing, 0);
    }

    /** Whether other openings can be put before the user: shot 1 says something and doesn't show a file of theirs. */
    canOpen(row: ProductionRow, story: StoryRecord): boolean {
        const [first] = videoShots(story);
        return this.isOpen(row) && !row.plan.openings && Boolean(first && shotVoiceLine(first) && !first.keyframeAssetId && !first.clipAssetId && !row.plan.ownShotIds.includes(first.id));
    }

    /** Keeps other openings our text model wrote, beside the script's own. */
    async addOpenings(user: UserRow, row: ProductionRow, others: ProductionOpening[], credits: number): Promise<ProductionRow> {
        this.requireOpen(row);
        const story = await this.deps.stories.get(user.id, row.storyId);
        return await this.db.replan(user.id, row.id, { ...row.plan, openings: this.openings(story, others, row.plan.ownShotIds) }, { ...row.state, draftCredits: row.state.draftCredits + credits }) ?? row;
    }

    async choose(user: UserRow, row: ProductionRow, opening: number): Promise<ProductionRow> {
        this.requireOpen(row);
        return this.open(user, row, opening);
    }

    /** Puts another saved look on a plan, or takes it off: handle, logo, voice, the captions' color and the closing card. */
    async wear(user: UserRow, row: ProductionRow, lookId: string | null): Promise<ProductionRow> {
        this.requireOpen(row);
        const { brands, edits } = this.deps, look = lookId ? await brands.find(user.id, lookId) : undefined;
        if (lookId && !look) throw refuse("look", "no_such_look");
        const { cardShotId, ...plan } = row.plan, brand = look?.brand, warnings = row.state.warnings.filter((warning) => typeof warning === "string" || warning.code !== "card_missing");
        const old = plan.brand ? (await brands.find(user.id, plan.brand))?.brand : undefined, usual = PRODUCTION_DEFAULTS[plan.kind].captions;
        let story = await edits.updateSettings(user, row.storyId, {
            watermark: brand?.handle ?? "", logoAssetId: brand?.logoAssetId ?? null, voice: brand?.voice,
            ...(brand?.colors?.accent || old?.colors?.accent ? { captionStyle: brandCaptions(CAPTION_LOOKS, brand?.captions ?? usual, brand) } : {}),
        });
        if (cardShotId && storyShots(story).some((shot) => shot.id === cardShotId)) story = await edits.updateShot(user, row.storyId, cardShotId, { remove: true });
        let card: string | undefined;
        if (brand?.closing) {
            const drawn = await brands.card(user, brand, story.aspect);
            if (drawn) card = (await edits.addPicture(user, row.storyId, { description: "Closing card", assetId: drawn.id, seconds: CLOSING_CARD_SEC })).shotId;
            else warnings.push({ code: "card_missing" });
        }
        return await this.db.replan(user.id, row.id, { ...plan, brand: look?.id ?? false, ...(card ? { cardShotId: card } : {}) }, { ...row.state, warnings }) ?? row;
    }

    // ── Having it written ──

    /** Those this server is writing now. */
    private readonly scripts = new Map<string, Promise<void>>();

    /** Follows a script for at most `ms`, whichever server writes it. */
    async written(row: ProductionRow, ms: number, signal?: AbortSignal): Promise<ProductionRow> {
        const until = Date.now() + ms;
        void this.write(row.id);
        for (;;) {
            const now = await this.get(row.userId, row.id), left = until - Date.now();
            if (now.status !== "writing" || left <= 0 || signal?.aborted) return now;
            await atMost(this.scripts.get(row.id) ?? new Promise(() => undefined), Math.min(left, this.scripts.has(row.id) ? 5000 : 1000));
        }
    }

    /** Has a plan's script written, unless a server is at it. What there is of it is kept after each answer, so nothing is paid for twice. */
    private write(productionId: string): Promise<void> {
        const known = this.scripts.get(productionId);
        // The rest wait for the next pass (advanceAll).
        if (known || this.scripts.size >= WRITING_AT_ONCE) return known ?? Promise.resolve();
        const work = this.writeOne(productionId).catch((error) => this.deps.log.error("[productions] a script broke", { productionId, error })).finally(() => this.scripts.delete(productionId));
        this.scripts.set(productionId, work);
        return work;
    }

    private async writeOne(productionId: string): Promise<void> {
        const lease = randomUUID();
        const row = await this.db.claim(productionId, lease, LEASE_MS);
        if (!row) return;
        // One answer of a text model may take longer than a lease lasts.
        const beat = setInterval(() => void this.db.renew(productionId, lease, LEASE_MS).catch(() => undefined), LEASE_MS / 4);
        beat.unref();
        const pass: Pass = { row, user: (await this.deps.store.getUser(row.userId))!, lease };
        try {
            if (await this.isClosed(pass)) return await this.save(pass, { status: "stopped" });
            const writing = row.state.writing!, request = writing.request as PlanRequest;
            let story = await this.deps.stories.get(row.userId, row.storyId);
            if (writing.again || !storyShots(story).length) story = await this.draft(pass, writing, story);
            const { kind, version, formatId, recipe, season, episode, ownStory, writtenHere, fromPhotos, rules } = row.plan;
            const about: PlanAbout = { kind, version, ...(formatId ? { formatId } : {}), ...(recipe ? { recipe } : {}), ...(season ? { season } : {}), ...(episode ? { episode } : {}) };
            const plan = await this.planned(pass.user, story, { request, about, shotPlans: [], state: row.state, isNew: Boolean(ownStory), apiKeyId: row.apiKeyId });
            row.plan = { ...plan, ...(ownStory ? { ownStory } : {}), ...(writtenHere ? { writtenHere } : {}), ...(fromPhotos ? { fromPhotos } : {}), ...(rules ? { rules } : {}) };
            delete row.state.writing;
            await this.save(pass, { status: "planned", step: "planned" });
        } catch (error) {
            // Stopped or deleted meanwhile: there is nothing left to say.
            if (error instanceof Lost || (error instanceof ApiError && error.code === "NOT_FOUND" && !(await this.db.get(row.userId, row.id)))) return;
            if (!(error instanceof ApiError)) this.deps.log.error("[productions] a script broke", { productionId, error });
            if (row.state.writing && error instanceof ApiError && error.fields) row.state.writing.fields = error.fields;
            await this.save(pass, { status: "failed", errorCode: error instanceof ApiError ? error.code : "INTERNAL" }).catch(() => undefined);
        } finally {
            clearInterval(beat);
            await this.db.release(productionId, lease).catch(() => undefined);
        }
    }

    /** Lets go of a plan whose script couldn't be written, for a caller that is told why at once. */
    async dropUnwritten(row: ProductionRow): Promise<void> {
        if (row.plan.ownStory) await this.deps.stories.delete(row.userId, row.storyId).catch(() => undefined);
        else await this.db.delete(row.userId, row.id);
    }

    /** Nothing more starts for an account that is closed, or by a key or app the user has disconnected. */
    private async isClosed({ row, user }: Pass): Promise<boolean> {
        return !user || Boolean(user.deletedAt || user.suspendedAt || (row.apiKeyId && !(await this.deps.store.apiKeyUsage(row.apiKeyId, row.userId))));
    }

    /**
     * The recipe an episode follows. Planned again, it keeps the one it has, with its version and values (`goesOn`), even once that recipe was
     * changed or deleted. Refused when something the recipe can't do without is missing, unless the user agreed to do without it this once.
     */
    private async episodeRecipe(user: UserRow, { recipeId, recipeVersion, inputs, recipeAdaptation, script, storyId, formatId }: z.infer<typeof planSchema>, before?: ProductionPlan, writerFollows?: true): Promise<{ recipe?: AccountRecipe; used?: ProductionPlan["recipe"]; goesOn?: boolean }> {
        const id = recipeId ?? before?.recipe?.id;
        if (!id) {
            if (recipeVersion || inputs || recipeAdaptation) throw refuse("recipeId", "no_such_recipe");
            return {};
        }
        const kept = before?.recipe?.id === id ? before.recipe : undefined;
        const same = kept && (!recipeVersion || recipeVersion === kept.version);
        const saved = same ? undefined : await this.deps.recipes.read(user.id, id, recipeVersion);
        const recipe = saved?.recipe, adaptation = recipeAdaptation ?? kept?.adaptation;
        const used = same ? { ...kept, inputs: inputsAgain(kept.inputs, inputs), adaptation }
            : { id, version: saved!.version, title: recipe!.title, requires: recipe!.requires, inputs: episodeInputs(recipe!, inputs, kept?.inputs), adaptation };
        const itsFormat = recipe ? recipe.formatId : before?.formatId;
        if (itsFormat && formatId && itsFormat !== formatId) throw refuse("formatId", "recipe_format");
        const shots = script?.scenes.flatMap((scene) => scene.shots), written = shots || !storyId ? [] : storyShots(await this.deps.stories.get(user.id, storyId));
        if (!shots && !written.length && !writerFollows) throw refuse("script", "recipe_script");
        if (!adaptation) {
            const needs = recipeNeeds(used), local = shots?.some((shot) => shot.videoOnComputer) ?? false;
            const hasClip = local || (shots?.some((shot) => shot.videoAssetId) ?? written.some((shot) => shot.clipAssetId));
            if (needs.localFiles && !local) throw refuse("recipeId", "recipe_local");
            if (needs.preparedClip && !hasClip) throw refuse("recipeId", "recipe_graphics");
            if (needs.footage && !hasClip) throw refuse("recipeId", "recipe_footage");
        }
        return { recipe, used, goesOn: Boolean(kept) };
    }

    /** The video another one goes on from, with its story. */
    private async before(userId: string, videoId: string): Promise<{ plan: ProductionPlan; story: StoryRecord }> {
        const row = await this.db.get(userId, videoId);
        if (!row) throw refuse("previousVideoId", "no_such_video");
        return { plan: row.plan, story: await this.deps.stories.get(userId, row.storyId) };
    }

    /** The script's own opening and the others, each complete, so that any of them can be put back. */
    private openings(story: StoryRecord, others: ProductionOpening[], ownShotIds: string[]): NonNullable<ProductionPlan["openings"]> {
        const [first] = videoShots(story);
        if (!first) throw refuse("script", "no_shots");
        if ((first.keyframeAssetId || first.clipAssetId || ownShotIds.includes(first.id)) && others.some((opening) => opening.description)) throw refuse("openings", "opening_shows_file");
        const own = openingOf(story, first);
        for (const [index, { characters }] of others.entries()) for (const name of characters ?? []) if (!story.cast.some((person) => person.id === name || sameName(person.name, name))) throw refuse(`openings.${index}.characters`, `not_in_cast: ${name}`);
        // Words given for an opening are all it says: the script's line doesn't stay beside another speaker's.
        const whole = others.map((opening): ProductionOpening => ({
            description: own.description, camera: own.camera, characters: own.characters, ...(opening.voiceover || opening.dialogue ? {} : { voiceover: own.voiceover, dialogue: own.dialogue }),
            ...Object.fromEntries(Object.entries(opening).filter(([, value]) => value !== undefined)),
        }));
        return { shotId: first.id, chosen: 1, list: [own, ...whole] };
    }

    /** Puts one of a plan's openings in its first shot. */
    private async open(user: UserRow, row: ProductionRow, number: number): Promise<ProductionRow> {
        const { openings } = row.plan;
        // Without others to choose from, the script's own is number 1.
        if (!openings && number === 1) return row;
        if (row.state.base !== undefined) {
            if (openings?.chosen === number) return row;
            throw refuse("opening", "opening_too_late");
        }
        const opening = openings?.list[number - 1];
        if (!openings || !opening) throw refuse("opening", "no_such_opening");
        if (openings.chosen === number) return row;
        const line = shotVoiceLine({ voiceover: opening.voiceover, dialogue: opening.dialogue });
        // The user's own video is as long as it is, whatever is said over it.
        const played = row.plan.ownShotIds.includes(openings.shotId) || Boolean(storyShots(await this.deps.stories.get(user.id, row.storyId)).find((shot) => shot.id === openings.shotId)?.clipAssetId);
        await this.deps.edits.updateShot(user, row.storyId, openings.shotId, {
            description: opening.description, camera: opening.camera ?? "", characters: opening.characters ?? [], voiceover: opening.voiceover ?? "", dialogue: opening.dialogue ?? "",
            ...(played ? {} : { durationSec: naturalShotSeconds(line, this.deps.edits.shotLengths()) }),
        });
        // Noted at once: a start that is refused after this must not leave the plan saying something else than its script.
        return await this.db.replan(user.id, row.id, { ...row.plan, openings: { ...openings, chosen: number } }, row.state) ?? row;
    }

    /** What the video is about, as the user's photos show it: every picture it is in follows them. */
    private async withPhotos(user: UserRow, story: StoryRecord, photos: string[], kind: ProductionPlan["kind"], locale: string): Promise<StoryRecord> {
        const { t } = i18nFor(requestLocale({ query: locale }));
        try {
            return await this.deps.edits.updateCast(user, story.id, {
                kind: "character", name: t(kind === "ad" ? "common:videoPhotos.product" : "common:videoPhotos.subject"), refAssetIds: [...new Set(photos)],
                description: "What the user's photos show, and what this video is about. The same shape, colors, material and markings as there, in every shot it can be seen in.",
            });
        } catch (error) {
            if (error instanceof ApiError && error.code === "VALIDATION_FAILED") throw refuse("photos", Object.values(error.fields ?? {}).flat()[0] ?? "not_found");
            throw error;
        }
    }

    private lookSettings({ preset, refAssetIds, ...look }: z.infer<typeof lookInput>) {
        return { ...look, stylePreset: preset, styleRefAssetIds: refAssetIds };
    }

    /** An audio asset for the music asked for: null for none, undefined to leave it. */
    private async music(user: UserRow, music: string | undefined, apiKeyId?: string): Promise<string | null | undefined> {
        if (!music) return undefined;
        if (music === "none") return null;
        const builtin = BUILTIN_BGM_IDS.find((sound) => sound === music);
        return builtin ? (await builtinSound(this.deps, user, builtin, apiKeyId)).id : music;
    }

    /** The assistant's own script, with the pictures and videos it chose put in their shots. */
    private async saveScript(user: UserRow, story: StoryRecord, input: PlanScript) {
        const { edits } = this.deps;
        const script = withOwnNames(input, story);
        const lengths = edits.shotLengths();
        const given = script.scenes.flatMap((scene) => scene.shots);
        let saved = await edits.saveScript(user, story.id, {
            title: script.title, logline: script.logline, cast: script.cast, locations: script.locations, mode: "replace_all",
            scenes: script.scenes.map((scene, index) => ({
                title: scene.title || `${index + 1}`, location: scene.location,
                shots: scene.shots.map(({ pictureAssetId: _picture, videoAssetId: _video, startSec: _start, endSec: _end, videoOnComputer: _own, animate: _animate, ...shot }) => ({
                    ...shot, durationSec: shot.durationSec ?? naturalShotSeconds(shotVoiceLine(shot), lengths),
                })),
            })),
        });
        const ids = storyShots(saved).map((shot) => shot.id);
        for (const [index, shot] of given.entries()) saved = await this.useFiles(user, saved, ids[index]!, shot, `script.shots.${index}`);
        return { story: saved, shotPlans: given.map(({ animate, videoOnComputer }, index) => ({ shotId: ids[index]!, animate, videoOnComputer })) };
    }

    private async useFiles(user: UserRow, story: StoryRecord, shotId: string, files: { pictureAssetId?: string; videoAssetId?: string; startSec?: number; endSec?: number }, field: string): Promise<StoryRecord> {
        const { edits, stories } = this.deps;
        try {
            if (files.pictureAssetId) story = await edits.updateShot(user, story.id, shotId, { keyframeAssetId: files.pictureAssetId });
            if (files.videoAssetId) story = await stories.useClip(user, story.id, shotId, { assetId: files.videoAssetId, startSec: files.startSec, endSec: files.endSec });
        } catch (error) {
            // Says which shot's file is wrong, in the words the assistant used.
            if (error instanceof ApiError && error.code === "VALIDATION_FAILED") throw refuse(field, Object.values(error.fields ?? {}).flat()[0] ?? "not_found");
            throw error;
        }
        return story;
    }

    /** Has our text model write the whole script from the brief: the outline, then every scene's shots at the same time. */
    private async draft(pass: Pass, writing: ProductionWriting, story: StoryRecord): Promise<StoryRecord> {
        const { row, user } = pass, { note, plot } = writing;
        const { stories, edits } = this.deps;
        // Noted with what came of it; what was charged for an answer that couldn't be used is noted too.
        const options = { locale: writing.locale, apiKeyId: row.apiKeyId, charged: (credits: number) => { row.state.draftCredits += credits; } };
        // The plot and the rules come whole; what doesn't fit beside them is cut from the user's text.
        const rules = [plot, note].filter(Boolean).join("\n"), idea = cutText(`${cutText(story.idea, Math.max(200, STORY_LIMITS.ideaChars - rules.length - 1))}\n${rules}`, STORY_LIMITS.ideaChars);
        const context = (from: Pick<StoryRecord, "cast" | "locations"> & { scenes: StoryDraftContext["scenes"]; title?: string; logline?: string }) => ({
            title: from.title ?? story.title, logline: from.logline ?? story.logline, idea, aspect: story.aspect, targetSec: story.targetSec,
            contentLocale: story.contentLocale, style: story.style, scenes: from.scenes,
            cast: from.cast.map(({ id, name, description }) => ({ id, name, description })), locations: from.locations.map(({ id, name, description }) => ({ id, name, description })),
        });
        if (!writing.outline) {
            const { credits: _credits, ...outline } = await stories.draftOutlineFor(user, { story: context({ ...story, scenes: [], ...(writing.again ? { title: "", logline: "" } : {}) }) }, options);
            writing.outline = outline;
            await this.save(pass);
        }
        const { outline } = writing;
        const added = { refAssetIds: [], takes: [], locked: false };
        const cast = [...story.cast, ...outline.newCast.map((item) => ({ ...item, ...added }))];
        const locations = [...story.locations, ...outline.newLocations.map((item) => ({ ...item, ...added }))];
        const whole = context({ title: outline.title, logline: outline.logline, cast, locations, scenes: outline.scenes.map((scene, order) => ({ ...scene, order })) });
        const written: { title: string; summary: string; location?: string; shots: Record<string, unknown>[] }[] = [];
        // Three at a time, within what an account may run at once.
        const missing = outline.scenes.filter((scene) => !writing.shots[scene.id]);
        for (let index = 0; index < missing.length; index += 3) {
            const drafts = await Promise.allSettled(missing.slice(index, index + 3).map(async (scene) => { writing.shots[scene.id] = (await stories.draftShotsFor(user, { story: whole, sceneId: scene.id, note }, options)).shots; }));
            // Those that came are kept when another one failed.
            await this.save(pass);
            for (const draft of drafts) if (draft.status === "rejected") throw draft.reason;
        }
        const names = new Map(cast.map((item) => [item.id, item.name]));
        for (const scene of outline.scenes) written.push({
            title: scene.title, summary: scene.summary, location: locations.find((place) => place.id === scene.locationId)?.name,
            shots: writing.shots[scene.id]!.map(({ id: _id, characterIds, ...shot }) => ({ ...shot, characters: characterIds.flatMap((item) => names.get(item) ?? []) })),
        });
        // The user gave photos of what it is about: a writer who forgot it in every shot is corrected.
        const pictured = row.plan.fromPhotos ? story.cast.filter((person) => person.refAssetIds.length).map((person) => person.name) : [];
        const inShots = new Set(written.flatMap((scene) => scene.shots.flatMap((shot) => shot.characters as string[])));
        for (const name of pictured) if (!inShots.has(name)) for (const scene of written) for (const shot of scene.shots) (shot.characters as string[]).push(name);
        return edits.saveScript(user, story.id, {
            title: (writing.again ? outline.title : "") || story.title || outline.title, logline: outline.logline, mode: "replace_all", scenes: written,
            cast: outline.newCast.map(({ name, description }) => ({ name, description })), locations: outline.newLocations.map(({ name, description }) => ({ name, description })),
        });
    }

    // ── Starting, changing, stopping ──

    /** Starts it, or goes on where it stopped. Refused without a limit, or when even its cheapest version costs more. */
    async start(user: UserRow, input: unknown, { apiKeyId }: Options): Promise<ProductionRow> {
        const request = startSchema.parse(input);
        const { store, stories } = this.deps;
        let row = await this.get(user.id, request.id);
        // Still at it there: the server leaves the video to it a little longer.
        if (request.joiningOnComputer) return await this.db.keepForComputer(user.id, row.id, this.deps.now() + COMPUTER_GRACE_MS) ?? row;
        if (row.status === "running" || row.status === "writing") return row;
        if (row.status === "done") throw refuse("id", "already_done");
        // There is no plan to agree to yet: its script is written first, from where it was.
        if (row.state.writing) return this.written(await this.db.writeAgain(user.id, row.id) ?? row, 0);
        if (!request.maxCredits && (row.creditLimit === undefined || row.state.base === undefined)) throw refuse("maxCredits", "limit_required");
        if (request.opening) row = await this.open(user, row, request.opening);
        const story = await stories.get(user.id, row.storyId);
        const usage = await store.productionUsage(row.id);
        const used = usage.spent + usage.held;
        // Counted from the plan's first start, so giving the same number again allows nothing more.
        const base = row.state.base ?? used;
        const script = base === 0 ? row.state.draftCredits : 0;
        const creditLimit = request.maxCredits === undefined ? row.creditLimit! : base + Math.max(0, request.maxCredits - script);
        const left = creditLimit - used;

        let plan: ProductionPlan = { ...row.plan, joinOn: request.joinOn ?? row.plan.joinOn };
        if (request.version && request.version !== plan.version) {
            plan = { ...plan, version: request.version };
            plan.clipShotIds = chooseClips(story, plan, this.models, { most: left });
        }
        const priced = () => productionPrice(story, plan, this.models);
        let price = priced();
        if (price && price.total > left) {
            // The agreed limit comes first: fewer clips.
            plan.clipShotIds = this.fitting(story, plan, left);
            price = priced();
        }
        if (!price) throw new ApiError("MODEL_UNAVAILABLE");
        if (price.total > left) throw new ApiError("VIDEO_LIMIT_REACHED", { maxCredits: [`needs_at_least: ${used - base + script + price.total}`] });
        if (price.total > (await store.balance(user.id)).available) throw new ApiError("INSUFFICIENT_CREDITS", { maxCredits: [`price: ${price.total}`] });
        const key = apiKeyId ? await store.apiKeyUsage(apiKeyId, user.id) : undefined;
        if (key?.creditLimit !== undefined && key.creditLimit !== null && key.creditsUsed + price.total > key.creditLimit) throw new ApiError("API_KEY_LIMIT_REACHED");

        // The last look before anything is paid for: the story may have been changed since it was planned.
        const like = plan.formatId ? await this.deps.formats.find(user.id, plan.formatId) : undefined;
        if (like) await this.deps.formats.refuseCopies(user, like, storyTexts(story), apiKeyId);

        const approved = row.state.approved || row.waitingFor === "pictures";
        plan.askBeforeClips = !approved && price.clips > 0 && (request.showPicturesFirst ?? (row.state.base === undefined ? price.total > ASK_AGAIN_ABOVE_CREDITS : row.plan.askBeforeClips));
        const state: ProductionState = { ...newState(row.state.draftCredits), run: row.state.run + 1, draftCounted: true, base, ...(approved ? { approved } : {}), ...lasting(row),
            ...(request.maxCredits === undefined ? {} : { agreed: { credits: request.maxCredits, at: new Date(this.deps.now()).toISOString(), ...(apiKeyId ? { keyId: apiKeyId } : {}) } }) };
        const running = await this.db.start(user.id, row.id, { plan, state, creditLimit, apiKeyId });
        if (!running) return this.get(user.id, row.id);
        await this.advance(row.id);
        return this.get(user.id, row.id);
    }

    /** The plan's clips, the most important first, as long as they fit. */
    private fitting(story: StoryRecord, plan: ProductionPlan, most: number): string[] {
        const kept: string[] = [];
        for (const shotId of plan.clipShotIds) {
            const price = productionPrice(story, { ...plan, clipShotIds: [...kept, shotId] }, this.models);
            if (price && price.total <= most) kept.push(shotId);
        }
        return kept;
    }

    /** Changes a video that isn't being made, and plans only what the changes touch. Costs nothing until it is started again. */
    async change(user: UserRow, input: unknown, options: ChangeOptions): Promise<ProductionRow> {
        const request = changeSchema.parse(input);
        const { stories, edits } = this.deps;
        const already = options.requestKey && await this.db.ofRequest(user.id, options.requestKey);
        if (already) return already;
        const given = await this.get(user.id, request.id);
        if (given.status === "running" || given.status === "writing") throw refuse("id", "still_running");
        if (given.state.writing) throw refuse("id", "not_written");
        const like = given.plan.formatId ? await this.deps.formats.find(user.id, given.plan.formatId) : undefined;
        const written = shotTexts(request.shots ?? [], "shots");
        if (like && (request.title || written.some(({ text }) => text))) await this.deps.formats.refuseCopies(user, like, [{ field: "title", text: request.title ?? "" }, ...written], options.apiKeyId);
        const copied = request.copyInLanguage || request.copy ? await this.copy(user, given, request.copyInLanguage, request.shots ?? [], request.title, options) : undefined;
        const row = copied?.row ?? given;
        let story = await stories.get(user.id, row.storyId);
        const plan: ProductionPlan = { ...row.plan, version: request.version ?? row.plan.version, notes: {}, redo: { pictures: [...row.plan.redo.pictures], clips: [...row.plan.redo.clips] } };
        const redo = { pictures: new Set(plan.redo.pictures), clips: new Set(plan.redo.clips) };
        const animate = new Set<string>(), still = new Set<string>();

        const numbered = videoShots(story);
        const named = (shot: number | string, field: string) => {
            const found = typeof shot === "number" ? numbered[shot - 1] : numbered.find((item) => item.id === (copied?.ids.get(shot) ?? shot));
            if (!found) throw refuse(field, "no_such_shot");
            return found;
        };
        for (const [index, { shot: name, note, redo: again, animate: moving, videoOnComputer, pictureAssetId, videoAssetId, startSec, endSec, ...words }] of (request.shots ?? []).entries()) {
            const field = `shots.${index}`, shot = named(name, field);
            // In a copy the pictures stay, and its words were translated when it was made.
            const changes = request.copyInLanguage ? { remove: words.remove } : words;
            if (Object.values(changes).some((value) => value !== undefined)) story = await edits.updateShot(user, story.id, shot.id, changes);
            // The card has become an ordinary shot, or is gone.
            if (shot.id === plan.cardShotId) delete plan.cardShotId;
            if (changes.remove) continue;
            if (pictureAssetId || videoAssetId) {
                story = await this.useFiles(user, story, shot.id, { pictureAssetId, videoAssetId, startSec, endSec }, field);
                redo.pictures.delete(shot.id);
                redo.clips.delete(shot.id);
            }
            if (note) plan.notes[shot.id] = note;
            const shows = !request.copyInLanguage && !pictureAssetId && !videoAssetId && (words.description !== undefined || words.characters !== undefined || Boolean(note));
            if (again === "picture" || (shows && again !== "clip")) redo.pictures.add(shot.id);
            if (again || shows || (words.camera !== undefined && shot.clipAssetId)) redo.clips.add(shot.id);
            // A clip made for a shorter line would cut the new one off.
            const now = storyShots(story).find((item) => item.id === shot.id);
            if (now?.clipAssetId && !videoAssetId && !now.voiceAssetId && spokenSeconds(shotVoiceLine(now)) + 0.2 > (now.clipSec ?? now.durationSec)) redo.clips.add(shot.id);
            if (moving !== undefined) (moving ? animate : still).add(shot.id);
            if (videoOnComputer !== undefined) plan.ownShotIds = [...plan.ownShotIds.filter((item) => item !== shot.id), ...(videoOnComputer ? [shot.id] : [])];
        }
        const music = await this.music(user, request.music, options.apiKeyId);
        const settings = { ...(request.look ? this.lookSettings(request.look) : {}), voice: request.voice, captions: request.captions, musicAssetId: music, title: request.copyInLanguage ? undefined : request.title };
        if (Object.values(settings).some((value) => value !== undefined)) story = await edits.updateSettings(user, story.id, settings);

        const shots = videoShots(story);
        const known = new Set(shots.map((shot) => shot.id));
        if (plan.openings) {
            const { shotId, chosen, list } = plan.openings;
            // The opening in the script is what it says now; once another shot comes first there is nothing to choose.
            if (shots[0]?.id !== shotId) delete plan.openings;
            else plan.openings = { shotId, chosen, list: list.map((opening, index) => index === chosen - 1 ? openingOf(story, shots[0]!) : opening) };
        }
        if (request.look) {
            // A new look is for everything that was drawn, people included; the user's own photos and videos stay as they are.
            for (const shot of shots) if (shot.takes.some((take) => take.assetId === shot.keyframeAssetId)) redo.pictures.add(shot.id);
            for (const person of story.cast) {
                if (!person.refAssetIds.length || person.locked || !person.refAssetIds.every((item) => person.takes.some((take) => take.assetId === item))) continue;
                story = await edits.updateCast(user, story.id, { kind: "character", id: person.id, refAssetIds: [] });
                plan.sheetIds = [...new Set([...plan.sheetIds, person.id])];
            }
        }
        const had = new Set(numbered.filter((shot) => shot.clipAssetId).map((shot) => shot.id));
        plan.redo = {
            pictures: shots.filter((shot) => redo.pictures.has(shot.id) && shot.keyframeAssetId).map((shot) => shot.id),
            clips: shots.filter((shot) => shot.clipAssetId && had.has(shot.id) && (redo.clips.has(shot.id) || redo.pictures.has(shot.id))).map((shot) => shot.id),
        };
        plan.ownShotIds = plan.ownShotIds.filter((item) => known.has(item));
        plan.sheetIds = plan.sheetIds.filter((item) => story.cast.some((person) => person.id === item));
        // Shots that moved keep moving; more only when asked for.
        const moving = [...plan.redo.clips, ...plan.redo.pictures.filter((item) => had.has(item)), ...animate];
        const more = request.version && request.version !== "pictures" ? chooseClips(story, plan, this.models, { most: request.maxCredits ?? Infinity, animate: moving, still: [...still] }) : [];
        const wanted = [...new Set([...moving, ...more, ...(request.version === "pictures" ? [] : plan.clipShotIds)])].filter((item) => known.has(item) && !still.has(item));
        plan.clipShotIds = wanted;
        if (request.maxCredits) plan.clipShotIds = this.fitting(story, plan, request.maxCredits);
        const updated = await this.db.replan(user.id, row.id, plan, { ...newState(row.state.draftCredits), run: row.state.run, draftCounted: row.state.draftCounted, ...lasting(row) });
        if (!updated) throw refuse("id", "still_running");
        return updated;
    }

    /** The same video again, perhaps in another language: a story of its own with the same pictures and clips, and the lines the assistant translated. */
    private async copy(user: UserRow, from: ProductionRow, language: string | undefined, lines: NonNullable<z.infer<typeof changeSchema>["shots"]>, title: string | undefined, { locale, apiKeyId, requestKey, draftCredits }: ChangeOptions): Promise<{ row: ProductionRow; ids: ReadonlyMap<string, string> }> {
        const { stories, edits } = this.deps;
        const source = await stories.get(user.id, from.storyId);
        const shots = storyShots(source);
        const visible = videoShots(source);
        // Without another language the words are changed afterwards, like everything else.
        const line = (shot: Shot) => !language ? undefined : lines.find((item) => item.shot === shot.id || (typeof item.shot === "number" && visible[item.shot - 1]?.id === shot.id));
        const missing = !language ? [] : visible.flatMap((shot, index) => shotVoiceLine(shot) && !(line(shot)?.voiceover ?? line(shot)?.dialogue) ? [index + 1] : []);
        if (missing.length) throw refuse("shots", `untranslated: ${missing.join(", ")}`);
        const started = await stories.create(user, { idea: source.idea, title: title ?? source.title, previousStoryId: source.id, targetSec: source.targetSec, contentLocale: language ?? source.contentLocale }, { locale });
        try {
            const names = new Map(source.cast.map((person) => [person.id, person.name])), places = new Map(source.locations.map((place) => [place.id, place.name]));
            let story = await edits.saveScript(user, started.id, {
                logline: source.logline, mode: "replace_all",
                scenes: source.scenes.map((scene) => ({
                    title: scene.title, summary: scene.summary, location: scene.locationId ? places.get(scene.locationId) : undefined,
                    shots: scene.shots.map((shot) => {
                        const words = line(shot);
                        return {
                            description: shot.description, camera: shot.camera, durationSec: shot.durationSec, transition: shot.transition, characters: shot.characterIds.flatMap((item) => names.get(item) ?? []),
                            voiceover: words ? words.voiceover : shot.voiceover, dialogue: words ? words.dialogue : shot.dialogue,
                        };
                    }),
                })),
            });
            const ids = storyShots(story).map((shot) => shot.id);
            for (const [index, shot] of shots.entries()) {
                const picks = { keyframeAssetId: shot.keyframeAssetId, hidden: shot.hidden || undefined };
                if (Object.values(picks).some((value) => value !== undefined)) story = await edits.updateShot(user, story.id, ids[index]!, picks);
                if (shot.clipAssetId) story = await edits.updateShot(user, story.id, ids[index]!, { clipAssetId: shot.clipAssetId, ...(shot.clipTrim ? { clipTrim: { startSec: shot.clipTrim.startSec, endSec: shot.clipTrim.endSec } } : {}) });
            }
            // The same files are the same takes: a line that stays isn't read again, and what was drawn here is still known as that.
            const inUse = (shot: Shot) => [shot.takes, shot.voiceTakes, shot.clipTakes].flatMap((takes) => takes.find((take) => take.selected) ?? []);
            await this.deps.store.copyStoryTakes(source.id, story.id, [
                ...shots.flatMap((shot, index) => inUse(shot).map((take) => ({ id: take.id, targetId: ids[index]! }))),
                ...[...source.cast, ...source.locations].flatMap((item) => item.takes.filter((take) => take.selected).map((take) => ({ id: take.id, targetId: item.id }))),
            ]);
            const moved = (list: string[]) => list.flatMap((item) => ids[shots.findIndex((shot) => shot.id === item)] ?? []);
            const { cardShotId, openings: _openings, ...plan } = from.plan, [card] = moved(cardShotId ? [cardShotId] : []);
            const versionOf = plan.versionOf ?? from.id, versions = await this.db.versions(user.id, versionOf), scriptKeyId = plan.scriptKeyId ?? from.madeByKeyId;
            const row = await this.db.create({
                userId: user.id, apiKeyId, storyId: story.id, requestKey, state: newState(draftCredits),
                plan: { ...plan, ownStory: true, versionOf, versionNumber: Math.max(1, ...versions.map((version) => version.plan.versionNumber ?? 1)) + 1, ...(language ? { inLanguage: language } : {}), ...(scriptKeyId && !plan.writtenHere && !plan.pasted ? { scriptKeyId } : {}), ...(card ? { cardShotId: card } : {}), sheetIds: [], clipShotIds: [], ownShotIds: moved(plan.ownShotIds), redo: { pictures: [], clips: [] }, notes: {}, askBeforeClips: false },
            });
            // The same change came twice at once: the other one goes on.
            if (!row) throw new ApiError("RATE_LIMITED");
            return { row, ids: new Map(shots.map((shot, index) => [shot.id, ids[index]!])) };
        } catch (error) {
            await stories.delete(user.id, started.id).catch(() => undefined);
            throw error;
        }
    }

    /** Stops it: what is made stays in the story, and what is being made is canceled and not charged. */
    async stop(user: UserRow, productionId: string): Promise<ProductionRow> {
        const row = await this.get(user.id, productionId);
        const stopped = await this.db.stop(user.id, row.id);
        if (stopped) await this.cancelJobs(user, row.id);
        return this.get(user.id, row.id);
    }

    private async cancelJobs(user: UserRow, productionId: string): Promise<void> {
        for (const jobId of await this.db.openJobs(productionId)) {
            // One too many canceled videos today: it finishes, and is kept.
            await this.deps.jobs.cancel(jobId, user.id).catch(() => undefined);
        }
    }

    /** The local app joined the video on the user's computer, where it now is. A render the server had begun meanwhile is canceled. */
    async joinedOnComputer(user: UserRow, productionId: string, durationSec: number): Promise<ProductionRow> {
        const row = await this.get(user.id, productionId);
        if (row.status === "done") return row;
        if (row.step !== "render") throw refuse("id", "not_ready_to_join");
        const story = await this.deps.stories.get(user.id, row.storyId);
        // Shots that played the user's own files have no picture in the account, and need none.
        const shown = (shot: Shot): Shot => row.plan.ownShotIds.includes(shot.id) ? { ...shot, keyframeAssetId: shot.keyframeAssetId ?? shot.id } : shot;
        const warnings = finishedWarnings({ ...story, scenes: story.scenes.map((scene) => ({ ...scene, shots: scene.shots.map(shown) })) }, durationSec);
        const done = await this.db.joined(user.id, row.id, { ...row.state, joinedSec: durationSec, finished: { joinedSec: durationSec }, warnings: [...row.state.warnings, ...warnings] });
        if (done) await this.cancelJobs(user, row.id);
        if (done) void this.deps.push?.productionFinished({ userId: user.id, storyId: row.storyId, productionId: row.id, title: story.title || story.idea });
        return this.get(user.id, row.id);
    }

    // ── Making it ──

    private advancing: Promise<void> | null = null;
    private again = false;

    /** Moves every running production on. Called by the job runner every few seconds and whenever a job finishes. */
    advanceAll(): Promise<void> {
        if (this.advancing) {
            this.again = true;
            return this.advancing;
        }
        this.advancing = (async () => {
            do {
                this.again = false;
                const open = await this.db.open(), ids = open.flatMap(({ id, writing }) => writing ? [] : [id]);
                // Text takes its time: nothing else waits for it.
                for (const { id, writing } of open) if (writing) void this.write(id);
                for (let index = 0; index < ids.length; index += AT_ONCE) await Promise.all(ids.slice(index, index + AT_ONCE).map((item) => this.advance(item)));
            } while (this.again);
        })().finally(() => { this.advancing = null; });
        return this.advancing;
    }

    /** As far as one production gets now: until it waits for jobs, for the user, or is finished. */
    private async advance(productionId: string): Promise<void> {
        const lease = randomUUID();
        const row = await this.db.claim(productionId, lease, LEASE_MS);
        if (!row) return;
        // Its script has to be written first: whoever does that takes the lease itself.
        if (row.status === "writing") return this.db.release(productionId, lease);
        const { store, log } = this.deps;
        try {
            const user = await store.getUser(row.userId);
            const pass: Pass = { row, user: user!, lease };
            if (!user || await this.isClosed(pass)) return await this.save(pass, { status: "stopped" });
            try {
                for (;;) {
                    const story = await store.getStory(user.id, row.storyId);
                    if (!story) return;
                    const moved = await this.step(pass, story);
                    row.state.broken = undefined;
                    await this.save(pass);
                    if (row.status === "done") void this.deps.push?.productionFinished({ userId: user.id, storyId: story.id, productionId: row.id, title: story.title || story.idea });
                    if (!moved) return;
                }
            } catch (error) {
                await this.interrupted(pass, error);
            }
        } catch (error) {
            if (!(error instanceof Lost)) log.error("[productions] a step broke", { productionId, error });
        } finally {
            await this.db.release(productionId, lease).catch(() => undefined);
        }
    }

    private async save({ row, lease }: Pass, changes: Partial<Pick<ProductionRow, "status" | "step" | "waitingFor" | "errorCode">> = {}): Promise<void> {
        Object.assign(row, changes);
        if (!(await this.db.save(row, lease, LEASE_MS))) throw new Lost();
    }

    /** Why it can't go on now: something the user must do, something that can't be made, or a fault of ours, which gets more tries. */
    private async interrupted(pass: Pass, error: unknown): Promise<void> {
        const { row, user } = pass;
        if (error instanceof Lost) throw error;
        const waitingFor = error instanceof Halt ? error.waitingFor : error instanceof ApiError ? WAITS[error.code] : undefined;
        const errorCode = error instanceof Halt ? error.errorCode : error instanceof ApiError ? error.code : undefined;
        // A story changed at the same moment is simply read again on the next pass.
        if (errorCode === "STORY_CHANGED" || errorCode === "RATE_LIMITED") return this.save(pass);
        if (error instanceof Halt && !waitingFor && !errorCode) return this.save(pass, { status: "stopped" });
        if (!waitingFor && !errorCode) {
            row.state.broken = (row.state.broken ?? 0) + 1;
            await this.save(pass, row.state.broken >= MAX_BROKEN ? { status: "failed", errorCode: "INTERNAL" } : {});
            this.deps.log.error("[productions] a step broke", { productionId: row.id, step: row.step, error });
            if (row.status !== "failed") return;
        } else await this.save(pass, waitingFor ? { status: "waiting", waitingFor } : { status: "failed", errorCode });
        const story = await this.deps.store.getStory(user.id, row.storyId);
        void this.deps.push?.productionStopped({ userId: user.id, storyId: row.storyId, productionId: row.id, title: story?.title || story?.idea || "", why: row.status === "waiting" ? row.waitingFor! : "failed", errorCode: row.errorCode });
    }

    private part(row: ProductionRow, kind: PartKind, target: string): ProductionPart {
        return row.state.parts[`${kind}:${target}`] ??= { jobs: [], tries: 0 };
    }

    /** One step of the plan. True when it is finished and the next can begin at once. */
    private async step(pass: Pass, story: StoryRecord): Promise<boolean> {
        const { row } = pass;
        const next = (step: ProductionRow["step"]) => { row.step = step; return true; };
        switch (row.step) {
            case "planned":
            case "cast": return await this.makeSheets(pass, story) && next("pictures");
            case "pictures": return await this.makePictures(pass, story) && next("voice");
            case "voice": return await this.makeVoices(pass, story) && next("clips");
            case "clips": return await this.makeClips(pass, story) && next("render");
            case "render": return await this.join(pass, story) && next("check");
            case "check": await this.finish(pass, story); return false;
            default: return false;
        }
    }

    /**
     * Makes one part for each target, as many at once as the account may run: follows the jobs it started, tries a failed one once
     * more, and gives up after that. True once all are made or given up.
     */
    private async make(pass: Pass, kind: PartKind, targets: string[], how: {
        start: (target: string, options: { locale: string; apiKeyId?: string; productionId: string; idempotencyKey: string }) => Promise<{ jobId: string }>;
        /** Already being made: by the user, or since before this was started again. */
        running?: (target: string) => boolean;
        waitFor?: (target: string) => boolean;
        made?: (target: string, asset: AssetRow | undefined) => Promise<unknown>;
        /** Tries a target the safety check refused in another way. False when there is none. */
        reword?: (target: string) => Promise<boolean>;
        /** Codes that end this part instead of the whole production. */
        optional?: boolean;
    }): Promise<boolean> {
        const { row, user } = pass;
        const { store } = this.deps;
        const jobs = new Map<string, JobRow>((await store.jobsByIds(user.id, targets.flatMap((target) => this.part(row, kind, target).jobs.slice(-1)))).map((job) => [job.id, job]));
        let open = false, full = false;
        const failed = async (target: string, part: ProductionPart, code: ApiErrorCode) => {
            const retry = RETRIED.has(code) && !part.retried;
            if (retry) part.retried = true;
            const again = retry || (code === "MODERATION_BLOCKED" && how.reword ? await how.reword(target) : false);
            if (again) part.tries++;
            else part.gaveUp = code;
            return again;
        };
        for (const target of targets) {
            const part = this.part(row, kind, target);
            if (part.done || part.gaveUp) continue;
            const last = jobs.get(part.jobs.at(-1) ?? "");
            if (last && (last.status === "queued" || last.status === "running")) { open = true; continue; }
            if (last?.status === "succeeded") {
                await how.made?.(target, (await store.assetsForJobs([last.id]))[0]);
                part.done = true;
                await this.save(pass);
                continue;
            }
            if (last && part.seen !== last.id) {
                part.seen = last.id;
                // The user stopped this one themself: it isn't made again behind their back.
                if (last.status === "canceled") {
                    if (kind === "render") throw new Halt();
                    part.gaveUp = "NOT_FOUND";
                    continue;
                }
                if (!(await failed(target, part, last.errorCode ?? "PROVIDER_FAILED"))) continue;
            }
            if (!part.jobs.length && how.running?.(target)) { open = true; continue; }
            if (full || how.waitFor?.(target)) { open = true; continue; }
            for (;;) {
                const idempotencyKey = `${row.id}:${row.state.run}:${kind}:${target}:${part.tries}`;
                try {
                    part.jobs.push((await how.start(target, { locale: user.locale, apiKeyId: row.apiKeyId, productionId: row.id, idempotencyKey })).jobId);
                    open = true;
                    await this.save(pass);
                } catch (error) {
                    if (!(error instanceof ApiError)) throw error;
                    if (error.code === "RATE_LIMITED") { full = open = true; break; }
                    if (error.code === "IDEMPOTENCY_KEY_REUSED") {
                        // Started before this server took over, from the story as it was then.
                        const earlier = await store.jobByIdempotencyKey(user.id, idempotencyKey);
                        if (earlier) part.jobs.push(earlier.id);
                        open = true;
                        break;
                    }
                    if (error.code === "STORY_CHANGED" || (!how.optional && WAITS[error.code]) || error.code === "ACCOUNT_SUSPENDED") throw error;
                    if (await failed(target, part, error.code)) continue;
                }
                break;
            }
        }
        return !open;
    }

    private warn(row: ProductionRow, warning: ProductionWarning): void {
        const text = JSON.stringify(warning);
        if (!row.state.warnings.some((known) => JSON.stringify(known) === text)) row.state.warnings.push(warning);
    }

    /** One drawing of each person or product that has none, which their shots then follow. */
    private async makeSheets(pass: Pass, story: StoryRecord): Promise<boolean> {
        const { row, user } = pass;
        const { stories, edits } = this.deps;
        const people = [...story.cast.map((item) => ({ item, target: "character" as const })), ...story.locations.map((item) => ({ item, target: "location" as const }))]
            .filter(({ item }) => row.plan.sheetIds.includes(item.id) && (!item.refAssetIds.length || this.part(row, "sheet", item.id).jobs.length));
        const of = (target: string) => people.find(({ item }) => item.id === target)!;
        const finished = await this.make(pass, "sheet", people.map(({ item }) => item.id), {
            optional: true,
            start: (target, options) => stories.generateSheet(user, story.id, { target: of(target).target, targetId: target }, options),
            running: (target) => of(target).item.takes.some(takeIsRunning),
            made: async (target, asset) => asset && edits.updateCast(user, story.id, { kind: of(target).target, id: target, refAssetIds: [asset.id] }),
        });
        for (const { item } of people) if (this.part(row, "sheet", item.id).gaveUp) this.warn(row, { code: "look_may_differ", value: item.name });
        return finished;
    }

    private async makePictures(pass: Pass, story: StoryRecord): Promise<boolean> {
        const { row, user } = pass;
        const { stories, edits } = this.deps;
        const targets = picturesToMake(story, row.plan).map((shot) => shot.id);
        const shotOf = (target: string) => storyShots(story).find((shot) => shot.id === target)!;
        const finished = await this.make(pass, "picture", targets, {
            start: (target, options) => stories.generateKeyframe(user, story.id, target, { note: row.plan.notes[target] }, { ...options, outdated: row.plan.redo.pictures }),
            running: (target) => shotOf(target).takes.some(takeIsRunning),
            // The rest of a scene is drawn after its main picture, which they follow.
            waitFor: (target) => Boolean(pictureToWaitFor(story.scenes.find((scene) => scene.shots.some((shot) => shot.id === target))!, shotOf(target), (shot) => {
                if (!targets.includes(shot.id)) return hasPicture(shot) ? "there" : undefined;
                const { done, gaveUp, retried } = this.part(row, "picture", shot.id);
                // One that is tried again no longer leads: the scene doesn't wait for both tries, and it follows the next.
                return done ? "there" : gaveUp || retried ? "failed" : "coming";
            })),
            made: async (target, asset) => {
                // The newest finished take is a shot's picture by itself, unless another was picked for it.
                if (asset && shotOf(target).keyframeAssetId) await edits.updateShot(user, story.id, target, { keyframeAssetId: asset.id });
                row.plan.redo.pictures = row.plan.redo.pictures.filter((item) => item !== target);
            },
            reword: (target) => this.reword(pass, story, shotOf(target)),
        });
        if (!finished) return false;
        const now = await stories.get(user.id, story.id);
        const shots = videoShots(now);
        const empty = shots.filter((shot) => !shot.keyframeAssetId && !shot.clipAssetId && !row.plan.ownShotIds.includes(shot.id));
        for (const shot of empty) {
            const at = shots.indexOf(shot);
            // The nearest picture, the one before first: the line is still heard over something that fits.
            const near = shots.map((other, index) => ({ picture: other.keyframeAssetId, far: Math.abs(index - at) + (index > at ? 0.5 : 0) })).filter((other) => other.picture).sort((a, b) => a.far - b.far)[0];
            const code = this.part(row, "picture", shot.id).gaveUp;
            if (!near) throw new Halt(undefined, code ?? "PROVIDER_FAILED");
            await edits.updateShot(user, story.id, shot.id, { keyframeAssetId: near.picture });
            this.warn(row, { code: "neighbour_picture", shot: this.numberOf(now, shot.id), ...(code === "MODERATION_BLOCKED" ? { refused: true } : {}) });
        }
        for (const target of row.plan.redo.pictures) if (this.part(row, "picture", target).gaveUp) this.warn(row, { code: "old_picture_kept", shot: this.numberOf(now, target) });
        row.plan.redo.pictures = [];
        return true;
    }

    private numberOf(story: StoryRecord, shotId: string): number {
        return videoShots(story).findIndex((shot) => shot.id === shotId) + 1;
    }

    /** Has a refused shot described again, once. */
    private async reword(pass: Pass, story: StoryRecord, shot: Shot): Promise<boolean> {
        const { row, user } = pass;
        const { stories, edits } = this.deps;
        if (row.state.reworded.includes(shot.id)) return false;
        row.state.reworded.push(shot.id);
        try {
            const description = await stories.harmlessShot(user, story, shot, { locale: user.locale, apiKeyId: row.apiKeyId, productionId: row.id });
            if (description === shot.description) return false;
            await edits.updateShot(user, story.id, shot.id, { description });
            delete row.plan.notes[shot.id];
            this.warn(row, { code: "reworded", shot: this.numberOf(story, shot.id), value: description });
            await this.save(pass);
            return true;
        } catch (error) {
            if (!(error instanceof ApiError)) throw error;
            return false;
        }
    }

    private async makeVoices(pass: Pass, story: StoryRecord): Promise<boolean> {
        const { user } = pass;
        const shots = voicesToMake(story);
        return this.make(pass, "voice", shots.map((shot) => shot.id), {
            start: (target, options) => this.deps.stories.generateVoiceLine(user, story.id, target, options),
            running: (target) => shots.find((shot) => shot.id === target)!.voiceTakes.some(takeIsRunning),
        });
    }

    private async makeClips(pass: Pass, story: StoryRecord): Promise<boolean> {
        const { row, user } = pass;
        const { stories, edits } = this.deps;
        const { plan, state } = row;
        if (!state.clipsSettled) {
            if (plan.askBeforeClips && !state.approved && clipsToMake(story, plan).length) throw new Halt("pictures");
            await this.settleClips(pass, story);
            state.clipsSettled = true;
            await this.save(pass);
            story = await stories.get(user.id, story.id);
        }
        const shots = storyShots(story);
        const chosen = new Set(plan.clipShotIds);
        const targets = clipsToMake(story, plan).map((shot) => shot.id);
        // In the video's order, so that a shot which goes on from the one before finds its clip.
        const order = shots.filter((shot) => targets.includes(shot.id)).map((shot) => shot.id);
        const shotOf = (target: string) => shots.find((shot) => shot.id === target)!;
        const ended = (target: string) => { const part = this.part(row, "clip", target); return Boolean(part.done || part.gaveUp); };
        const finished = await this.make(pass, "clip", order, {
            optional: true,
            start: (target, options) => stories.generateClip(user, story.id, target, { note: plan.notes[target] }, options),
            running: (target) => shotOf(target).clipTakes.some(takeIsRunning),
            waitFor: (target) => {
                const before = continuesFrom(shots, shotOf(target));
                return Boolean(before && chosen.has(before.id) && order.includes(before.id) && !ended(before.id));
            },
            made: async (target, asset) => {
                if (asset && shotOf(target).clipAssetId) await edits.updateShot(user, story.id, target, { clipAssetId: asset.id });
                plan.redo.clips = plan.redo.clips.filter((item) => item !== target);
            },
            reword: (target) => this.reword(pass, story, shotOf(target)),
        });
        if (!finished) return false;
        for (const target of order) {
            const code = this.part(row, "clip", target).gaveUp;
            if (code) this.warn(row, { code: code === "MODERATION_BLOCKED" ? "clip_refused" : WAITS[code] ? "clip_over_limit" : "clip_failed", shot: this.numberOf(story, target) });
        }
        plan.redo.clips = [];
        return true;
    }

    /**
     * Before the first clip is paid for: the voices' real lengths are known now, so each clip gets the length its line needs, and those
     * that no longer fit the limit, the balance or the key's cap stay pictures. What joining the video costs is always kept aside.
     */
    private async settleClips(pass: Pass, story: StoryRecord): Promise<void> {
        const { row, user } = pass;
        const { store, edits } = this.deps;
        const { plan } = row;
        const model = storyVideoModel(this.models);
        const wanted = clipsToMake(story, plan);
        if (!wanted.length) return;
        const [{ spent, held }, { available }, key] = await Promise.all([store.productionUsage(row.id), store.balance(user.id), row.apiKeyId ? store.apiKeyUsage(row.apiKeyId, user.id) : undefined]);
        const joining = joiningCredits(plannedLength(story, plan, this.models), videoShots(story).length);
        let left = Math.min(row.creditLimit! - spent - held, available, key?.creditLimit ? key.creditLimit - key.creditsUsed : Infinity) - joining;
        const kept: string[] = [], short: number[] = [], long: number[] = [];
        for (const shot of wanted) {
            const length = model ? lengthForVoice(shot, this.models) : null;
            const price = length === null ? null : shotClipCredits(model!, { durationSec: length });
            if (length === null || price === null) { long.push(this.numberOf(story, shot.id)); continue; }
            if (price > left) { short.push(this.numberOf(story, shot.id)); continue; }
            left -= price;
            kept.push(shot.id);
            if (length !== shot.durationSec) await edits.updateShot(user, story.id, shot.id, { durationSec: length });
        }
        plan.clipShotIds = plan.clipShotIds.filter((item) => kept.includes(item));
        for (const shot of short.sort((a, b) => a - b)) this.warn(row, { code: "clip_over_limit", shot });
        for (const shot of long.sort((a, b) => a - b)) this.warn(row, { code: "line_too_long", shot });
    }

    private async join(pass: Pass, story: StoryRecord): Promise<boolean> {
        const { row, user } = pass;
        const { stories, devices, now } = this.deps;
        const { plan, state } = row;
        if (plan.joinOn === "computer" || plan.ownShotIds.length) {
            state.joinBy ??= now() + COMPUTER_GRACE_MS;
            if (now() < state.joinBy) return false;
            // The server can't play files it doesn't have.
            if (plan.ownShotIds.length) throw new Halt("computer");
        }
        const video = storyRenderPlan(story, plan.resolution);
        // Too long for the server: the user's web app makes it, now or, once it is open, when they say so.
        const large = video && !fitsServer({ durationSec: video.durationSec, clips: video.request.clips.length, captions: video.request.captions?.length });
        const begun = this.part(row, "render", "video").jobs.length > 0;
        if (large && !begun && !(await devices.available(user.id, plan.resolution))) throw new Halt("computer");
        const place = large ? "device" : plan.joinOn === "device" || plan.joinOn === "server" ? plan.joinOn : "auto";
        const finished = await this.make(pass, "render", ["video"], {
            start: async (_target, options) => {
                try {
                    return await stories.renderStory(user, story.id, { resolution: plan.resolution, renderOn: place, notify: true }, options);
                } catch (error) {
                    if (error instanceof ApiError && Object.values(error.fields ?? {}).flat().includes("no_renderer")) throw new Halt("renderer");
                    throw error;
                }
            },
        });
        const { gaveUp } = this.part(row, "render", "video");
        if (gaveUp) throw new Halt(undefined, gaveUp);
        return finished;
    }

    private async finish(pass: Pass, story: StoryRecord): Promise<void> {
        const { row } = pass;
        const jobId = this.part(row, "render", "video").jobs.at(-1);
        const [asset] = jobId ? await this.deps.store.assetsForJobs([jobId]) : [];
        row.state.finished = { jobId };
        for (const warning of finishedWarnings(story, asset?.durationSec)) this.warn(row, warning);
        row.step = "done";
        row.status = "done";
    }
}

/** One of Fantasmai's own sounds as the user's asset, saved once. */
export async function builtinSound({ store, assets }: { store: Store; assets: AssetService }, user: UserRow, sound: BuiltinAudioId, apiKeyId?: string): Promise<AssetRow> {
    const track = builtinAudioTrack(sound), modelId = `builtin:${sound}`;
    return await store.builtinAsset(user.id, modelId)
        ?? await assets.save(user.id, synthesizeBuiltinAudio(sound), { kinds: ["audio"], apiKeyId, about: { modelId, prompt: `Fantasmai ${track.kind === "bgm" ? "music" : "sound effect"}: ${sound}`, durationSec: track.durationSec } });
}
