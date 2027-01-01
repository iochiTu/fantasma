import { z } from "zod";
import { speechVoiceSchema } from "./catalog";
import { BUILTIN_BGM_IDS } from "./builtin-audio";
import { PRODUCTION_KINDS, PRODUCTION_STATUSES, PRODUCTION_STEPS, PRODUCTION_VERSIONS, PRODUCTION_WAITS, PRODUCTION_WARNINGS } from "./productions";
import { assetSchema } from "./assets";
import { BRAND_LIMITS, COVER_THEMES } from "./brand";
import { apiErrorCodeSchema } from "./errors";
import { STORY_LIMITS } from "./story";
import { aspectRatioSchema } from "./catalog";

/**
 * Whole videos as the user's own page shows them (`/v1/videos`, session only; REDESIGN_PLAN.md): the same productions that assistants
 * make with plan_video, whoever asked for them. The server says what is so; each app says it in its own language.
 */

/** Where people post by hand. The app opens the page there; it never posts by itself. */
export const VIDEO_PLATFORMS = ["tiktok", "youtube", "instagram", "x"] as const;
export type VideoPlatform = (typeof VIDEO_PLATFORMS)[number];

export const videoPostSchema = z.object({
    title: z.string().trim().max(100),
    description: z.string().trim().max(2200),
    tags: z.string().trim().max(200),
    /** "Made with AI" stands at the end of the text. */
    sayAi: z.boolean(),
    /** The name of the key or app whose assistant wrote it. Gone once the user changes the words. */
    by: z.string().max(64).optional(),
}).strict();
export type VideoPost = z.infer<typeof videoPostSchema>;

export const MAX_NOTES_CHARS = 2000;
/** What an assistant should change in a video, in the user's words. It is kept until the assistant says it is done, or the user removes it. */
export const videoNotesSchema = z.object({ text: z.string().trim().min(1).max(MAX_NOTES_CHARS), at: z.string().datetime() }).strict();

/** What the user noted about a video. */
export const videoMarksSchema = z.object({
    /** Where they say they posted it, by hand. */
    posted: z.array(z.object({ platform: z.enum(VIDEO_PLATFORMS), at: z.string().datetime() })).max(40).optional(),
    post: videoPostSchema.optional(),
    notes: videoNotesSchema.nullish(),
    /** They don't want to post it now: Create stops offering it. */
    notNow: z.boolean().optional(),
    /** It says much the same as another one (`like`), and that is how they want it. */
    alikeOk: z.boolean().optional(),
    /** The cover that was made for it last (`cover` on the video, while the file exists). */
    coverAssetId: z.string().min(1).max(100).optional(),
}).strict();
export type VideoMarks = z.infer<typeof videoMarksSchema>;

/** So many videos of the list, and so many pictures of each, come with their pictures. */
export const LISTED_WITH_FRAMES = 6;
export const LISTED_FRAMES = 6;
/** At most this many plans are written at the same time for one account. */
export const MAX_PLANS_AT_ONCE = 3;
/** Photos of the thing a video is about, given with the wish. */
export const MAX_VIDEO_PHOTOS = 4;
/** Shorter than this, a wish says too little to write anything from. */
export const MIN_BRIEF_CHARS = 10;

/** POST /v1/videos, with an Idempotency-Key: asking again with the same key finds the same video. */
export const createVideoSchema = z.object({
    brief: z.string().trim().min(MIN_BRIEF_CHARS).max(STORY_LIMITS.ideaChars),
    kind: z.enum(PRODUCTION_KINDS).optional(),
    targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).optional(),
    language: z.string().min(2).max(35).optional(),
    aspectRatio: aspectRatioSchema.optional(),
    /** The user's photos (image assets) of the one thing it is about: pictures are drawn after them. */
    photos: z.array(z.string().min(1).max(100)).max(MAX_VIDEO_PHOTOS).optional(),
    /** A script the user pasted, used as it is: nothing is written, so nothing is charged. `brief` is then what they pasted. */
    script: z.object({
        title: z.string().trim().max(STORY_LIMITS.titleChars).optional(),
        shots: z.array(z.object({ shows: z.string().trim().max(1000).optional(), line: z.string().trim().max(1000).optional() }).strict()
            .refine(({ shows, line }) => Boolean(shows || line), "empty_shot")).min(1).max(STORY_LIMITS.maxShotsPerScene),
    }).strict().optional(),
    /** The next episode of this video (its id or its story's): people, places, look and shape stay, and `brief` is what is new this time. */
    after: z.string().min(1).max(100).optional(),
    /** A format of the user's that the script follows (`formats` in the list), and what it asks to be told. */
    format: z.object({ id: z.string().min(1).max(100), from: z.enum(["recipe", "video"]), inputs: z.record(z.string().max(100), z.string().trim().max(500)).optional() }).strict().optional(),
}).strict();
export type CreateVideo = z.input<typeof createVideoSchema>;

/** POST /v1/videos/:id/start. `maxCredits` as the video's `goOn` or a version gives it; without it, a script that wasn't finished is written on. */
export const startVideoSchema = z.object({
    maxCredits: z.number().int().positive().max(1_000_000).optional(),
    version: z.enum(PRODUCTION_VERSIONS).optional(),
    showPicturesFirst: z.boolean().optional(),
}).strict();
export type StartVideo = z.input<typeof startVideoSchema>;

/** PATCH /v1/videos/:id. The words of a shot only while it is a plan. */
export const updateVideoSchema = z.object({
    title: z.string().trim().min(1).max(STORY_LIMITS.titleChars).optional(),
    shots: z.array(z.object({
        id: z.string().min(1).max(100),
        shows: z.string().trim().min(1).max(1000).optional(),
        line: z.string().trim().max(1000).optional(),
    }).strict()).max(STORY_LIMITS.maxShots).optional(),
    marks: videoMarksSchema.optional(),
    /** Which of a plan's openings it begins with, from 1. */
    opening: z.number().int().positive().max(5).optional(),
    /** One of the user's saved looks for a plan, or null for none. */
    look: z.string().min(1).max(100).nullable().optional(),
}).strict();
export type UpdateVideo = z.input<typeof updateVideoSchema>;

/** POST /v1/videos/:id/rewrite: the script of a plan again, with what should be new. */
export const rewriteVideoSchema = z.object({ note: z.string().trim().min(MIN_BRIEF_CHARS).max(500) }).strict();
/** POST /v1/videos/finish: a story made step by step, on the phone say, becomes a video with one price. */
export const finishStorySchema = z.object({ storyId: z.string().min(1).max(100) }).strict();

/** POST /v1/videos/:id/cover: large words over the picture of one of its shots, for the list of videos on a platform. Free. */
export const makeVideoCoverSchema = z.object({
    shotId: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(BRAND_LIMITS.coverTitleChars),
    /** A small label above. */
    badge: z.string().trim().max(BRAND_LIMITS.coverLineChars).optional(),
    theme: z.enum(COVER_THEMES).optional(),
}).strict();
export type MakeVideoCover = z.input<typeof makeVideoCoverSchema>;

/** A format of the user's that our writer can follow: a recipe (kept from a video, or saved by an assistant), or how a video they showed is built. */
export const usableFormatSchema = z.object({
    id: z.string(), from: z.enum(["recipe", "video"]), title: z.string(), description: z.string().optional(),
    /** What changes with every video and has to be said. */
    inputs: z.array(z.object({ name: z.string(), optional: z.boolean().optional(), help: z.string().optional() })),
});
export type UsableFormat = z.infer<typeof usableFormatSchema>;

/** The caption looks a video can be changed to. */
export const VIDEO_CAPTIONS = ["off", "viral", "karaoke", "drama", "minimal"] as const;
/** Looks to choose from by name; the names are what the image model reads. */
export const VIDEO_LOOKS = { cinematic: "cinematic", documentary: "documentary", bright: "bright, clean commercial photography", anime: "anime", cartoon: "3d animation", watercolor: "watercolor illustration" } as const;
export type VideoLookName = keyof typeof VIDEO_LOOKS;

/**
 * POST /v1/videos/:id/change, with an Idempotency-Key: what the user pointed at. A finished video stays as it is and the change is planned in
 * a new version; one that isn't finished is planned again itself. Nothing is made or charged until that is started.
 */
export const changeVideoRequestSchema = z.object({
    shots: z.array(z.object({
        id: z.string().min(1).max(100),
        /** Another picture; in words what should be different, if the user said. */
        redraw: z.string().trim().max(STORY_LIMITS.noteChars).optional(),
        line: z.string().trim().max(1000).optional(),
        /** A still becomes an AI clip. */
        move: z.literal(true).optional(),
        leaveOut: z.literal(true).optional(),
    }).strict().refine(({ redraw, line, move, leaveOut }) => redraw !== undefined || line !== undefined || move || leaveOut, "no_change")).max(STORY_LIMITS.maxShots).optional(),
    voice: speechVoiceSchema.optional(),
    music: z.enum(["none", ...BUILTIN_BGM_IDS]).optional(),
    captions: z.enum(VIDEO_CAPTIONS).optional(),
    look: z.enum(Object.keys(VIDEO_LOOKS) as [VideoLookName, ...VideoLookName[]]).optional(),
}).strict().refine((change) => Boolean(change.shots?.length || change.voice || change.music || change.captions || change.look), "no_change");
export type ChangeVideoRequest = z.input<typeof changeVideoRequestSchema>;

const warningSchema = z.object({
    code: z.enum(PRODUCTION_WARNINGS), shot: z.number().int().positive().optional(), value: z.string().optional(), refused: z.boolean().optional(),
    seconds: z.number().optional(), asked: z.number().optional(),
});
/** Finished and all, of one kind of part. */
const madeSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);

export const videoShotSchema = z.object({
    id: z.string(),
    seconds: z.number(),
    shows: z.string(),
    /** What is said in it, and whether a character says it ("Name: words") rather than the narrator. */
    line: z.string().optional(),
    dialogue: z.boolean().optional(),
    /** What it is in the video: `own`, a video the user gave. */
    as: z.enum(["picture", "clip", "own", "card"]),
    picture: assetSchema.optional(),
    /** Its picture or clip couldn't be made in this run. */
    failed: z.enum(["refused", "failed"]).optional(),
    /** What is still to be made for it, as it is planned now. */
    todo: z.array(z.enum(["picture", "voice", "clip"])).optional(),
});
export type VideoShot = z.infer<typeof videoShotSchema>;

export const videoSchema = z.object({
    id: z.string(),
    storyId: z.string(),
    title: z.string(),
    brief: z.string(),
    status: z.enum(PRODUCTION_STATUSES),
    step: z.enum(PRODUCTION_STEPS),
    waitingFor: z.enum(PRODUCTION_WAITS).optional(),
    errorCode: apiErrorCodeSchema.optional(),
    kind: z.enum(PRODUCTION_KINDS),
    version: z.enum(PRODUCTION_VERSIONS),
    aspectRatio: aspectRatioSchema,
    language: z.string(),
    lengthSec: z.number(),
    /** No plan yet: the scenes as far as they are thought of, and how many have their shots. */
    writing: z.object({ scenes: z.array(z.string()), written: z.number().int().nonnegative() }).optional(),
    shots: z.array(videoShotSchema),
    made: z.object({ pictures: madeSchema, voices: madeSchema, clips: madeSchema }),
    /** A plan's versions, cheapest first. `credits` is what is still charged, `maxCredits` the limit to send. */
    versions: z.array(z.object({ version: z.enum(PRODUCTION_VERSIONS), clips: z.number().int().nonnegative(), credits: z.number().int().nonnegative(), maxCredits: z.number().int().positive() })),
    /** What the rest costs as it is planned now, for anything that can be started or gone on with. Missing when a model it needs is switched off. */
    goOn: z.object({ credits: z.number().int().nonnegative(), maxCredits: z.number().int().positive() }).optional(),
    /** The same with every clip still to be made left out. */
    goOnWithPictures: z.object({ credits: z.number().int().nonnegative(), maxCredits: z.number().int().positive() }).optional(),
    /** Credits charged for it so far, its script included. */
    spent: z.number().int().nonnegative(),
    writingCredits: z.number().int().nonnegative(),
    /** What the user last said yes to; `where`: the name of the key or app it was said through, none in Fantasmai itself. */
    agreed: z.object({ credits: z.number().int().nonnegative(), at: z.string(), where: z.string().optional() }).optional(),
    /** The name of the key or app that asked for it, none in Fantasmai itself. It stays when that is disconnected. */
    askedIn: z.string().optional(),
    /** Fantasmai's text model wrote the script, not the assistant. */
    writtenHere: z.boolean(),
    /** The user pasted the script. */
    pasted: z.boolean().optional(),
    /** The name of the key or app whose assistant wrote the script, in a version that was asked for here. */
    scriptIn: z.string().optional(),
    /** Its pictures were drawn after the user's photos. */
    fromPhotos: z.boolean().optional(),
    /** Which version of the video it is, and all of them, this one too, once there are several. */
    number: z.number().int().positive(),
    copies: z.array(z.object({ id: z.string(), storyId: z.string(), number: z.number().int().positive(), status: z.enum(PRODUCTION_STATUSES), finished: z.boolean(), language: z.string().optional() })),
    /** Too long for our server: the user's computer puts it together. */
    long: z.boolean(),
    warnings: z.array(warningSchema),
    /** The last video that was finished, also while something else is planned. */
    file: assetSchema.optional(),
    /** It was finished on the user's computer, and is only there. */
    onDevice: z.boolean(),
    /** The newest cover made for it, here or by an assistant. */
    cover: assetSchema.optional(),
    /** The brand's handle, when its look is on this video. */
    look: z.string().optional(),
    /** The saved look's id, while a plan's can still be changed. */
    lookId: z.string().optional(),
    /** Several ways to open it, while one can still be chosen. */
    openings: z.object({ chosen: z.number().int().positive(), list: z.array(z.object({ line: z.string().optional(), shows: z.string().optional() })) }).optional(),
    /** Other openings can be written for it. */
    canOpen: z.boolean().optional(),
    episode: z.number().int().positive().optional(),
    /** A finished video of theirs that says much the same. */
    like: z.object({ storyId: z.string(), title: z.string() }).optional(),
    /** The format that was kept from it. */
    keptAs: z.string().optional(),
    marks: videoMarksSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
});
export type Video = z.infer<typeof videoSchema>;

export const videoResponseSchema = z.object({ video: videoSchema });

export const videoSummarySchema = videoSchema.pick({ id: true, storyId: true, title: true, status: true, step: true, waitingFor: true, askedIn: true, marks: true, createdAt: true, updatedAt: true })
    .extend({
        coverUrl: z.string().optional(), finished: z.boolean(), number: z.number().int().positive(),
        /** The first version's id, on the others. */
        versionOf: z.string().optional(),
        /** Of the newest that are being made or wait for an answer: their first pictures, and how far they are. */
        frames: z.array(z.string()).optional(),
        made: videoSchema.shape.made.optional(),
    });
export type VideoSummary = z.infer<typeof videoSummarySchema>;

/** GET /v1/videos: the newest first, and what the box says before anything is written. */
export const videosResponseSchema = z.object({
    videos: z.array(videoSummarySchema),
    /** Whether photos can be given with a wish on this server. */
    photos: z.boolean(),
    /** The user's formats that our writer can follow, and whether one can be taken from a video here. */
    formats: z.array(usableFormatSchema), like: z.boolean(),
    /** Whether this server can draw the words of a cover. */
    covers: z.boolean(),
    looks: z.array(z.object({ id: z.string(), name: z.string(), usual: z.boolean() })),
    /** The companies the user's words go to, with the providers set up now. */
    companies: z.array(z.string()),
    /** What writing a plan usually costs, and a 30-second short of slowly moving pictures. */
    usual: z.object({ words: z.number().int().nonnegative(), writing: z.number().int().nonnegative(), pictures: z.number().int().positive().optional() }),
});
export type VideosResponse = z.infer<typeof videosResponseSchema>;
