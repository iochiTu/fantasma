import { createHash, randomUUID } from "node:crypto";
import { BRAND_LIMITS, COVER_THEMES, aspectRatioSchema, brandSchema, renderSize, speechVoiceSchema, storyShots, type AspectRatio, type Brand, type Shot } from "@fantasmai/contracts";
import { z } from "zod";
import type { AssetService } from "./agents";
import type { BlobStore } from "./blobs";
import { closingCard, coverPicture, type DrawnPicture } from "./cards";
import type { Database } from "./db";
import { ApiError } from "./errors";
import type { JobService, Moderator } from "./jobs";
import type { PictureFile, Renderer } from "./render";
import type { AssetRow, Store, UserRow } from "./store";
import type { StoryService } from "./stories";

/** The user's looks, each saved once (AGENT_PLATFORM_PLAN.md, part 5), and the pictures drawn with it: closing cards and covers. */

const text = (max: number) => z.string().trim().max(max);
const id = z.string().trim().min(1).max(100);
const color = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/);

export const saveBrandInput = {
    handle: text(BRAND_LIMITS.handleChars).nullable().optional().describe("Shown small at the top left of every video, e.g. \"@maries_bakery\"."),
    logoAssetId: id.nullable().optional().describe("The user's own logo, an image asset, best a PNG with a see-through background. Shown at the top left and on the closing card."),
    accentColor: color.nullable().optional().describe("#RRGGBB: the word being spoken in captions, and the closing card."),
    backgroundColor: color.nullable().optional().describe("#RRGGBB: the closing card's background."),
    voice: speechVoiceSchema.nullable().optional().describe("The narrator of every video."),
    captions: z.enum(["viral", "karaoke", "drama", "minimal"]).nullable().optional(),
    closingText: text(BRAND_LIMITS.closingChars).nullable().optional().describe("Every video then ends on a card with these words, e.g. \"Open every day from 7\". In the language of the videos."),
    closingLine: text(BRAND_LIMITS.closingLineChars).nullable().optional().describe("Below them, e.g. a web address. Default: the handle."),
};
const saveSchema = z.object(saveBrandInput).strict();
const lookName = text(BRAND_LIMITS.nameChars).min(1);
/** save_brand's own: which of several looks is meant. */
export const whichLookInput = {
    name: lookName.optional().describe("Only for users with several looks, one for each channel or shop: which one this is about, by name. A new name saves another look. Default: their usual one."),
    usual: z.boolean().optional().describe("true: this look is on every new video from now on."),
};

export const makeCoverInput = {
    id: id.optional().describe("The video (pv_…) or story (st_…) it is for: one of its pictures is used, in its shape."),
    shot: z.number().int().positive().optional().describe("Which shot's picture, from 1. Default: the first."),
    pictureAssetId: id.optional().describe("This image instead."),
    aspectRatio: aspectRatioSchema.optional().describe("Default: the video's, or 9:16."),
    title: text(BRAND_LIMITS.coverTitleChars).min(1).describe("3 to 7 words, in the video's language. Large, so short is better."),
    badge: text(BRAND_LIMITS.coverLineChars).optional().describe("A small label above, e.g. \"Part 2\"."),
    line: text(BRAND_LIMITS.coverLineChars).optional().describe("A small line below. Default: the brand's handle."),
    theme: z.enum(COVER_THEMES).optional().describe("\"viral\" (yellow, default), \"drama\" (warm white, gold label) or \"minimal\" (white)."),
    brand: z.boolean().optional().describe("Default: the saved look that is on the video. false: without logo, color and handle. true: also on a video that was made without a look."),
};
export const coverSchema = z.object(makeCoverInput).strict();
export type CoverInput = z.infer<typeof coverSchema>;

const refuse = (field: string, issue: string) => new ApiError("VALIDATION_FAILED", { [field]: [issue] });
const DRAW_MS = 60_000;
/** What a drawn card is saved as, with a mark of its words, colors and logo behind it. */
const CARD = "closing-card:";
export const isClosingCard = (picture: Pick<AssetRow, "modelId"> | undefined) => Boolean(picture?.modelId?.startsWith(CARD));

export type SavedLook = { id: string; name: string; usual: boolean; brand: Brand };
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

type Deps = {
    database: Database; store: Pick<Store, "assetsByIds" | "builtinAsset">; blobs: Pick<BlobStore, "read">; assets: AssetService; jobs: Pick<JobService, "lastFrame">;
    stories: Pick<StoryService, "get">; moderator: Moderator; renderer?: Renderer | null; now: () => number;
};

export class BrandService {
    constructor(private readonly deps: Deps) {}

    /** Everything saved, the usual one first; a logo that was deleted since is left out. */
    async list(userId: string): Promise<SavedLook[]> {
        const { rows } = await this.deps.database.query("SELECT id, name, usual, brand FROM brands WHERE user_id = $1 ORDER BY usual DESC, updated_at DESC, id", [userId]);
        const looks = rows.map((row): SavedLook => ({ id: String(row.id), name: String(row.name), usual: Boolean(row.usual), brand: brandSchema.parse(typeof row.brand === "string" ? JSON.parse(row.brand) : row.brand) }));
        const logos = looks.flatMap(({ brand }) => brand.logoAssetId ?? []), kept = new Set(logos.length ? (await this.deps.store.assetsByIds(userId, logos)).filter((asset) => asset.kind === "image").map((asset) => asset.id) : []);
        return looks.map((look) => {
            const { logoAssetId, ...brand } = look.brand;
            return { ...look, name: look.name || brand.handle || "1", brand: logoAssetId && kept.has(logoAssetId) ? { ...brand, logoAssetId } : brand };
        });
    }

    /** One with something in it: by its id or name, or the usual one. */
    async find(userId: string, which?: string): Promise<SavedLook | undefined> {
        const looks = await this.list(userId), found = which ? looks.find((look) => look.id === which) ?? looks.find((look) => sameName(look.name, which)) : looks.find((look) => look.usual);
        return found && Object.keys(found.brand).length ? found : undefined;
    }

    /** The usual look. */
    async get(userId: string): Promise<Brand | undefined> {
        return (await this.find(userId))?.brand;
    }

    /** save_brand: changes the look with this name, or the usual one, or adds one. */
    async saveNamed(user: UserRow, { name, usual, ...input }: { name?: string; usual?: boolean } & Record<string, unknown>): Promise<SavedLook | undefined> {
        const looks = await this.list(user.id), known = name ? looks.find((look) => sameName(look.name, name)) : looks.find((look) => look.usual);
        if (usual === undefined && Object.values(input).every((value) => value === undefined)) {
            if (name && !known) throw refuse("name", "no_such_look");
            return known && Object.keys(known.brand).length ? known : undefined;
        }
        const saved = await this.write(user, known?.id, { name: known ? undefined : name, usual, ...input });
        return Object.keys(saved.brand).length ? saved : undefined;
    }

    /** Another look, or changes to one: null (or "") takes a part away. The first is the usual one. */
    async write(user: UserRow, lookId: string | undefined, { name, usual, ...input }: { name?: string; usual?: boolean } & Record<string, unknown>): Promise<SavedLook> {
        const looks = await this.list(user.id), old = lookId === undefined ? undefined : looks.find((look) => look.id === lookId);
        if (lookId !== undefined && !old) throw new ApiError("NOT_FOUND");
        if (!old && looks.length >= BRAND_LIMITS.looks) throw refuse("name", "too_many_looks");
        const called = name === undefined ? undefined : lookName.parse(name);
        if (called && looks.some((look) => look.id !== old?.id && sameName(look.name, called))) throw refuse("name", "look_name_taken");
        const brand = await this.changed(user, old?.brand ?? {}, input), id = old?.id ?? `look_${randomUUID()}`, isUsual = usual || old?.usual || !looks.length;
        await this.deps.database.transaction(async (tx) => {
            if (isUsual) await tx.query("UPDATE brands SET usual = false WHERE user_id = $1 AND id <> $2", [user.id, id]);
            await tx.query(`INSERT INTO brands (id, user_id, name, usual, brand, updated_at) VALUES ($1, $2, $3, $4, $5::jsonb, $6)
                ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, usual = EXCLUDED.usual, brand = EXCLUDED.brand, updated_at = EXCLUDED.updated_at`,
            [id, user.id, called ?? old?.name ?? "", isUsual, JSON.stringify(brand), new Date(this.deps.now()).toISOString()]);
        });
        return (await this.list(user.id)).find((look) => look.id === id)!;
    }

    /** Videos that have it keep it. When it was the usual one, the last changed of the others is. */
    async delete(user: UserRow, lookId: string): Promise<void> {
        await this.deps.database.transaction(async (tx) => {
            const { rows: [gone] } = await tx.query("DELETE FROM brands WHERE user_id = $1 AND id = $2 RETURNING usual", [user.id, lookId]);
            if (!gone) throw new ApiError("NOT_FOUND");
            if (gone.usual) await tx.query("UPDATE brands SET usual = true WHERE id = (SELECT id FROM brands WHERE user_id = $1 ORDER BY updated_at DESC, id LIMIT 1)", [user.id]);
        });
    }

    private async changed(user: UserRow, before: Brand, input: unknown): Promise<Brand> {
        const given = saveSchema.parse(input);
        if (given.logoAssetId) {
            const [logo] = await this.deps.store.assetsByIds(user.id, [given.logoAssetId]);
            if (!logo) throw refuse("logoAssetId", "not_found");
            if (logo.kind !== "image") throw refuse("logoAssetId", "not_an_image");
        }
        const now = <T>(value: T | null | undefined, old: T | undefined): T | undefined => value === undefined ? old : value || undefined;
        const colors = { accent: now(given.accentColor, before.colors?.accent), background: now(given.backgroundColor, before.colors?.background) };
        const title = now(given.closingText, before.closing?.title), line = now(given.closingLine, before.closing?.line);
        if (given.closingLine && !title) throw refuse("closingText", "required");
        return {
            handle: now(given.handle, before.handle), logoAssetId: now(given.logoAssetId, before.logoAssetId), voice: now(given.voice, before.voice), captions: now(given.captions, before.captions),
            ...(colors.accent || colors.background ? { colors } : {}), ...(title ? { closing: { title, ...(line ? { line } : {}) } } : {}),
        };
    }

    /** The card videos of this shape end on. Drawn once for the same words, colors and logo. Null when this server can't draw words. */
    async card(user: UserRow, brand: Brand, aspect: AspectRatio, apiKeyId?: string): Promise<AssetRow | null> {
        const { colors, closing, handle, logoAssetId } = brand;
        if (!closing) return null;
        const modelId = `${CARD}${createHash("sha256").update(JSON.stringify([aspect, colors, closing, handle, logoAssetId])).digest("hex").slice(0, 32)}`;
        const earlier = await this.deps.store.builtinAsset(user.id, modelId);
        if (earlier) return earlier;
        await this.checkWords(user, [closing.title, closing.line, handle], apiKeyId);
        const logo = await this.file(user.id, logoAssetId);
        return this.draw(user, closingCard(renderSize(aspect, "1080p"), brand, Boolean(logo)), { logo }, { modelId, prompt: closing.title, parentAssetIds: logoAssetId ? [logoAssetId] : [] }, apiKeyId);
    }

    /** The shot of a story that is a closing card from an earlier plan. */
    async cardShot(userId: string, shots: Pick<Shot, "id" | "keyframeAssetId" | "clipAssetId">[]): Promise<string | undefined> {
        const last = shots.at(-1);
        if (!last?.keyframeAssetId || last.clipAssetId) return undefined;
        const [picture] = await this.deps.store.assetsByIds(userId, [last.keyframeAssetId]);
        return isClosingCard(picture) ? last.id : undefined;
    }

    /** A cover from one of a video's pictures. `of`: the video's story, already looked up, and the saved look on it (`brand` in its plan): a channel's name doesn't belong on another one's cover. */
    async cover(user: UserRow, { shot: number = 1, pictureAssetId, aspectRatio, title, badge, line, theme = "viral", brand: wanted }: CoverInput, of?: { storyId: string; look?: string | false }, apiKeyId?: string): Promise<AssetRow> {
        if (!of && !pictureAssetId) throw refuse("id", "required");
        const story = of ? await this.deps.stories.get(user.id, of.storyId) : undefined;
        let source = pictureAssetId;
        if (!source) {
            const shot = storyShots(story!).filter((item) => !item.hidden)[number - 1];
            if (!shot) throw refuse("shot", "no_such_shot");
            source = shot.keyframeAssetId ?? (shot.clipAssetId ? (await this.deps.jobs.lastFrame(user.id, shot.clipAssetId))?.id : undefined);
            if (!source) throw refuse("shot", "no_picture_yet");
        }
        const [asset] = await this.deps.store.assetsByIds(user.id, [source]);
        if (!asset) throw refuse("pictureAssetId", "not_found");
        if (asset.kind !== "image") throw refuse("pictureAssetId", "not_an_image");
        const brand = wanted === false || (of?.look === false && !wanted) ? undefined : (await this.find(user.id, of?.look || undefined))?.brand;
        await this.checkWords(user, [title, badge, line], apiKeyId);
        const [picture, logo] = await Promise.all([this.file(user.id, source), this.file(user.id, brand?.logoAssetId)]);
        const drawn = coverPicture(renderSize(aspectRatio ?? story?.aspect ?? "9:16", "1080p"), { title, badge, line: line ?? brand?.handle, theme, accent: brand?.colors?.accent, hasLogo: Boolean(logo) });
        const cover = await this.draw(user, drawn, { picture, logo }, { modelId: "cover", prompt: title, parentAssetIds: [source] }, apiKeyId);
        if (!cover) throw refuse("id", "cant_draw");
        return cover;
    }

    private async checkWords(user: UserRow, words: (string | undefined)[], apiKeyId?: string): Promise<void> {
        if (!(await this.deps.moderator.checkPrompt(words.filter(Boolean).join("\n"), user.id, apiKeyId)).allowed) throw new ApiError("MODERATION_BLOCKED");
    }

    private async file(userId: string, assetId: string | undefined): Promise<PictureFile | undefined> {
        const [asset] = assetId ? await this.deps.store.assetsByIds(userId, [assetId]) : [];
        const bytes = asset && await this.deps.blobs.read(asset.storageKey);
        return bytes ? { bytes, contentType: asset.contentType } : undefined;
    }

    private async draw(user: UserRow, drawn: DrawnPicture, files: { picture?: PictureFile; logo?: PictureFile }, about: Pick<AssetRow, "modelId" | "prompt" | "parentAssetIds">, apiKeyId?: string): Promise<AssetRow | null> {
        const bytes = await this.deps.renderer?.drawPicture?.(drawn, files, AbortSignal.timeout(DRAW_MS));
        return bytes ? this.deps.assets.save(user.id, bytes, { kinds: ["image"], apiKeyId, about }) : null;
    }
}
