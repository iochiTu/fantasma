import { z } from "zod";
import { aspectRatioSchema } from "./catalog";
import { generationStatusSchema } from "./generation";

/**
 * Story pipeline data (PLAN.md §5). These rows are owned by the server: background jobs update takes
 * while people edit, so they live in Postgres, and canvas documents only reference their ids.
 */

export const storyFormatSchema = z.enum(["long", "short"]);
export const STORY_STEPS = ["idea", "script", "cast", "storyboard", "export"] as const;
export const storyStepSchema = z.enum(STORY_STEPS);
export const SHOT_TRANSITIONS = ["cut", "continue", "crossfade"] as const;
export const shotTransitionSchema = z.enum(SHOT_TRANSITIONS);

export const takeSchema = z.object({
    id: z.string(),
    kind: z.enum(["image", "video", "audio"]),
    assetId: z.string().optional(),
    modelId: z.string(),
    prompt: z.string(),
    seed: z.number().int().optional(),
    status: generationStatusSchema,
    credits: z.number().int().nonnegative(),
    selected: z.boolean(),
});
export type Take = z.infer<typeof takeSchema>;

export const shotSchema = z.object({
    id: z.string(),
    order: z.number().int().nonnegative(),
    description: z.string(),
    camera: z.string().default(""),
    durationSec: z.number().positive().max(30),
    characterIds: z.array(z.string()).default([]),
    dialogue: z.string().optional(),
    voiceover: z.string().optional(),
    transition: shotTransitionSchema.default("cut"),
    takes: z.array(takeSchema).default([]),
});
export type Shot = z.infer<typeof shotSchema>;

export const sceneSchema = z.object({
    id: z.string(),
    order: z.number().int().nonnegative(),
    title: z.string(),
    summary: z.string().default(""),
    shots: z.array(shotSchema),
});
export type Scene = z.infer<typeof sceneSchema>;

export const characterSchema = z.object({
    id: z.string(),
    name: z.string().min(1),
    description: z.string(),
    voiceId: z.string().optional(),
    refAssetIds: z.array(z.string()).default([]),
});
export type Character = z.infer<typeof characterSchema>;

export const styleBibleSchema = z.object({
    preset: z.string().default("cinematic"),
    palette: z.string().default(""),
    lighting: z.string().default(""),
    lens: z.string().default(""),
    negative: z.string().default(""),
    refAssetIds: z.array(z.string()).default([]),
});
export type StyleBible = z.infer<typeof styleBibleSchema>;

export const storySchema = z.object({
    id: z.string(),
    projectId: z.string(),
    title: z.string(),
    format: storyFormatSchema,
    aspect: aspectRatioSchema,
    targetSec: z.number().positive(),
    /** Language the script and voiceover are written in; can differ from the UI language. */
    contentLocale: z.string().min(2),
    logline: z.string().default(""),
    step: storyStepSchema.default("idea"),
    style: styleBibleSchema,
    cast: z.array(characterSchema).default([]),
    scenes: z.array(sceneSchema).default([]),
});
export type Story = z.infer<typeof storySchema>;

export function storyShots(story: Pick<Story, "scenes">): Shot[] {
    return [...story.scenes].sort((a, b) => a.order - b.order).flatMap((scene) => [...scene.shots].sort((a, b) => a.order - b.order));
}

export function storyDurationSec(story: Pick<Story, "scenes">): number {
    return storyShots(story).reduce((sum, shot) => sum + shot.durationSec, 0);
}
