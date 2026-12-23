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

/** What kind of video an item is about, which readers can filter by; names are in `common:feed.genres`. */
export const FEED_GENRES = ["ai", "funny", "beauty", "fashion", "food", "travel", "music", "gaming", "animals", "sports", "drama", "lifestyle"] as const;
export const feedGenreSchema = z.enum(FEED_GENRES);
export type FeedGenre = z.infer<typeof feedGenreSchema>;

export const FEED_LIMITS = { titleChars: 120, summaryChars: 500, urlChars: 2000, items: 50 } as const;

export const feedItemSchema = z.object({
    id: z.string(),
    kind: feedKindSchema,
    /** Left out when staff set none, or when it is newer than this build knows: that must not hide the whole feed. */
    genre: feedGenreSchema.optional().catch(undefined),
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
    genre: feedGenreSchema.nullish(),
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
    genre?: FeedGenre;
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

/**
 * Drafts for the feed: what the collector on a staff member's computer (apps/api/scripts/collect-feed.ts) found and wrote.
 * Nobody sees one until an admin publishes it, which makes one item per language it is written in.
 */
export const FEED_DRAFT_LIMITS = { perUpload: 30, sourceChars: 80, days: 90 } as const;

export const feedDraftTextSchema = z.object({
    title: z.string().trim().min(1).max(FEED_LIMITS.titleChars),
    summary: z.string().trim().max(FEED_LIMITS.summaryChars).default(""),
    topic: z.string().trim().max(SHORT_LIMITS.ideaChars).default(""),
});
export type FeedDraftText = z.infer<typeof feedDraftTextSchema>;

/** What an admin publishes from a draft (POST /v1/admin/feed/drafts/:id/publish), as they left it. */
export const feedDraftReviewSchema = z.object({
    kind: feedKindSchema,
    genre: feedGenreSchema.nullish(),
    texts: z.record(z.enum(SUPPORTED_LOCALES), feedDraftTextSchema).refine((texts) => Object.keys(texts).length > 0),
    /** The page it is about (https only), which is only ever drafted once. Left out for an original idea. */
    url: z.string().trim().max(FEED_LIMITS.urlChars).refine(isHttps).nullish(),
    /** How long it stays up once it is published. */
    expiresInDays: z.number().int().min(1).max(FEED_DRAFT_LIMITS.days),
});
export type FeedDraftReview = z.infer<typeof feedDraftReviewSchema>;

export const feedDraftInputSchema = feedDraftReviewSchema.extend({ source: z.string().trim().min(1).max(FEED_DRAFT_LIMITS.sourceChars) });
export type FeedDraftInput = z.infer<typeof feedDraftInputSchema>;

/** POST /v1/feed/drafts, signed with FEED_UPLOAD_TOKEN. */
export const feedDraftUploadSchema = z.object({ drafts: z.array(feedDraftInputSchema).min(1).max(FEED_DRAFT_LIMITS.perUpload) });
/** `skipped`: pages drafted before, whatever became of them. */
export const feedDraftUploadResponseSchema = z.object({ added: z.number().int(), skipped: z.number().int() });

export type AdminFeedDraft = FeedDraftInput & { id: string; createdAt: string };

/** The items published after `seen`, the publish time of the newest one someone was shown; all of them when it is empty. */
export function unseenFeedItems<T extends Pick<FeedItem, "publishedAt">>(items: readonly T[], seen: string): T[] {
    return items.filter((item) => Date.parse(item.publishedAt) > (Date.parse(seen) || 0));
}

/** The topic a published item suggests, if any. */
export function feedItemTopic(item: Pick<AdminFeedItem, "kind" | "title" | "topic">): string {
    return item.topic || (item.kind === "update" ? "" : item.title);
}

/** One choice in the apps' feed filter: what sort of item it is (news, trends…) or what kind of video it is about (funny, beauty…). */
export type FeedFilter = FeedKind | FeedGenre;

/** The order the filter lists them in: news and trends first, then genres, then product updates. */
const FEED_FILTER_ORDER: readonly FeedFilter[] = ["news", "trend", "idea", ...FEED_GENRES, "update"];

export function matchesFeedFilter(item: Pick<FeedItem, "kind" | "genre">, filter: FeedFilter): boolean {
    return item.kind === filter || item.genre === filter;
}

/** The choices that would show something, with how many items each has. */
export function feedFilters(items: readonly Pick<FeedItem, "kind" | "genre">[]): { value: FeedFilter; count: number }[] {
    return FEED_FILTER_ORDER.map((value) => ({ value, count: items.filter((item) => matchesFeedFilter(item, value)).length })).filter(({ count }) => count > 0);
}
