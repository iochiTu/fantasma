import { z } from "zod";
import { clippingEditInputs } from "./app-link";

/**
 * Clipping projects in the account (AGENT_PLATFORM_PLAN.md, part 5): what is said in a long video and the clips chosen from it, so that the
 * web app, the phone and assistants work on the same project. Text only: the video, the faces found in it and the finished clips stay on the
 * user's device. The web app keeps a project here only when its user wants that.
 */

export const CLIPPING_LIMITS = { projects: 200, clips: 500, sentences: 40_000, /** One project, as JSON. */ bodyBytes: 12 * 1024 * 1024, /** All of an account's. */ totalBytes: 80 * 1024 * 1024 } as const;

const sec = z.number().finite().nonnegative().max(1_000_000);
const range = { startSec: sec, endSec: sec };
export const clippingIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const sentenceSchema = z.object({ text: z.string().max(5000), ...range, words: z.array(z.object({ at: z.number().int().nonnegative(), ...range })).max(5000).optional() });
const clipSchema = z.object({
    id: clippingIdSchema, ...range,
    title: z.string().max(500),
    reason: z.string().max(2000).optional(),
    score: z.number().optional(),
    /** Found by this sound, not by what is said. */
    heard: z.string().max(40).optional(),
    suggested: z.boolean().optional(),
    rechecked: z.boolean().optional(),
    cropX: z.number().min(0).max(1).optional(),
    /** What was written to post with it (the web's ShortPublishDraft). */
    post: z.object({
        platform: z.string().max(40), title: z.string().max(2000), description: z.string().max(10_000), hashtags: z.string().max(2000), discloseAi: z.boolean(), updatedAt: z.string().max(40), exportedAt: z.string().max(40),
    }).partial().optional(),
    /** Its video is finished, in the Library of a browser of the user's. */
    made: z.literal(true).optional(),
});
export type ClippingClip = z.infer<typeof clipSchema>;

const contentShape = {
    title: z.string().max(500),
    durationSec: sec,
    language: z.string().max(35),
    quality: z.enum(["fast", "accurate"]),
    createdAt: z.string().datetime(),
    /** The user stopped it: the text ends here. */
    stoppedAtSec: sec.optional(),
    sentences: z.array(sentenceSchema).max(CLIPPING_LIMITS.sentences),
    pauses: z.array(z.object(range)).max(CLIPPING_LIMITS.sentences).optional(),
    sounds: z.array(z.object({ ...range, kind: z.string().max(40), strength: z.number() })).max(5000).optional(),
    silent: z.array(z.object(range)).max(CLIPPING_LIMITS.sentences).optional(),
    corrected: z.boolean().optional(),
    clips: z.array(clipSchema).max(CLIPPING_LIMITS.clips),
};
/** What a device sends of a project. */
export const clippingContentSchema = z.object(contentShape);
export type ClippingContent = z.infer<typeof clippingContentSchema>;

export const clippingProjectSchema = z.object({
    id: clippingIdSchema, ...contentShape,
    /** Every change names the version it was made on; PROJECT_CHANGED when there is a newer one. */
    version: z.number().int().positive(),
    updatedAt: z.string(),
    /** The assistant that changed it last, by the name the user knows it by, while that can be taken back. */
    changedBy: z.object({ name: z.string(), at: z.string() }).optional(),
});
export type ClippingProject = z.infer<typeof clippingProjectSchema>;
/** GET (with `?words=false` without the times of single words), PUT, POST …/edits and POST …/undo of /v1/clipping/:id */
export const clippingProjectResponseSchema = z.object({ project: clippingProjectSchema });

export const clippingSummarySchema = z.object({
    id: clippingIdSchema, title: z.string(), durationSec: sec, language: z.string(), clipCount: z.number().int(), madeCount: z.number().int(), version: z.number().int(), createdAt: z.string(), updatedAt: z.string(),
});
export type ClippingSummary = z.infer<typeof clippingSummarySchema>;
/** GET /v1/clipping: all of them, the last changed first. */
export const clippingListSchema = z.object({ projects: z.array(clippingSummarySchema) });

/** What a project may stop having: JSON can't say "undefined". */
export const CLIPPING_OPTIONAL = ["stoppedAtSec", "pauses", "sounds", "silent", "corrected"] as const;
/** PUT /v1/clipping/:id. Version 0 makes it and needs all of the content; later only what changed is sent, and `without` names what is gone. */
export const clippingSaveSchema = z.object({ version: z.number().int().nonnegative(), content: clippingContentSchema.partial(), without: z.array(z.enum(CLIPPING_OPTIONAL)).max(CLIPPING_OPTIONAL.length).optional() }).strict();
export type ClippingSave = z.infer<typeof clippingSaveSchema>;

/** POST /v1/clipping/:id/edits: the changes assistants make with edit_clips, made by the user on their phone. */
export const clippingEditsSchema = z.object({ version: z.number().int().positive(), ...clippingEditInputs }).strict();
export type ClippingEdits = z.infer<typeof clippingEditsSchema>;
