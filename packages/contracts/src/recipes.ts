import { z } from "zod";
import { BUILTIN_BGM_IDS } from "./builtin-audio";
import { aspectRatioSchema, speechVoiceSchema } from "./catalog";
import { PRODUCTION_KINDS, PRODUCTION_VERSIONS } from "./productions";
import { STORY_LIMITS } from "./story";

// Same text fields in local RECIPE.md and account recipes.
export const RECIPE_TEXT_LIMITS = { title: 80, description: 400, steps: 30_000 } as const;
export const RECIPE_SECRET = /\b(?:fm_[\w-]{20,}|sk-[\w-]{20,}|AIza[\w-]{30,}|gh[pousr]_\w{30,}|AKIA[0-9A-Z]{16}|xox[abprs]-[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
/** A path with the user's name on it; "work/home/school" isn't one. */
export const RECIPE_PATH = /(?<!\w)(?:[A-Za-z]:)?[\\/]+(?:[Uu]sers|home)[\\/]+[^\\/\s"'`<>]+/;
export const RECIPE_EMAIL = /[\w.+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i;
/** The id of one file, video, study, format or job. */
export const RECIPE_FILE_ID = /\b(?:m|l|v|st|f|pv|sb|job|a)_[0-9a-f]{8,}\b/;

const label = z.string().trim().min(1);
export const accountRecipeId = label.describe("Private account recipe id from list_account_recipes.");
export const recipeVersion = z.number().int().positive();
export const recipeDefaults = z.object({
    kind: z.enum(PRODUCTION_KINDS).optional(),
    targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).optional(),
    language: z.string().min(2).max(35).optional(),
    aspectRatio: aspectRatioSchema.optional(),
    voice: speechVoiceSchema.optional(),
    captions: z.enum(["off", "viral", "karaoke", "drama", "minimal"]).optional(),
    music: z.enum([...BUILTIN_BGM_IDS, "none"]).optional(),
    version: z.enum(PRODUCTION_VERSIONS).optional().describe("How much moves, as in plan_video."),
    look: z.object({
        preset: label.max(40).optional(), palette: label.max(300).optional(), lighting: label.max(300).optional(),
        lens: label.max(300).optional(), avoid: label.max(300).optional(),
    }).strict().optional(),
}).strict();

/** Only reusable creative directions and supported settings. Episode values, files and spending stay outside the recipe. */
export const accountRecipeSchema = z.object({
    title: label.max(RECIPE_TEXT_LIMITS.title).describe("A name for the format, independent of this episode."),
    description: label.max(RECIPE_TEXT_LIMITS.description).describe("When to use it, what the user might call it, and what it makes."),
    steps: label.max(RECIPE_TEXT_LIMITS.steps).describe("Reusable directions in order, including creative rules and what to check. Omit sample facts, private details, file ids, links and code."),
    category: label.optional(),
    inputs: z.array(z.object({
        name: label, optional: z.boolean().optional(), help: label.optional(),
    }).strict()).optional().describe("Things that change per episode. Give each a distinct name, e.g. country."),
    defaults: recipeDefaults.optional(),
    requires: z.array(z.enum(["images", "clips", "voice", "music", "captions", "footage", "custom_graphics", "local_files"])).optional()
        .describe("Essential techniques. Use custom_graphics for animated maps, 3D explainers, countdowns, code or layered overlays requiring a computer."),
    formatId: label.optional().describe("Keep the source format for a studied reference, so the same originality checks apply."),
    exampleVideoId: label.optional().describe("Optional finished video in this account, only when the user wants to keep it as an example."),
}).strict();
export type AccountRecipe = z.infer<typeof accountRecipeSchema>;

/** A saved version, which may name a voice, track or field that Fantasmai has no more: those are left out and named. Saving stays strict. */
export function readSavedRecipe(content: unknown): { recipe: AccountRecipe; leftOut: string[] } {
    const saved = structuredClone(content), leftOut: string[] = [];
    for (;;) {
        const read = accountRecipeSchema.safeParse(saved);
        if (read.success) return { recipe: read.data, leftOut };
        // The last first, so that places in a list stay right while others go.
        const gone = read.error.issues.flatMap((issue) => issue.code === "unrecognized_keys" ? issue.keys.map((key) => [...issue.path, key]) : [issue.path]).reverse();
        for (const path of gone) {
            const key = path.at(-1)!, holder = path.slice(0, -1).reduce<unknown>((value, step) => (value as Record<string | number, unknown> | undefined)?.[step], saved);
            // Something it can't be without is missing: that isn't an old setting.
            if (!holder || typeof holder !== "object" || !(key in holder)) throw read.error;
            if (Array.isArray(holder)) holder.splice(Number(key), 1);
            else delete (holder as Record<string, unknown>)[key];
            leftOut.push(path.join("."));
        }
    }
}

/** The assistant can supply a rendered clip or a local shot, but the hosted renderer cannot run recipe code. */
export function recipeNeeds({ requires = [] }: Pick<AccountRecipe, "requires">) {
    return {
        preparedClip: requires.includes("custom_graphics"),
        localFiles: requires.includes("local_files"),
        footage: requires.includes("footage"),
    };
}
