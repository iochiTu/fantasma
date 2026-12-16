import { SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n/config";
import { z } from "zod";
import { SHORT_LIMITS } from "./shorts";

/**
 * What Fantasmai's staff publish to everyone (apps/admin → Published content): trending topics, news, ideas and product
 * updates, shown beside the web's Shorts studio from their publish time until they expire.
 */
export const FEED_KINDS = ["trend", "news", "idea", "update"] as const;
export const feedKindSchema = z.enum(FEED_KINDS);
export type FeedKind = z.infer<typeof feedKindSchema>;

export const FEED_LIMITS = { titleChars: 120, summaryChars: 500, urlChars: 2000, items: 50 } as const;

export const feedItemSchema = z.object({
    id: z.string(),
    kind: feedKindSchema,
    title: z.string(),
    summary: z.string(),
    /** The topic a click puts in the studio; empty when the item is only to be read. */
    topic: z.string(),
    url: z.string().optional(),
    publishedAt: z.string(),
});
export type FeedItem = z.infer<typeof feedItemSchema>;

/** GET /v1/feed: what is published now in the reader's language, newest first. */
export const feedResponseSchema = z.object({ items: z.array(feedItemSchema) });

const isHttps = (value: string) => URL.canParse(value) && new URL(value).protocol === "https:";

/** POST /v1/admin/feed and PUT /v1/admin/feed/:id */
export const adminFeedItemInputSchema = z.object({
    kind: feedKindSchema,
    title: z.string().trim().min(1).max(FEED_LIMITS.titleChars),
    summary: z.string().trim().max(FEED_LIMITS.summaryChars).default(""),
    /** Left empty, trends, news and ideas use their title; an update then offers no topic. */
    topic: z.string().trim().max(SHORT_LIMITS.ideaChars).default(""),
    /** Where to read more (https only). */
    url: z.string().trim().max(FEED_LIMITS.urlChars).refine(isHttps).nullish(),
    /** The language it is written in: only people using the apps in it see it. Null: everyone. */
    locale: z.enum(SUPPORTED_LOCALES).nullish(),
    /** Left out: now. */
    publishAt: z.string().datetime({ offset: true }).nullish(),
    /** Left out: never. */
    expiresAt: z.string().datetime({ offset: true }).nullish(),
});
export type AdminFeedItemInput = z.input<typeof adminFeedItemInputSchema>;

export const ADMIN_FEED_STATUSES = ["live", "scheduled", "expired"] as const;
export type AdminFeedStatus = (typeof ADMIN_FEED_STATUSES)[number];

export type AdminFeedItem = {
    id: string;
    kind: FeedKind;
    title: string;
    summary: string;
    topic: string;
    url?: string;
    locale?: Locale;
    publishAt: string;
    expiresAt?: string;
    status: AdminFeedStatus;
    createdBy: string;
    createdByEmail?: string;
    createdAt: string;
    updatedAt: string;
};

/** The items published after `seen`, the publish time of the newest one someone was shown; all of them when it is empty. */
export function unseenFeedItems<T extends Pick<FeedItem, "publishedAt">>(items: readonly T[], seen: string): T[] {
    return items.filter((item) => Date.parse(item.publishedAt) > (Date.parse(seen) || 0));
}

/** The topic a published item suggests, if any. */
export function feedItemTopic(item: Pick<AdminFeedItem, "kind" | "title" | "topic">): string {
    return item.topic || (item.kind === "update" ? "" : item.title);
}
