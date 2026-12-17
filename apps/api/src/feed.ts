import { randomUUID } from "node:crypto";
import { FEED_LIMITS, feedItemTopic, type AdminFeedItem, type AdminFeedStatus, type FeedItem, type FeedKind, type adminFeedItemInputSchema } from "@fantasmai/contracts";
import type { Locale } from "@fantasmai/i18n";
import type { z } from "zod";
import type { Row, Sql } from "./db";
import { ApiError } from "./errors";

/** What staff publish to everyone (feed_items): read by signed-in people, written through the admin routes. */

const time = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();

/** SQL for an item's state at the time in `param`; an item past its end counts as expired even if it was never shown. */
export const feedStatusSql = (param: string) => `CASE WHEN f.expires_at <= ${param} THEN 'expired' WHEN f.publish_at > ${param} THEN 'scheduled' ELSE 'live' END`;

/** Items published now for someone using the apps in `locale`, newest first. */
export async function publishedFeed(sql: Sql, now: number, locale: Locale): Promise<FeedItem[]> {
    const { rows } = await sql.query(`SELECT * FROM feed_items f WHERE ${feedStatusSql("$1")} = 'live' AND (f.locale IS NULL OR f.locale = $2)
        ORDER BY f.publish_at DESC, f.id DESC LIMIT $3`, [new Date(now).toISOString(), locale, FEED_LIMITS.items]);
    return rows.map((row) => {
        const item = { kind: row.kind as FeedKind, title: String(row.title), topic: String(row.topic) };
        return { ...item, id: String(row.id), summary: String(row.summary), topic: feedItemTopic(item), ...(row.url ? { url: String(row.url) } : {}), publishedAt: time(row.publish_at) };
    });
}

export function toAdminFeedItem(row: Row): AdminFeedItem {
    return {
        id: String(row.id), kind: row.kind as FeedKind, title: String(row.title), summary: String(row.summary), topic: String(row.topic),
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
    const values = [id ?? `fi_${randomUUID()}`, input.kind, input.title, input.summary, input.topic, input.url ?? null, input.locale ?? null, publishAt, expiresAt, at];
    const { rows: [saved] } = id
        ? await tx.query("UPDATE feed_items SET kind=$2, title=$3, summary=$4, topic=$5, url=$6, locale=$7, publish_at=$8, expires_at=$9, updated_at=$10 WHERE id=$1 RETURNING id", values)
        : await tx.query(`INSERT INTO feed_items (id, kind, title, summary, topic, url, locale, publish_at, expires_at, created_at, updated_at, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11) RETURNING id`, [...values, actorId]);
    if (!saved) throw new ApiError("NOT_FOUND");
    return String(saved.id);
}
