import { z } from "zod";

/**
 * Posting a finished video to the user's own TikTok or YouTube account (apps/api/src/social.ts). Off until the operator adds
 * the platform's app keys; only from the user's own session, never by an agent, and only when they press Post.
 */
export const SOCIAL_PLATFORMS = ["tiktok", "youtube"] as const;
export const socialPlatformSchema = z.enum(SOCIAL_PLATFORMS);
export type SocialPlatform = z.infer<typeof socialPlatformSchema>;

/** Where the platform sends the user back to, in the web app: its address has to be registered with the platform. */
export const socialReturnPath = (platform: SocialPlatform) => `/connect/${platform}`;

/** TikTok's names; YouTube's public, unlisted and private are PUBLIC, UNLISTED and PRIVATE here. */
export const SOCIAL_AUDIENCES = ["PUBLIC_TO_EVERYONE", "FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY", "PUBLIC", "UNLISTED", "PRIVATE"] as const;
export type SocialAudience = (typeof SOCIAL_AUDIENCES)[number];

export const SOCIAL_LIMITS = {
    /** One video: what the web app makes is far smaller. */
    maxBytes: 1024 * 1024 * 1024,
    tiktok: { text: 2200 },
    youtube: { title: 100, description: 5000 },
} as const;

export const socialAccountSchema = z.object({ platform: socialPlatformSchema, name: z.string(), connectedAt: z.string() });
export type SocialAccount = z.infer<typeof socialAccountSchema>;
/** `platforms`: the ones that are set up here. None: posting is off. */
export const socialStatusSchema = z.object({ platforms: z.array(socialPlatformSchema), accounts: z.array(socialAccountSchema) });
export type SocialStatus = z.infer<typeof socialStatusSchema>;

export const socialConnectResponseSchema = z.object({ url: z.string().url() });
export const socialFinishRequestSchema = z.object({ code: z.string().min(1).max(4096), state: z.string().min(1).max(512) }).strict();
export const socialAccountResponseSchema = z.object({ account: socialAccountSchema });

/** What the account may do right now, asked afresh each time the form opens. */
export const socialOptionsSchema = z.object({
    account: socialAccountSchema,
    audiences: z.array(z.enum(SOCIAL_AUDIENCES)),
    /** TikTok only: what the account's own settings turn off. */
    commentsOff: z.boolean().optional(), duetsOff: z.boolean().optional(), stitchesOff: z.boolean().optional(),
    maxDurationSec: z.number().positive().optional(),
    /** The platform hasn't reviewed this app yet, so posts stay private. */
    privateOnly: z.boolean().optional(),
});
export type SocialOptions = z.infer<typeof socialOptionsSchema>;

const video = { bytes: z.number().int().positive().max(SOCIAL_LIMITS.maxBytes), durationSec: z.number().positive() };
/** YouTube refuses these two characters. */
const youtubeText = (max: number) => z.string().trim().max(max).regex(/^[^<>]*$/);
/** Everything the user chose. Nothing is filled in for them here: what is missing is refused. */
export const socialPostRequestSchema = z.discriminatedUnion("platform", [
    z.object({
        platform: z.literal("tiktok"), ...video,
        text: z.string().trim().max(SOCIAL_LIMITS.tiktok.text),
        audience: z.enum(["PUBLIC_TO_EVERYONE", "FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"]),
        comments: z.boolean(), duets: z.boolean(), stitches: z.boolean(),
        /** It promotes the user's own business, or somebody paid for it. */
        ownBrand: z.boolean(), paidPartnership: z.boolean(),
        madeWithAi: z.boolean(),
    }).strict(),
    z.object({
        platform: z.literal("youtube"), ...video,
        title: youtubeText(SOCIAL_LIMITS.youtube.title).pipe(z.string().min(1)),
        description: youtubeText(SOCIAL_LIMITS.youtube.description),
        audience: z.enum(["PUBLIC", "UNLISTED", "PRIVATE"]),
        madeForKids: z.boolean(), madeWithAi: z.boolean(),
    }).strict(),
]);
export type SocialPostRequest = z.infer<typeof socialPostRequestSchema>;

/** `ticket` goes back in this header with the video's bytes (PUT /v1/social/video): nothing about the post is kept on our server. */
export const SOCIAL_TICKET_HEADER = "Upload-Ticket";
export const socialPostStartSchema = z.object({ ticket: z.string() });
export const socialPostSentSchema = z.object({ id: z.string() });

/** Why a platform refused, as far as a user can do something about it. */
export const SOCIAL_PROBLEMS = ["privateAccountNeeded", "tooManyPosts", "appLimit", "tooLong", "badFile", "rules", "notAllowed", "other"] as const;
export type SocialProblem = (typeof SOCIAL_PROBLEMS)[number];
export const socialPostStatusSchema = z.object({
    state: z.enum(["processing", "posted", "failed"]),
    problem: z.enum(SOCIAL_PROBLEMS).optional(),
    /** Where it, or the account it is on, can be seen. */
    url: z.string().url().optional(),
    /** Who can see it, when the platform says. */
    audience: z.enum(SOCIAL_AUDIENCES).optional(),
});
export type SocialPostStatus = z.infer<typeof socialPostStatusSchema>;
