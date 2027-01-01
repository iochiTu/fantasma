import { randomUUID } from "node:crypto";
import { RECIPE_EMAIL, RECIPE_FILE_ID, RECIPE_PATH, RECIPE_SECRET, RECIPE_TEXT_LIMITS, WRITER_RECIPE_CHARS, accountRecipeSchema, readSavedRecipe, recipeNeeds, type AccountRecipe, type LibraryRecipeId, type SavedLibraryRecipe } from "@fantasmai/contracts";
import type { Database, Row, Sql } from "./db";
import { ApiError } from "./errors";

const refuse = (issue: string) => new ApiError("VALIDATION_FAILED", { recipe: [issue] });
const timestamp = (value: unknown) => new Date(value as Date | string).toISOString();
const revision = (row: Row) => ({
    version: Number(row.version), summary: String(row.summary), savedAt: timestamp(row.created_at),
});
/** What may never be in a recipe, and what is only worth a second look. A key isn't repeated in the answer. */
const PRIVATE: [RegExp, string][] = [[RECIPE_SECRET, "an access key"], [/https?:\/\/[^\s"'<>]+|data:\w+\/[\w+.-]+/i, "a link"], [RECIPE_PATH, "a file path"], [RECIPE_FILE_ID, "the id of one file or video"]];
const PHONE = /(?<![\w.:/-])(?:\+\d[\d\s().-]{7,17}\d|\(?\d{3}\)?[\s.-]\d{3,4}[\s.-]\d{4})(?![\w:])/;
const CONTACTS: [RegExp, string][] = [[RECIPE_EMAIL, "an email address"], [PHONE, "a phone number"]];
/** The texts in a value, however deep. */
const textsIn = (value: unknown): string[] => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(textsIn) : [];
const found = (patterns: [RegExp, string][], fields: Record<string, unknown>) => Object.entries(fields).flatMap(([field, value]) => patterns.flatMap(([pattern, what]) => {
    const text = textsIn(value).map(item => pattern.exec(item)?.[0]).find(Boolean);
    return text ? [{ field, what: pattern === RECIPE_SECRET ? what : `${what} (${text.slice(0, 80)})` }] : [];
}));
export type RecipeEdit = { id: string; expectedVersion: number };
/** Accents and case don't count, and Chinese or Japanese is taken apart too, though it has no spaces. */
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsIn = (text: string) => [...new Set([...new Intl.Segmenter(undefined, { granularity: "word" }).segment(plain(text))].flatMap(({ segment, isWordLike }) => isWordLike ? [segment] : []))];

export class RecipeService {
    constructor(private db: Database, private now: () => number) {}

    /** Every recipe, those with more of the query's words first: people name their recipes from memory, or in another language, so none is left out. */
    async list(userId: string, query = "") {
        const { rows } = await this.db.query(`SELECT r.id, r.title, r.version, r.updated_at, v.content->>'description' AS description,
            v.content->>'category' AS category, v.content->'requires' AS requires
            FROM video_recipes r JOIN video_recipe_versions v ON v.recipe_id = r.id AND v.version = r.version
            WHERE r.user_id = $1 ORDER BY r.updated_at DESC, r.id`, [userId]);
        const words = wordsIn(query);
        const score = (row: Row) => {
            const title = plain(String(row.title)), rest = plain([row.description, row.category].join(" "));
            return words.reduce((sum, word) => sum + (title.includes(word) ? 2 : rest.includes(word) ? 1 : 0), 0);
        };
        const scored = rows.map(row => ({ row, points: score(row) })).sort((a, b) => b.points - a.points);
        return scored.map(({ row, points }) => ({
            id: String(row.id), title: String(row.title), version: Number(row.version), description: String(row.description),
            category: row.category, requires: row.requires, updatedAt: timestamp(row.updated_at), ...(words.length ? { matches: points > 0 } : {}),
        }));
    }

    async read(userId: string, id: string, version?: number) {
        const { rows: [row] } = await this.db.query(`SELECT v.*, r.version AS current_version,
            (SELECT p.id FROM productions p WHERE p.user_id = r.user_id AND p.status = 'done'
                AND p.plan->'recipe'->>'id' = r.id AND p.plan->'recipe'->>'version' = v.version::text
                ORDER BY p.finished_at DESC LIMIT 1) AS latest_video
            FROM video_recipes r
            JOIN video_recipe_versions v ON v.recipe_id = r.id AND v.version = COALESCE($3, r.version)
            WHERE r.user_id = $1 AND r.id = $2`, [userId, id, version ?? null]);
        if (!row) throw refuse("no_such_recipe");
        const { recipe, leftOut } = readSavedRecipe(typeof row.content === "string" ? JSON.parse(row.content) : row.content);
        return { id, ...revision(row), currentVersion: Number(row.current_version), recipe, ...(leftOut.length ? { leftOut } : {}),
            produced: Boolean(row.latest_video), ...(row.latest_video ? { latestVideoId: String(row.latest_video) } : {}) };
    }

    /** Those our own text model can follow by itself, the newest first: short enough, and without anything a computer or the user has to bring. */
    async forWriter(userId: string, limit = 20): Promise<{ id: string; recipe: AccountRecipe }[]> {
        const { rows } = await this.db.query(`SELECT r.id, v.content FROM video_recipes r JOIN video_recipe_versions v ON v.recipe_id = r.id AND v.version = r.version
            WHERE r.user_id = $1 AND length(v.content->>'steps') <= $2 ORDER BY r.updated_at DESC, r.id LIMIT 100`, [userId, WRITER_RECIPE_CHARS]);
        return rows.flatMap((row) => {
            const { recipe } = readSavedRecipe(typeof row.content === "string" ? JSON.parse(row.content) : row.content);
            return Object.values(recipeNeeds(recipe)).some(Boolean) ? [] : [{ id: String(row.id), recipe }];
        }).slice(0, limit);
    }

    async history(userId: string, id: string) {
        const { rows } = await this.db.query(`SELECT v.version, v.summary, v.created_at FROM video_recipes r
            JOIN video_recipe_versions v ON v.recipe_id = r.id WHERE r.user_id = $1 AND r.id = $2 ORDER BY v.version DESC`, [userId, id]);
        if (!rows.length) throw refuse("no_such_recipe");
        return rows.map(revision);
    }

    private async current(tx: Sql, userId: string, edit: RecipeEdit) {
        const { rows: [row] } = await tx.query("SELECT version FROM video_recipes WHERE user_id = $1 AND id = $2 FOR UPDATE", [userId, edit.id]);
        if (!row) throw refuse("no_such_recipe");
        if (row.version !== edit.expectedVersion) throw refuse("recipe_changed");
    }

    async save(userId: string, content: AccountRecipe, summary: string, edit?: RecipeEdit) {
        const recipe = accountRecipeSchema.parse(content);
        const names = recipe.inputs?.map(input => input.name.toLowerCase()) ?? [];
        if (new Set(names).size !== names.length) throw refuse("recipe_input_names");
        const { formatId, exampleVideoId, ...directions } = recipe;
        const texts = { ...directions, summary }, hidden = found(PRIVATE, texts);
        if (hidden.length) throw new ApiError("VALIDATION_FAILED", Object.fromEntries([...new Set(hidden.map(({ field }) => field))].map(field => [field, hidden.filter(item => item.field === field).map(({ what }) => `recipe_private: ${what}`)])));
        const warnings = found(CONTACTS, texts).map(({ field, what }) => `${field} has ${what}. Every episode would repeat it: ask the user whether it belongs in the recipe, or make it an input.`);
        const id = edit?.id ?? `vr_${randomUUID()}`, version = (edit?.expectedVersion ?? 0) + 1;
        return this.db.transaction(async tx => {
            // Serialize with account removal as well as other saves using the same title.
            const owner = await tx.query("SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [userId]);
            if (!owner.rows.length) throw new ApiError("NOT_FOUND");
            if (edit) await this.current(tx, userId, edit);
            const taken = await tx.query("SELECT id FROM video_recipes WHERE user_id = $1 AND lower(title) = lower($2) AND id <> $3", [userId, recipe.title, id]);
            if (taken.rows.length) throw refuse("recipe_name_taken");
            const hasFormat = async (format: unknown) => (await tx.query("SELECT id FROM video_formats WHERE user_id = $1 AND id = $2 AND format IS NOT NULL", [userId, format])).rows.length > 0;
            if (exampleVideoId) {
                const { rows: [example] } = await tx.query("SELECT status, plan->>'formatId' AS format_id FROM productions WHERE user_id = $1 AND id = $2", [userId, exampleVideoId]);
                // A recipe outlives its example: once that video is gone, or is being changed, the recipe can still be edited and restored.
                if (!example && edit) {
                    delete recipe.exampleVideoId;
                    warnings.push("The example video isn't in this account any more, so the recipe no longer names it.");
                } else if (!example || (!edit && example.status !== "done")) throw refuse("recipe_example");
                else if (example.format_id && example.format_id !== formatId && await hasFormat(example.format_id)) throw refuse("recipe_format");
            }
            if (formatId && !await hasFormat(formatId)) throw refuse(edit ? "recipe_format_gone" : "no_such_format");
            const at = new Date(this.now()).toISOString();
            const params = [userId, id, recipe.title, version, at];
            if (edit) {
                await tx.query("UPDATE video_recipes SET title = $3, version = $4, updated_at = $5 WHERE user_id = $1 AND id = $2", params);
            } else {
                await tx.query("INSERT INTO video_recipes (user_id, id, title, version, updated_at) VALUES ($1,$2,$3,$4,$5)", params);
            }
            await tx.query("INSERT INTO video_recipe_versions (recipe_id, version, content, summary, created_at) VALUES ($1,$2,$3::jsonb,$4,$5)",
                [id, version, JSON.stringify(recipe), summary, at]);
            return { id, version, title: recipe.title, savedAt: at, ...(warnings.length ? { warnings } : {}) };
        });
    }

    /**
     * Puts a copy of one of Fantasmai's own recipes in the account, once: the copy is the user's, who may rename and change it, so later
     * calls answer with it as it is. When another of their recipes has the name already, the copy says whose it is.
     */
    async saveFromLibrary(userId: string, libraryId: LibraryRecipeId, content: AccountRecipe, summary: string): Promise<SavedLibraryRecipe> {
        const recipe = accountRecipeSchema.parse(content), id = `vr_${randomUUID()}`;
        return this.db.transaction(async tx => {
            const owner = await tx.query("SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [userId]);
            if (!owner.rows.length) throw new ApiError("NOT_FOUND");
            const { rows: [has] } = await tx.query("SELECT id, title FROM video_recipes WHERE user_id = $1 AND library_id = $2", [userId, libraryId]);
            if (has) return { id: String(has.id), title: String(has.title), already: true };
            const { rows } = await tx.query("SELECT lower(title) AS title FROM video_recipes WHERE user_id = $1", [userId]);
            const taken = new Set(rows.map(row => row.title)), named = (count: number) => {
                const end = count ? ` (Fantasmai${count > 1 ? ` ${count}` : ""})` : "";
                return recipe.title.slice(0, RECIPE_TEXT_LIMITS.title - end.length) + end;
            };
            let count = 0;
            while (taken.has(named(count).toLowerCase())) count++;
            const title = named(count), at = new Date(this.now()).toISOString();
            await tx.query("INSERT INTO video_recipes (user_id, id, title, version, updated_at, library_id) VALUES ($1,$2,$3,1,$4,$5)", [userId, id, title, at, libraryId]);
            await tx.query("INSERT INTO video_recipe_versions (recipe_id, version, content, summary, created_at) VALUES ($1,1,$2::jsonb,$3,$4)", [id, JSON.stringify({ ...recipe, title }), summary, at]);
            return { id, title, already: false };
        });
    }

    async restore(userId: string, edit: RecipeEdit, version: number, summary: string) {
        const previous = await this.read(userId, edit.id, version);
        return this.save(userId, previous.recipe, summary, edit);
    }

    async remove(userId: string, edit: RecipeEdit) {
        await this.db.transaction(async tx => {
            await this.current(tx, userId, edit);
            await tx.query("DELETE FROM video_recipes WHERE user_id = $1 AND id = $2", [userId, edit.id]);
        });
    }
}
