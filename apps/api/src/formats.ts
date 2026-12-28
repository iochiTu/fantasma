import { randomUUID } from "node:crypto";
import {
    RENDER_LIMITS, UPLOAD_VIDEO_MAX_BYTES, VIDEO_OWNERS, copiedWords, fingerprintsOf, formatDescription, isSamePicture, makeFormat, pictureMark, saveFormatInput, spokenWords, studySheets,
    subtitleWords, videoStudySchema, type StudySheet, type VideoFormat, type VideoStudy,
} from "@fantasmai/contracts";
import { z } from "zod";
import type { BlobStore } from "./blobs";
import type { Database, Row, Sql } from "./db";
import { ApiError } from "./errors";
import type { Moderator } from "./jobs";
import type { Renderer } from "./render";
import type { Store, UserRow } from "./store";

/**
 * "Make one like this" (AGENT_PLATFORM_PLAN.md, part 3): how a video is built, kept without a word or a picture of it. A study is what
 * was measured, a format what an assistant described from it. The rules that keep a new video from being a copy are here, not only in
 * what assistants are told: no line may repeat the original's words, its pictures can't be handed to our models, and a script that
 * takes a person, character, song or logo is refused.
 */

export type FormatRow = { id: string; studyId: string; name: string; study: VideoStudy; format?: VideoFormat; updatedAt: string };
export type SavedFormatRow = FormatRow & { format: VideoFormat };

const MOST_FORMATS = 200;
/** Studies nothing was made of; the oldest make room. */
const MOST_STUDIES = 20;
const MEASURE_TIMEOUT_MS = 5 * 60_000;
const SHEET_TIMEOUT_MS = 60_000;
/** Less than what clients allow a tool call. */
const WAIT_MS = 40_000;

const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;
const toFormat = (row: Row): FormatRow => ({
    id: String(row.id), studyId: String(row.study_id), name: String(row.name), study: json(row.study), format: row.format ? json(row.format) : undefined, updatedAt: new Date(row.updated_at as string | Date).toISOString(),
});
const refuse = (field: string, issue: string) => new ApiError("VALIDATION_FAILED", { [field]: [issue] });

export const studyUploadInput = {
    assetId: z.string().min(1).max(100).describe("The video in the account (a_…, from upload_video or list_files)."),
    whose: z.enum(VIDEO_OWNERS).optional(),
    transcript: z.string().max(200_000).optional().describe("What is said in it, if you have it: subtitles (SRT or VTT) or plain text. The server can't listen."),
};
const saveSchema = z.object({ ...saveFormatInput, study: videoStudySchema.optional() }).strict();
const describedSchema = z.object(formatDescription);

type Deps = {
    database: Database; store: Pick<Store, "assetsByIds">; blobs: Pick<BlobStore, "read">; renderer?: Renderer | null; moderator?: Moderator; now: () => number; log: Pick<Console, "info" | "error">;
};

export class FormatService {
    /** Videos being measured now, by account and file. */
    private readonly measuring = new Map<string, Promise<VideoStudy>>();
    private queue: Promise<unknown> = Promise.resolve();

    constructor(private readonly deps: Deps) {}

    private at() { return new Date(this.deps.now()).toISOString(); }

    // ── Kept ──

    async list(userId: string): Promise<SavedFormatRow[]> {
        const { rows } = await this.deps.database.query("SELECT * FROM video_formats WHERE user_id = $1 AND format IS NOT NULL ORDER BY updated_at DESC, id LIMIT $2", [userId, MOST_FORMATS]);
        return rows.map(toFormat) as SavedFormatRow[];
    }

    async find(userId: string, id: string): Promise<SavedFormatRow | undefined> {
        const { rows: [row] } = await this.deps.database.query("SELECT * FROM video_formats WHERE user_id = $1 AND id = $2 AND format IS NOT NULL", [userId, id]);
        return row && toFormat(row) as SavedFormatRow;
    }

    async get(userId: string, id: string, field = "id"): Promise<SavedFormatRow> {
        const found = await this.find(userId, id);
        if (!found) throw refuse(field, "no_such_format");
        return found;
    }

    async delete(userId: string, id: string): Promise<SavedFormatRow> {
        const found = await this.get(userId, id);
        await this.deps.database.query("DELETE FROM video_formats WHERE user_id = $1 AND id = $2", [userId, id]);
        return found;
    }

    private async study(userId: string, studyId: string): Promise<FormatRow | undefined> {
        const { rows: [row] } = await this.deps.database.query("SELECT * FROM video_formats WHERE user_id = $1 AND study_id = $2 ORDER BY updated_at DESC LIMIT 1", [userId, studyId]);
        return row && toFormat(row);
    }

    /** Writes a study, and what was already described from it stays with the new numbers' owner and marks. */
    private async write(sql: Sql, userId: string, { studyId, name = "", study, format, apiKeyId }: { studyId: string; name?: string; study: VideoStudy; format?: VideoFormat; apiKeyId?: string }): Promise<FormatRow> {
        const { rows: [row] } = await sql.query(`INSERT INTO video_formats (id, user_id, api_key_id, study_id, name, study, format, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $8)
            ON CONFLICT (user_id, study_id, name) DO UPDATE SET study = EXCLUDED.study, format = COALESCE(EXCLUDED.format, video_formats.format), updated_at = EXCLUDED.updated_at RETURNING *`,
        [`vf_${randomUUID()}`, userId, apiKeyId ?? null, studyId, name, JSON.stringify(study), format ? JSON.stringify(format) : null, this.at()]);
        return toFormat(row!);
    }

    async save(user: UserRow, input: unknown, apiKeyId?: string): Promise<SavedFormatRow> {
        const { studyId, study: given, ...description } = saveSchema.parse(input);
        const study = given ?? (await this.study(user.id, studyId))?.study;
        if (!study) throw refuse("studyId", studyId.startsWith("st_") ? "study_on_computer" : "no_such_study");
        const made = makeFormat(study, describedSchema.parse(description));
        if ("problems" in made) throw new ApiError("VALIDATION_FAILED", Object.fromEntries(made.problems.map(({ field, issue, words }) => [field, [issue === "copied_words" ? `copied_words: "${words}"` : issue === "past_end" ? `after_the_end: ${study.durationSec} s` : issue]])));
        return this.deps.database.transaction(async (tx) => {
            const saved = await this.write(tx, user.id, { studyId, name: made.format.name, study, format: made.format, apiKeyId });
            // The bare study has become this format.
            await tx.query("DELETE FROM video_formats WHERE user_id = $1 AND study_id = $2 AND format IS NULL", [user.id, studyId]);
            const { rows: [count] } = await tx.query("SELECT COUNT(*) AS kept FROM video_formats WHERE user_id = $1 AND format IS NOT NULL", [user.id]);
            if (Number(count!.kept) > MOST_FORMATS) throw refuse("name", "too_many_formats");
            return saved as SavedFormatRow;
        });
    }

    // ── Studying a video in the account ──

    /** Measures one of the account's videos. Undefined while that takes longer than a tool call may. */
    async studyUpload(user: UserRow, input: unknown, apiKeyId?: string): Promise<{ studyId: string; study: VideoStudy; sheets: { data: Uint8Array; label: string }[] } | undefined> {
        const { assetId, whose: asked, transcript } = z.object(studyUploadInput).strict().parse(input), { store, renderer, blobs } = this.deps;
        const [asset] = await store.assetsByIds(user.id, [assetId]);
        if (!asset) throw refuse("assetId", "not_found");
        if (asset.kind !== "video") throw refuse("assetId", "not_a_video");
        if (asset.bytes > UPLOAD_VIDEO_MAX_BYTES) throw refuse("assetId", "too_large");
        if ((asset.durationSec ?? 0) > RENDER_LIMITS.maxDurationSec + 1) throw refuse("assetId", "study_too_long");
        if (!renderer?.findCuts || !renderer.stillSheet) throw refuse("assetId", "study_unavailable");
        const studyId = `sa_${assetId}`.slice(0, 60), before = await this.study(user.id, studyId), whose = asked ?? before?.study.whose ?? "someone_else";

        let study = before?.study.whose === whose || (before && whose === "mine") ? before.study : undefined;
        if (!study) {
            const key = `${user.id}:${assetId}`, measure = async (): Promise<VideoStudy> => {
                const bytes = await blobs.read(asset.storageKey), seen = bytes && await renderer.findCuts!(bytes, asset.contentType, AbortSignal.timeout(MEASURE_TIMEOUT_MS));
                if (!seen) throw refuse("assetId", "not_a_video");
                return { whose: "someone_else", ...seen, durationSec: Math.round(seen.durationSec * 100) / 100, fingerprints: [] };
            };
            let work = this.measuring.get(key);
            if (!work) {
                // One at a time: reading every frame keeps a processor busy.
                work = this.queue.then(measure);
                this.queue = work.catch(() => undefined);
                this.measuring.set(key, work);
                // Kept once it is there even if nobody waits any more.
                void work.then((measured) => this.keep(user.id, studyId, { ...measured, whose, marks: whose === "mine" ? [] : measured.marks }, apiKeyId))
                    .catch((error: unknown) => { if (!(error instanceof ApiError)) this.deps.log.error("[api] studying a video failed", { assetId, error }); }).finally(() => this.measuring.delete(key));
            }
            let timer: NodeJS.Timeout | undefined;
            const done = await Promise.race([work, new Promise<undefined>((resolve) => { timer = setTimeout(resolve, WAIT_MS, undefined); })]).finally(() => clearTimeout(timer));
            if (!done) return undefined;
            study = done;
        }
        const words = transcript ? subtitleWords(transcript) : undefined, count = words && spokenWords(words.text);
        study = {
            ...study, whose, marks: whose === "mine" ? [] : study.marks, fingerprints: whose === "mine" ? [] : words ? fingerprintsOf(words.text) : study.fingerprints,
            // Plain text doesn't say for how long anybody speaks: as long as the words take.
            ...(words && count ? { speech: { words: count, spokenSec: Math.min(study.durationSec, words.spokenSec ?? count / 2.5) } } : {}),
        };
        await this.keep(user.id, studyId, study, apiKeyId);
        const bytes = await blobs.read(asset.storageKey), sheets: { data: Uint8Array; label: string }[] = [];
        for (const sheet of bytes ? studySheets(study) : [] as StudySheet[]) {
            const data = await renderer.stillSheet(bytes!, asset.contentType, sheet, AbortSignal.timeout(SHEET_TIMEOUT_MS)).catch(() => null);
            if (data) sheets.push({ data, label: sheet.label });
        }
        return { studyId, study, sheets };
    }

    private async keep(userId: string, studyId: string, study: VideoStudy, apiKeyId?: string): Promise<void> {
        await this.deps.database.transaction(async (tx) => {
            // Formats described from it before follow whose it is and what is said in it, too.
            const { rows } = await tx.query("UPDATE video_formats SET study = $3::jsonb WHERE user_id = $1 AND study_id = $2 RETURNING id", [userId, studyId, JSON.stringify(study)]);
            if (!rows.length) await this.write(tx, userId, { studyId, study, apiKeyId });
            await tx.query("DELETE FROM video_formats WHERE user_id = $1 AND format IS NULL AND id NOT IN (SELECT id FROM video_formats WHERE user_id = $1 AND format IS NULL ORDER BY updated_at DESC, id LIMIT $2)", [userId, MOST_STUDIES]);
        });
    }

    // ── The rules ──

    /** Refuses a video that was studied as someone else's: it can't play in the user's own. */
    async refuseOthersVideo(userId: string, assetId: string, field = "assetId"): Promise<void> {
        const { rows } = await this.deps.database.query("SELECT 1 FROM video_formats WHERE user_id = $1 AND study_id = $2 AND study->>'whose' = 'someone_else' LIMIT 1", [userId, `sa_${assetId}`.slice(0, 60)]);
        if (rows.length) throw refuse(field, "others_video");
    }

    /** Refuses a picture an assistant adds that was taken from someone else's video, so that no model works from it. */
    async refuseOthersPicture(userId: string, bytes: Uint8Array, contentType: string, field: string): Promise<void> {
        const { rows } = await this.deps.database.query("SELECT DISTINCT study->'marks' AS marks FROM video_formats WHERE user_id = $1 AND study->>'whose' = 'someone_else'", [userId]);
        const marks = rows.flatMap((row) => json<string[]>(row.marks));
        if (!marks.length || !this.deps.renderer?.smallPicture) return;
        const small = await this.deps.renderer.smallPicture(bytes, contentType, AbortSignal.timeout(15_000)).catch(() => null), mark = small && pictureMark(small, 3);
        if (mark && isSamePicture(mark, marks)) throw refuse(field, "others_picture");
    }

    /**
     * Refuses a script that is a copy: a run of words from the original, or, when that is someone else's, a real person, a known
     * character, a song or a logo. `texts`: by the field the assistant wrote them in.
     */
    async refuseCopies(user: UserRow, { study }: FormatRow, texts: { field: string; text: string }[], apiKeyId?: string): Promise<void> {
        const copied = copiedWords(texts.map(({ text }) => text), study.fingerprints);
        if (copied.length) {
            const fields: Record<string, string[]> = {};
            for (const { text, words } of copied.slice(0, 10)) (fields[texts[text]!.field] ??= []).push(`copied_words: "${words}"`);
            throw new ApiError("VALIDATION_FAILED", fields);
        }
        if (study.whose === "mine") return;
        const { allowed, what } = await this.deps.moderator?.checkCopying?.(texts.map(({ text }) => text).filter(Boolean).join("\n"), user.id, apiKeyId) ?? { allowed: true, what: undefined };
        if (!allowed) throw refuse("script", `takes_from_original${what ? `: ${what}` : ""}`);
    }
}
