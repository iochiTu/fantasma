import {
    BUILTIN_BGM_IDS, CAPTION_LOOKS, STORY_LIMITS, TOO_ALIKE, changePrompt, describeFormatPrompt, formatLength, ideasPrompt, keepFormatPrompt, likeVideoSchema, openingsPrompt, parseChange, parseFormatDescription, parseIdeas,
    parseKeptFormat, parseOpenings, parseTranslation, resemblance, shotVoiceLine, textCredits, translatePrompt, translateVideoSchema, understandChangeSchema, videoIdeasRequestSchema,
    type AccountRecipe, type FormatDescription, type ProductionOpening, type Shot, type StoryRecord, type UnderstoodChange, type UsableFormat, type VideoShot,
} from "@fantasmai/contracts";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import type { FormatService, SavedFormatRow } from "./formats";
import { i18nFor, requestLocale } from "./i18n";
import type { ProductionRow } from "./production-store";
import { videoShots, type ProductionService } from "./productions";
import type { RecipeService } from "./recipes";
import type { Store, UserRow } from "./store";
import type { StoryService } from "./stories";

/**
 * What our own text model does around a video for people without an assistant (REDESIGN_PLAN.md, release 5): ideas, other openings, another
 * language, what a sentence about a finished video means, and the formats of videos they like. Each costs a few credits, which its button says.
 * The prompts and what is taken from the answers are in contracts video-writer.ts; without a text provider development gets the answers here.
 */

type Deps = { store: Pick<Store, "listStories" | "assetsByIds">; catalog: Catalog; stories: StoryService; productions: ProductionService; formats: FormatService; recipes: RecipeService };

const refuse = (field: string, issue: string) => new ApiError("VALIDATION_FAILED", { [field]: [issue] });
const spoken = (shot: Shot) => ({ line: shotVoiceLine(shot), shows: shot.description, ...(!shot.voiceover?.trim() && shot.dialogue?.trim() ? { dialogue: true } : {}) });
const recipeFormat = (id: string, { title, description, inputs = [] }: AccountRecipe): UsableFormat => ({ id, from: "recipe", title, description, inputs: inputs.map(({ name, optional, help }) => ({ name, ...(optional ? { optional } : {}), ...(help ? { help } : {}) })) });
const videoFormat = ({ id, format }: SavedFormatRow): UsableFormat => {
    const seconds = formatLength(format);
    return { id, from: "video", title: format.name, ...(seconds ? { description: `${Math.round(seconds)} s` } : {}), inputs: [] };
};

export class VideoWriter {
    constructor(private readonly deps: Deps) {}

    /** About what one of these small texts costs: a page of rules and script to read, half a page to write. */
    usualCredits(): number {
        const model = this.deps.catalog.get("text-quality");
        return model ? textCredits(model, { promptTokens: 1200, completionTokens: 400 }) ?? 1 : 1;
    }

    async ideas(user: UserRow, input: unknown, locale: string): Promise<{ ideas: string[]; credits: number }> {
        const { about = "", kind = "short", language = locale } = videoIdeasRequestSchema.parse(input);
        const made = (await this.deps.store.listStories(user.id, 12)).map((story) => story.title).filter(Boolean);
        const { value, credits } = await this.deps.stories.written(user, ideasPrompt({ about, kind, language, made }), {
            parse: parseIdeas, said: (ideas) => ideas, mock: () => ["The first hour of the day", "One mistake everybody makes", "What nobody sees behind it"].map((idea) => about ? `${idea}: ${about.slice(0, 200)}` : `${idea} in a small bakery`),
        });
        return { ideas: value, credits };
    }

    /** Other ways to begin. A plan that has them keeps them: asked twice, nothing is written or paid again. */
    async openings(user: UserRow, row: ProductionRow): Promise<ProductionRow> {
        const { stories, productions } = this.deps;
        if (row.plan.openings) return row;
        const story = await stories.get(user.id, row.storyId), shots = videoShots(story).map(spoken);
        if (!productions.canOpen(row, story)) throw refuse("id", "no_openings");
        const { value, credits } = await stories.written<ProductionOpening[]>(user, openingsPrompt({ title: story.title, shots, language: story.contentLocale }), {
            parse: (reply) => parseOpenings(reply, shots[0]!), said: (openings) => openings.flatMap(({ voiceover, dialogue, description }) => [voiceover, dialogue, description]),
            mock: () => [{ voiceover: `Would you have guessed this? ${shots[0]!.line}`.slice(0, 300) }, { voiceover: `Here is how it ends. ${shots.at(-1)!.line}`.slice(0, 300) }],
        });
        return productions.addOpenings(user, row, value, credits);
    }

    /** The finished video with the same pictures in another language, as a version of its own. */
    async translate(user: UserRow, row: ProductionRow, input: unknown, { locale, requestKey }: { locale: string; requestKey?: string }): Promise<ProductionRow> {
        if (!requestKey) throw refuse("Idempotency-Key", "required");
        const { language } = translateVideoSchema.parse(input), { stories, productions } = this.deps;
        const already = await productions.db.ofRequest(user.id, requestKey);
        if (already) return already;
        if (row.status !== "done") throw refuse("id", "not_finished");
        const story = await stories.get(user.id, row.storyId), shots = videoShots(story).filter((shot) => shotVoiceLine(shot));
        if (story.contentLocale.split("-")[0] === language.split("-")[0]) throw refuse("language", "same_language");
        if (!shots.length) throw refuse("id", "no_lines");
        // A character's line keeps its speaker, so the words are sent as they are in the script.
        const lines = shots.map((shot) => shot.voiceover?.trim() || shot.dialogue!.trim());
        const { value, credits } = await stories.written(user, translatePrompt({ title: story.title, lines, to: language }), {
            parse: (reply) => parseTranslation(reply, lines.length), said: ({ title, lines: translated }) => [title, ...translated],
            mock: () => ({ title: `${story.title} (${language})`, lines: lines.map((line) => `${line} (${language})`) }),
        });
        return productions.change(user, {
            id: row.id, copyInLanguage: language, title: value.title || story.title,
            shots: shots.map((shot, index) => ({ shot: shot.id, [shot.voiceover?.trim() ? "voiceover" : "dialogue"]: value.lines[index] })),
        }, { locale, requestKey, draftCredits: credits });
    }

    /** What the user's sentence means for the shots. It changes nothing: they look at it, correct it and ask for the price. */
    async understand(user: UserRow, row: ProductionRow, shots: VideoShot[], story: Pick<StoryRecord, "contentLocale">, input: unknown, locale: string): Promise<UnderstoodChange> {
        const { text } = understandChangeSchema.parse(input);
        if (row.status === "running" || row.status === "writing") throw refuse("id", "still_running");
        const { value, credits } = await this.deps.stories.written<Omit<UnderstoodChange, "credits">>(user, changePrompt({ text, shots, language: story.contentLocale, locale }), {
            parse: (reply) => parseChange(reply, shots), said: ({ change, left }) => [...(change?.shots ?? []).flatMap(({ line, redraw }) => [line, redraw]), left],
            // Shot numbers in the text are taken, so that the page can be tried.
            mock: () => {
                const named = [...text.matchAll(/\d+/g)].flatMap(([number]) => shots[Number(number) - 1] ?? []).filter((shot) => shot.as === "picture" || shot.as === "clip").slice(0, 3);
                return named.length ? { change: { shots: [...new Set(named)].map(({ id }) => ({ id, redraw: text.slice(0, STORY_LIMITS.noteChars) })) } } : { left: text.slice(0, 200) };
            },
        });
        return { ...value, credits };
    }

    // ── Formats ──

    /** What the box offers to follow. */
    async usable(userId: string): Promise<UsableFormat[]> {
        const [recipes, formats] = await Promise.all([this.deps.recipes.forWriter(userId), this.deps.formats.list(userId)]);
        const inRecipes = new Set(recipes.map(({ recipe }) => recipe.formatId));
        return [...recipes.map(({ id, recipe }) => recipeFormat(id, recipe)), ...formats.filter(({ id }) => !inRecipes.has(id)).slice(0, 20).map(videoFormat)];
    }

    /** Keeps how a finished video is built as one of the account's recipes, which assistants find too. Once a video. */
    async keepFormat(user: UserRow, row: ProductionRow, locale: string): Promise<{ format: UsableFormat; already: boolean }> {
        const { stories, productions, recipes, store } = this.deps, { plan } = row;
        const known = plan.keptAs ?? plan.recipe?.id, kept = known ? await recipes.read(user.id, known).catch(() => undefined) : undefined;
        if (kept) return { format: recipeFormat(kept.id, kept.recipe), already: true };
        if (row.status !== "done") throw refuse("id", "not_finished");
        const story = await stories.get(user.id, row.storyId), shots = videoShots(story).filter((shot) => shot.id !== plan.cardShotId).map(spoken), { style } = story;
        const { value } = await stories.written(user, keepFormatPrompt({ title: story.title, kind: plan.kind, shots, language: story.contentLocale, locale }), {
            parse: parseKeptFormat, said: ({ title, description, steps }) => [title, description, steps],
            mock: () => ({ title: `${(story.title || "Video").slice(0, 45)} · format`, description: `${shots.length} shots with a line each.`, steps: shots.map((_, index) => `${index + 1}. One shot with one short line.`).join("\n").slice(0, 900) }),
        });
        const [track] = style.musicAssetId ? await store.assetsByIds(user.id, [style.musicAssetId]) : [];
        const music = !style.musicAssetId ? "none" as const : BUILTIN_BGM_IDS.find((sound) => track?.modelId === `builtin:${sound}`);
        const looks = Object.keys(CAPTION_LOOKS) as (keyof typeof CAPTION_LOOKS)[], captions = style.captions === false ? "off" as const : looks.find((look) => CAPTION_LOOKS[look].animation === style.captionStyle?.animation && CAPTION_LOOKS[look].position === style.captionStyle?.position);
        const recipe: AccountRecipe = {
            ...value, defaults: { kind: plan.kind, targetSec: story.targetSec, aspectRatio: story.aspect, version: plan.version, ...(style.voice ? { voice: style.voice } : {}), ...(captions ? { captions } : {}), ...(music ? { music } : {}), ...(style.preset ? { look: { preset: style.preset.slice(0, 40) } } : {}) },
            ...(plan.formatId ? { formatId: plan.formatId } : {}), exampleVideoId: row.id,
        };
        const { t } = i18nFor(requestLocale({ query: locale }));
        for (let count = 1; ; count++) {
            const title = count === 1 ? value.title : `${value.title.slice(0, 55)} ${count}`;
            try {
                const saved = await recipes.save(user.id, { ...recipe, title }, t("common:recipeKept"));
                await productions.db.keptAs(user.id, row.id, saved.id);
                return { format: recipeFormat(saved.id, { ...recipe, title }), already: false };
            } catch (error) {
                if (count > 20 || !(error instanceof ApiError) || !error.fields?.recipe?.includes("recipe_name_taken")) throw error;
            }
        }
    }

    /** "Make one like this": how a video in the account is built, in general words. Undefined while it is being measured. */
    async like(user: UserRow, input: unknown, locale: string): Promise<UsableFormat | undefined> {
        const { formats, stories } = this.deps, given = likeVideoSchema.parse(input), seen = await formats.studyUpload(user, given);
        if (!seen) return undefined;
        const { studyId, study, sheets } = seen, known = (await formats.list(user.id)).find((format) => format.studyId === studyId);
        if (known) return videoFormat(known);
        const request = describeFormatPrompt({ study, transcript: given.transcript, locale });
        for (let told = ""; ;) {
            const { value } = await stories.written<FormatDescription>(user, { ...request, system: request.system + told }, {
                parse: (reply) => parseFormatDescription(reply, study.durationSec), said: (format) => [format.name, format.hook.shows, ...format.parts.flatMap(({ role, shows }) => [role, shows]), format.look],
                pictures: sheets.map(({ data }) => `data:image/jpeg;base64,${Buffer.from(data).toString("base64")}`),
                mock: () => ({ name: "Quick look, then the reason", hook: { type: "question", shows: "one thing close up" }, parts: [{ role: "opens on it", untilSec: Math.min(3, study.durationSec / 2) }, { role: "explains it", untilSec: study.durationSec }] }),
            });
            try {
                return videoFormat(await formats.save(user, { studyId, ...value }));
            } catch (error) {
                const copied = error instanceof ApiError ? Object.values(error.fields ?? {}).flat().filter((issue) => issue.startsWith("copied_words")) : [];
                if (told || !copied.length) throw error;
                told = `\nThese words are the video's own. Say it in general words instead: ${copied.join("; ")}`;
            }
        }
    }

    // ── Too much like another one ──

    /** The user's own finished video that says much the same as this story, if there is one: the closest. */
    async twin(row: ProductionRow, story: StoryRecord): Promise<{ storyId: string; title: string; words: string } | undefined> {
        const words = videoShots(story).map(shotVoiceLine).join(" ");
        if (!words.trim()) return undefined;
        const others = await this.deps.productions.db.said(row.userId, { storyId: row.storyId, first: row.plan.versionOf ?? row.id });
        const [closest] = others.map((other) => ({ other, share: resemblance(words, other.words) })).filter(({ share }) => share >= TOO_ALIKE).sort((a, b) => b.share - a.share);
        return closest && { storyId: closest.other.storyId, title: closest.other.title, words: closest.other.words };
    }
}
