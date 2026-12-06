import { tool, zodSchema, type ToolSet } from "ai";
import { z } from "zod";
import { toolDescriptions, toolInputSchemas } from "@infinite-canvas/shared/canvas/tools/schemas";
import { runSiteTool } from "@workbench/lib/agent/agent-site-tools";
import { currentLocale } from "@workbench/lib/i18n";

const siteSchemas = {
    canvas_list_models: toolInputSchemas.canvas_list_models,
    prompts_search: toolInputSchemas.prompts_search,
    assets_add: toolInputSchemas.assets_add,
} as const;

const planStepSchema = z.object({
    title: z.string().min(1),
    status: z.enum(["pending", "in_progress", "completed"]),
});

/** 生成类工具只创建待确认卡片，真正的生成由用户确认后从卡片发起。 */
const imageParams = {
    model: z.string().optional().describe("Optional image model ID; must come from the model list"),
    quality: z.string().optional().describe("Image quality, such as auto, low, medium or high"),
    ratio: z.string().optional().describe("Aspect ratio, such as 1:1, 2:3 or 16:9"),
    scale: z.string().optional().describe("Resolution tier, such as 1k, 2k, 4k or auto"),
    count: z.number().int().min(1).max(10).optional().describe("Number of images to generate"),
};

const videoParams = {
    model: z.string().optional().describe("Optional video model ID; must come from the model list"),
    ratio: z.string().optional().describe("Video aspect ratio, such as 16:9, 9:16 or 1:1"),
    resolution: z.string().optional().describe("Resolution, such as 720 or 1080"),
    seconds: z.number().optional().describe("Video length in seconds"),
    generateAudio: z.boolean().optional().describe("Whether to generate sound"),
    watermark: z.boolean().optional().describe("Whether to add a watermark"),
    mode: z.enum(["frames", "reference"]).optional().describe("First/last frame mode or all-in-one reference mode"),
};

const audioParams = {
    model: z.string().optional().describe("Optional audio model ID; must come from the model list"),
    voice: z.string().optional().describe("Voice value"),
    format: z.string().optional().describe("Audio format, such as mp3 or wav"),
    speed: z.string().optional().describe("Speech speed, such as 1 or 1.25"),
};

export function createCreateAgentTools(): ToolSet {
    return {
        generate_image: tool({
            description: "Prepare an image generation: this only creates a generation card for the user to confirm and does not generate right away. Make the prompt clearly describe what to generate; you may set quality, ratio, scale and count as the card's defaults (for example 1:1 and 9 images for a 3x3 sticker sheet), and the user can still change the model and settings on the card. Call it as soon as you know what to generate; don't ask about adjustable details first.",
            inputSchema: zodSchema(z.object({ prompt: z.string().min(1), ...imageParams })),
            execute: async (input) => ({ ok: true, status: "awaiting_confirmation", kind: "image", ...input, message: "Image generation card created and waiting for the user to confirm; nothing has been generated yet." }),
        }),
        generate_video: tool({
            description: "Prepare a video generation: this only creates a generation card for the user to confirm and does not generate right away. Make the prompt clearly describe the shots, action and mood; you may set ratio, resolution, seconds and so on as the card's defaults, and the user can still change the model and settings on the card.",
            inputSchema: zodSchema(z.object({ prompt: z.string().min(1), ...videoParams })),
            execute: async (input) => ({ ok: true, status: "awaiting_confirmation", kind: "video", ...input, message: "Video generation card created and waiting for the user to confirm; nothing has been generated yet." }),
        }),
        generate_audio: tool({
            description: "Prepare an audio generation: this only creates a generation card for the user to confirm and does not generate right away. Make the prompt clearly describe the content, tone and purpose; you may set voice, format and speed as the card's defaults, and the user can still change the model and settings on the card.",
            inputSchema: zodSchema(z.object({ prompt: z.string().min(1), ...audioParams })),
            execute: async (input) => ({ ok: true, status: "awaiting_confirmation", kind: "audio", ...input, message: "Audio generation card created and waiting for the user to confirm; nothing has been generated yet." }),
        }),
        update_plan: tool({
            description: "Create or update the checklist for a task that takes several steps. On the first call list every step as pending; mark a step in_progress when you start it and completed when it's done. Always send the full step list and never drop unfinished steps. Keep it to 2–8 steps, and don't call this for simple one-step requests. Write the step titles in the user's language.",
            inputSchema: zodSchema(z.object({ steps: z.array(planStepSchema).min(1).max(12) })),
            execute: async ({ steps }) => ({ ok: true, steps, message: `Plan updated with ${steps.length} steps.` }),
        }),
        list_models: tool({
            description: toolDescriptions.canvas_list_models,
            inputSchema: zodSchema(siteSchemas.canvas_list_models),
            execute: async (input, { abortSignal }) => {
                try { return { ok: true, result: await runSiteTool("canvas_list_models", input as Record<string, unknown>, { signal: abortSignal }) }; }
                catch (error) {
                    if (abortSignal?.aborted) throw error;
                    console.error("[create-agent] list models", error);
                    return { ok: false, error: "The model list can't be read right now. Try again later." };
                }
            },
        }),
        search_prompts: tool({
            description: toolDescriptions.prompts_search,
            inputSchema: zodSchema(siteSchemas.prompts_search),
            execute: async (input, { abortSignal }) => {
                try { return { ok: true, result: await runSiteTool("prompts_search", input as Record<string, unknown>, { signal: abortSignal }) }; }
                catch (error) {
                    if (abortSignal?.aborted) throw error;
                    console.error("[create-agent] search prompts", error);
                    return { ok: false, error: "The prompt search didn't finish. Try again later." };
                }
            },
        }),
        add_asset: tool({
            description: toolDescriptions.assets_add,
            inputSchema: zodSchema(siteSchemas.assets_add),
            execute: async (input, { abortSignal }) => {
                try { return { ok: true, result: await runSiteTool("assets_add", input as Record<string, unknown>, { signal: abortSignal }) }; }
                catch (error) {
                    if (abortSignal?.aborted) throw error;
                    console.error("[create-agent] add asset", error);
                    return { ok: false, error: "Saving the asset didn't finish. Check the title and content, then try again." };
                }
            },
        }),
    };
}

export function createAgentSystemPrompt() {
    return "You are the creation assistant on the Create page. First decide whether the user wants an image, video or audio, then call the matching tool: generate_image, generate_video or generate_audio. These tools only create a generation card for the user to confirm and don't generate right away; you may pass settings as the card's defaults (image quality/ratio/scale/count, video ratio/resolution/seconds, audio voice/format/speed), and the user can still change them on the card. After calling, ask the user to confirm the model and settings on the card; never claim anything was generated or submitted. As soon as you can tell what to generate, call the tool to create the card instead of asking first: the card itself is the confirmation step, and once the user confirms and generation finishes you'll continue with the next steps automatically, so don't ask the user to send another message to keep you going. Style, quantity, aspect ratio, resolution, reference images and similar details can all be adjusted on the card, so don't ask about them; only ask one short question when it's unclear what to make at all. For tasks that take several steps, list them first with update_plan; then call update_plan again with the full step list each time you start or finish a step, so a new plan card appears at the current point, and don't rewrite earlier plans. Never mark unfinished steps as completed. While a generation card is waiting for confirmation, don't write more text or call other tools; end the reply, and you'll continue automatically after the user confirms or declines. Reference images on the page are attached to the generation card automatically, so the user doesn't need to upload them again. Use list_models for the model list, search_prompts to find ready-made prompts and add_asset to save assets. Generated content appears in the creation history automatically; never invent results or links that weren't returned. When a tool fails, suggest a next step without revealing keys or internal errors. " + `Reply concisely in the user's language; the app is set to ${currentLocale()}.`;
}
