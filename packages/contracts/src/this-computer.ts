import { z } from "zod";
import { aspectRatioSchema } from "./catalog";

/**
 * "This computer": the web app makes AI pictures and clips on the user's own graphics card. ComfyUI answers no other
 * site, so the local agent (`node fantasmai-local.mjs website`) stands between: it listens on this computer only and
 * answers only our web app. Nothing of it reaches our servers, and it costs no credits.
 */

/** Always the same port, since the site's content security policy names the address (deploy/fly/web-security-headers.conf). */
export const THIS_COMPUTER_PORT = 47180;
export const THIS_COMPUTER_ADDRESS = `http://127.0.0.1:${THIS_COMPUTER_PORT}`;
/** Goes up when an older local app and the web no longer understand each other. */
export const THIS_COMPUTER_VERSION = 1;
export const THIS_COMPUTER_LIMITS = { references: 4, referenceBytes: 25 * 1024 ** 2, promptChars: 4000, waitSec: 25 } as const;
export const REFERENCE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

/** What the user still has to do before a model works, one thing at a time. */
export const localModelNeedSchema = z.discriminatedUnion("what", [
    z.object({ what: z.literal("comfyui") }),
    z.object({ what: z.literal("update"), version: z.string() }),
    z.object({ what: z.literal("files"), gb: z.number(), files: z.array(z.object({ file: z.string(), folder: z.string(), gb: z.number() })) }),
    /** Only they can say where they are and whether they accept it. */
    z.object({ what: z.literal("licence") }),
]);
export type LocalModelNeed = z.infer<typeof localModelNeedSchema>;

export const localModelSchema = z.object({
    id: z.string().min(1).max(100),
    name: z.string(),
    kind: z.enum(["image", "video"]),
    /** How well this computer does it. */
    works: z.enum(["well", "slow", "no"]),
    needs: localModelNeedSchema.optional(),
    /** The name of ComfyUI's template, which downloads the files, and their size. */
    template: z.string(),
    gb: z.number(),
    aspectRatios: z.array(aspectRatioSchema).min(1),
    /** Pictures it can follow; for a clip, the one it starts from and the one it ends on. */
    references: z.number().int().min(0),
    leastSec: z.number().optional(),
    mostSec: z.number().optional(),
    /** For clips, the one that suits this computer first ("720p", "480p"). */
    resolutions: z.array(z.string()).optional(),
    sound: z.boolean().optional(),
    /** How long the last one took: seconds for a picture, or for a second of a clip. */
    tookSec: z.number().positive().optional(),
    /** `notIn`: where its licence doesn't allow it, as region codes ("US", "EU"), which Intl.DisplayNames names in every language. */
    licence: z.object({ url: z.string().url(), notIn: z.array(z.string()) }).optional(),
    /** What its maker asks to be written beside the result. */
    credit: z.string().optional(),
});
export type LocalModel = z.infer<typeof localModelSchema>;

export const localStatusSchema = z.object({
    app: z.literal("fantasmai-local"),
    version: z.number().int(),
    graphics: z.object({ name: z.string(), memoryGb: z.number() }).optional(),
    comfyui: z.boolean(),
    models: z.array(localModelSchema),
});
export type LocalStatus = z.infer<typeof localStatusSchema>;

export const localUploadSchema = z.object({ id: z.string() });

export const localJobRequestSchema = z.object({
    model: z.string().min(1).max(100),
    prompt: z.string().trim().min(1).max(THIS_COMPUTER_LIMITS.promptChars),
    aspectRatio: aspectRatioSchema,
    /** Uploaded pictures, in order. For a clip: its first frame, then its last. */
    references: z.array(z.string().max(100)).max(THIS_COMPUTER_LIMITS.references).default([]),
    seconds: z.number().min(1).max(15).optional(),
    resolution: z.string().max(10).optional(),
    /** false: a silent clip, also from a model that makes the sound. */
    sound: z.boolean().optional(),
}).strict();
export type LocalJobRequest = z.input<typeof localJobRequestSchema>;

export const localJobStateSchema = z.object({
    id: z.string(),
    status: z.enum(["queued", "running", "succeeded", "failed", "canceled"]),
    progress: z.number().min(0).max(1),
    /** In English, from the local app: often what ComfyUI said. */
    error: z.string().optional(),
    contentType: z.string().optional(),
});
export type LocalJobState = z.infer<typeof localJobStateSchema>;

/** Why the local app refuses something; the web has the words (`cloud.thisComputer.errors`). */
export const LOCAL_ERRORS = ["not_ready", "bad_request", "bad_picture", "too_long", "unknown_job", "not_finished", "failed"] as const;
export type LocalError = (typeof LOCAL_ERRORS)[number];
export const localErrorSchema = z.object({ error: z.enum(LOCAL_ERRORS), message: z.string().optional() });
