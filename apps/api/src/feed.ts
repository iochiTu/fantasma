import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { FEED_LIMITS, feedItemTopic, type AdminFeedDraft, type AdminFeedItem, type AdminFeedStatus, type FeedDraftInput, type FeedDraftReview, type FeedGenre, type FeedItem, type FeedKind, type adminFeedItemInputSchema } from "@fantasmai/contracts";
import type { Locale } from "@fantasmai/i18n";
import type { z } from "zod";
import type { Database, Row, Sql } from "./db";
import { ApiError } from "./errors";

/** What staff publish to everyone (feed_items): read by signed-in people, written through the admin routes. */

const time = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();

const genreOf = (row: Row) => row.genre ? { genre: row.genre as FeedGenre } : {};

/** SQL for an item's state at the time in `param`; an item past its end counts as expired even if it was never shown. */
export const feedStatusSql = (param: string) => `CASE WHEN f.expires_at <= ${param} THEN 'expired' WHEN f.publish_at > ${param} THEN 'scheduled' ELSE 'live' END`;

/** Items published now for someone using the apps in `locale`, newest first. */
export async function publishedFeed(sql: Sql, now: number, locale: Locale): Promise<FeedItem[]> {
    const { rows } = await sql.query(`SELECT * FROM feed_items f WHERE ${feedStatusSql("$1")} = 'live' AND (f.locale IS NULL OR f.locale = $2)
        ORDER BY f.publish_at DESC, f.id DESC LIMIT $3`, [new Date(now).toISOString(), locale, FEED_LIMITS.items]);
    return rows.map((row) => {
        const item = { kind: row.kind as FeedKind, ...genreOf(row), title: String(row.title), topic: String(row.topic) };
        return { ...item, id: String(row.id), summary: String(row.summary), topic: feedItemTopic(item), ...(row.url ? { url: String(row.url) } : {}), publishedAt: time(row.publish_at) };
    });
}

export function toAdminFeedItem(row: Row): AdminFeedItem {
    return {
        id: String(row.id), kind: row.kind as FeedKind, ...genreOf(row), title: String(row.title), summary: String(row.summary), topic: String(row.topic),
        url: row.url ? String(row.url) : undefined, locale: row.locale ? row.locale as Locale : undefined,
        publishAt: time(row.publish_at), expiresAt: row.expires_at ? time(row.expires_at) : undefined, status: row.status as AdminFeedStatus,
        createdBy: String(row.created_by), createdByEmail: row.created_by_email ? String(row.created_by_email) : undefined,
        createdAt: time(row.created_at), updatedAt: time(row.updated_at),
    };
}

/** Adds an item, or replaces the one with `id`. */
export async function saveFeedItem(tx: Sql, input: z.output<typeof adminFeedItemInputSchema>, { id, actorId, now }: { id?: string; actorId: string; now: number }): Promise<string> {
    const at = new Date(now).toISOString();
    const publishAt = input.publishAt ? time(input.publishAt) : at;
    const expiresAt = input.expiresAt ? time(input.expiresAt) : null;
    if (expiresAt && expiresAt <= publishAt) throw new ApiError("VALIDATION_FAILED", { expiresAt: ["END_BEFORE_START"] });
    const values = [id ?? `fi_${randomUUID()}`, input.kind, input.title, input.summary, input.topic, input.url ?? null, input.locale ?? null, publishAt, expiresAt, at, input.genre ?? null];
    const { rows: [saved] } = id
        ? await tx.query("UPDATE feed_items SET kind=$2, title=$3, summary=$4, topic=$5, url=$6, locale=$7, publish_at=$8, expires_at=$9, updated_at=$10, genre=$11 WHERE id=$1 RETURNING id", values)
        : await tx.query(`INSERT INTO feed_items (id, kind, title, summary, topic, url, locale, publish_at, expires_at, created_at, updated_at, genre, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $12) RETURNING id`, [...values, actorId]);
    if (!saved) throw new ApiError("NOT_FOUND");
    return String(saved.id);
}

// ── Drafts (feed_drafts) ─────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60_000;

/** Whether `given` is the collector's token (FEED_UPLOAD_TOKEN), compared in constant time. */
export function isFeedUploadToken(expected: string, given: string): boolean {
    const digest = (value: string) => createHash("sha256").update(value).digest();
    return timingSafeEqual(digest(expected), digest(given));
}

/** Keeps uploaded drafts for an admin to review; a page drafted before is skipped. */
export async function addFeedDrafts(database: Database, drafts: FeedDraftInput[], now: number): Promise<{ added: number; skipped: number }> {
    let added = 0;
    await database.transaction(async (tx) => {
        for (const draft of drafts) {
            const { rowCount } = await tx.query(`INSERT INTO feed_drafts (id, kind, texts, source, url, expires_in_days, created_at, genre)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (url) DO NOTHING`,
                [`fd_${randomUUID()}`, draft.kind, JSON.stringify(draft.texts), draft.source, draft.url ?? null, draft.expiresInDays, new Date(now).toISOString(), draft.genre ?? null]);
            added += rowCount ?? 0;
        }
    });
    return { added, skipped: drafts.length - added };
}

export function toAdminFeedDraft(row: Row): AdminFeedDraft {
    return {
        id: String(row.id), kind: row.kind as FeedKind, ...genreOf(row), texts: row.texts as AdminFeedDraft["texts"], source: String(row.source), ...(row.url ? { url: String(row.url) } : {}),
        expiresInDays: Number(row.expires_in_days), createdAt: time(row.created_at),
    };
}

/** Takes a waiting draft out of review; NOT_FOUND once anyone has reviewed it, so it can't be published twice. */
export async function reviewFeedDraft(tx: Sql, id: string, status: "published" | "discarded", { actorId, now }: { actorId: string; now: number }): Promise<AdminFeedDraft> {
    const { rows: [row] } = await tx.query("UPDATE feed_drafts SET status = $2, reviewed_by = $3, reviewed_at = $4 WHERE id = $1 AND status = 'new' RETURNING *",
        [id, status, actorId, new Date(now).toISOString()]);
    if (!row) throw new ApiError("NOT_FOUND");
    return toAdminFeedDraft(row);
}

/** Publishes a draft as the admin left it: one item per language, all from now until it ends. Answers with the items' ids. */
export async function publishFeedDraft(tx: Sql, id: string, review: FeedDraftReview, { actorId, now }: { actorId: string; now: number }): Promise<{ id: string; title: string }[]> {
    await reviewFeedDraft(tx, id, "published", { actorId, now });
    const expiresAt = new Date(now + review.expiresInDays * DAY_MS).toISOString();
    const items: { id: string; title: string }[] = [];
    for (const [locale, text] of Object.entries(review.texts)) {
        const saved = await saveFeedItem(tx, { kind: review.kind, genre: review.genre, ...text, url: review.url, locale: locale as Locale, expiresAt }, { actorId, now });
        items.push({ id: saved, title: text.title });
    }
    return items;
}
