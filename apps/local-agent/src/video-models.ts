import type { AspectRatio } from "@fantasmai/contracts";

/**
 * AI video models that run on the user's own graphics card, in ComfyUI: what each needs, and how it is asked for a clip. The
 * graphs are ComfyUI's own templates (Comfy-Org/workflow_templates: video_wan2_2_5B_ti2v, video_minimax_h3_i2v) without the
 * switches. Pure: `comfy.ts` talks to ComfyUI.
 */
export const LOCAL_VIDEO_MODELS = ["wan-2.2", "minimax-h3"] as const;
export type LocalVideoModel = (typeof LOCAL_VIDEO_MODELS)[number];

/** A graphics card. Macs have one memory for everything (`shared`). */
export type Graphics = { name: string; memoryGb: number; maker: "nvidia" | "amd" | "apple" | "other"; shared?: true };

/** The folders ComfyUI keeps models in. */
type Folder = "diffusion_models" | "text_encoders" | "vae" | "loras";
export type ModelFile = {
    folder: Folder;
    /** Any of these does, the best first; the first is what the template downloads. */
    names: string[];
    url: string; gb: number;
    /** Quicker with it, but it works without. */
    optional?: true;
};
type FileKey = "video" | "image" | "text" | "picture" | "sound" | "turbo";

export type ClipRequest = {
    prompt: string; width: number; height: number; frames: number; seed: number;
    /** Names as ComfyUI has them in its input folder. */
    firstFrame?: string; lastFrame?: string;
};
export type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export type Files = Partial<Record<FileKey, string>>;
export type ModelFiles = Partial<Record<FileKey, ModelFile>>;
/** What setting up any model in ComfyUI needs to know. */
export type StudioModel = {
    name: string;
    /** What ComfyUI's list of templates calls it: opening it there offers the download. */
    template: string; leastComfyUI: string;
    files: ModelFiles;
};

const WAN = "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files";
const H3 = "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main";
/** Wan's own list of what a clip shouldn't have (blur, still pictures, wrong hands…), in the words it was trained with. */
const WAN_AVOID = "色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走";

/** Joins pictures (and sound) into an MP4 any browser plays. */
const saved = (images: [string, number], audio?: [string, number]): Graph => ({
    clip: { class_type: "CreateVideo", inputs: { images, fps: 24, ...(audio ? { audio } : {}) } },
    save: { class_type: "SaveVideo", inputs: { video: ["clip", 0], filename_prefix: "video/Fantasmai", format: "mp4", codec: "h264" } },
});
/** A picture in the clip's exact shape: the middle of it, never stretched. */
const picture = (id: string, image: string | undefined, { width, height }: ClipRequest): Graph => image ? {
    [`${id}File`]: { class_type: "LoadImage", inputs: { image } },
    [id]: { class_type: "ImageScale", inputs: { image: [`${id}File`, 0], upscale_method: "lanczos", width, height, crop: "center" } },
} : {};

export type VideoModel = StudioModel & {
    maker: string;
    /** For the user, in plain words. */
    about: string; licence: string;
    /** Where the licence isn't given: the user says they are elsewhere, and accept it, before the model is used. */
    notIn?: string; notInRegions?: string[]; licenceUrl?: string; credit?: string;
    sound: boolean; lastFrame: boolean;
    leastSec: number; mostSec: number;
    frames(seconds: number): number;
    sizes: Record<"draft" | "full", Record<AspectRatio, [number, number]>>;
    works(graphics: Graphics, memoryGb: number): "well" | "slow" | "no";
    needs: string;
    graph(request: ClipRequest, files: Files): Graph;
};

export const VIDEO_MODELS: Record<LocalVideoModel, VideoModel> = {
    "wan-2.2": {
        name: "Wan 2.2 (5B)", maker: "Alibaba", about: "Silent clips of up to 5 seconds in 720p.", licence: "Apache 2.0: free for any use, everywhere",
        sound: false, lastFrame: false, leastSec: 2, mostSec: 5, template: "Wan 2.2 5B Video Generation", leastComfyUI: "0.3.46",
        files: {
            video: { folder: "diffusion_models", names: ["wan2.2_ti2v_5B_fp16.safetensors"], url: `${WAN}/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors`, gb: 10 },
            text: { folder: "text_encoders", names: ["umt5_xxl_fp8_e4m3fn_scaled.safetensors", "umt5_xxl_int8_convrot.safetensors", "umt5_xxl_fp16.safetensors"], url: `${WAN}/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`, gb: 6.7 },
            picture: { folder: "vae", names: ["wan2.2_vae.safetensors"], url: `${WAN}/vae/wan2.2_vae.safetensors`, gb: 1.4 },
        },
        // Four frames at a time, after the first.
        frames: (seconds) => 4 * Math.round((seconds * 24) / 4) + 1,
        sizes: { full: { "16:9": [1280, 704], "9:16": [704, 1280], "1:1": [960, 960] }, draft: { "16:9": [832, 480], "9:16": [480, 832], "1:1": [640, 640] } },
        works: ({ maker, memoryGb }, ram) => maker === "apple" ? (ram >= 24 ? "slow" : "no") : memoryGb < 8 || ram < 16 ? "no" : maker === "nvidia" && memoryGb >= 12 ? "well" : "slow",
        needs: "a graphics card with 12 GB of memory (8 GB with patience) and 16 GB of RAM",
        graph: (request, files) => ({
            model: { class_type: "UNETLoader", inputs: { unet_name: files.video, weight_dtype: "default" } },
            shifted: { class_type: "ModelSamplingSD3", inputs: { model: ["model", 0], shift: 8 } },
            text: { class_type: "CLIPLoader", inputs: { clip_name: files.text, type: "wan", device: "default" } },
            vae: { class_type: "VAELoader", inputs: { vae_name: files.picture } },
            wanted: { class_type: "CLIPTextEncode", inputs: { clip: ["text", 0], text: request.prompt } },
            avoid: { class_type: "CLIPTextEncode", inputs: { clip: ["text", 0], text: WAN_AVOID } },
            ...picture("first", request.firstFrame, request),
            start: { class_type: "Wan22ImageToVideoLatent", inputs: { vae: ["vae", 0], width: request.width, height: request.height, length: request.frames, batch_size: 1, ...(request.firstFrame ? { start_image: ["first", 0] } : {}) } },
            made: { class_type: "KSampler", inputs: { model: ["shifted", 0], positive: ["wanted", 0], negative: ["avoid", 0], latent_image: ["start", 0], seed: request.seed, steps: 20, cfg: 5, sampler_name: "uni_pc", scheduler: "simple", denoise: 1 } },
            frames: { class_type: "VAEDecode", inputs: { samples: ["made", 0], vae: ["vae", 0] } },
            ...saved(["frames", 0]),
        }),
    },
    "minimax-h3": {
        name: "MiniMax H3", maker: "MiniMax", about: "The best quality: clips of 5 to 15 seconds in 768p, with voices and sound.",
        licence: "MiniMax H3 Community License: free for businesses with less than 20 million US dollars of revenue a year",
        notIn: "the United States, the European Union, the United Kingdom and South Korea", notInRegions: ["US", "EU", "GB", "KR"], licenceUrl: "https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE", credit: "Powered by MiniMax H3",
        sound: true, lastFrame: true, leastSec: 5, mostSec: 15, template: "MiniMax H3: Image to Video", leastComfyUI: "0.30.0",
        files: {
            video: {
                folder: "diffusion_models", url: `${H3}/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors`, gb: 21,
                names: ["pruned_int8_convrot", "pruned_w6a8", "pruned_fp8_scaled", "int8_convrot", "pruned_bf16", "bf16"].map((build) => `minimax_h3_fl2va_${build}.safetensors`),
            },
            text: { folder: "text_encoders", names: ["nvfp4_awq", "int8_convrot", "bf16"].map((build) => `qwen3vl_32b_minimax_h3_${build}.safetensors`), url: `${H3}/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors`, gb: 15.7 },
            picture: { folder: "vae", names: ["minimax_h3_video_vae_int8_convrot.safetensors", "minimax_h3_video_vae_fp16.safetensors"], url: `${H3}/vae/minimax_h3_video_vae_int8_convrot.safetensors`, gb: 2.8 },
            sound: { folder: "vae", names: ["minimax_h3_audio_vae_fp32.safetensors"], url: `${H3}/vae/minimax_h3_audio_vae_fp32.safetensors`, gb: 0.6 },
            turbo: { folder: "loras", names: ["minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"], url: `${H3}/loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors`, gb: 2, optional: true },
        },
        // It works in blocks of 17 frames and 5 more; the next one up, as its node does.
        frames: (seconds) => { const frames = Math.max(5, Math.round(seconds * 24)); return frames + ((((5 - frames) % 17) + 17) % 17); },
        sizes: { full: { "16:9": [1344, 768], "9:16": [768, 1344], "1:1": [992, 992] }, draft: { "16:9": [864, 480], "9:16": [480, 864], "1:1": [640, 640] } },
        works: ({ maker, memoryGb }, ram) => maker === "apple" || maker === "other" || memoryGb < 12 || ram < 32 ? "no" : maker === "nvidia" && memoryGb >= 24 && ram >= 48 ? "well" : memoryGb >= 24 || ram >= 48 ? "slow" : "no",
        needs: "an NVIDIA card with 24 GB of memory and 64 GB of RAM (12 or 16 GB with much patience)",
        graph: (request, files) => {
            const model: [string, number] = files.turbo ? ["turbo", 0] : ["model", 0];
            return {
                model: { class_type: "UNETLoader", inputs: { unet_name: files.video, weight_dtype: "default" } },
                ...(files.turbo ? { turbo: { class_type: "LoraLoaderModelOnly", inputs: { model: ["model", 0], lora_name: files.turbo, strength_model: 1 } } } : {}),
                text: { class_type: "CLIPLoader", inputs: { clip_name: files.text, type: "minimax", device: "default" } },
                vae: { class_type: "VAELoader", inputs: { vae_name: files.picture } },
                soundVae: { class_type: "VAELoader", inputs: { vae_name: files.sound } },
                ...picture("first", request.firstFrame, request), ...picture("last", request.lastFrame, request),
                start: { class_type: "MiniMaxH3ImageToVideo", inputs: { clip: ["text", 0], vae: ["vae", 0], prompt: request.prompt, width: request.width, height: request.height, length: request.frames, ...(request.firstFrame ? { first_frame: ["first", 0] } : {}), ...(request.lastFrame ? { last_frame: ["last", 0] } : {}) } },
                noise: { class_type: "RandomNoise", inputs: { noise_seed: request.seed } },
                guide: { class_type: "BasicGuider", inputs: { model, conditioning: ["start", 0] } },
                sampler: { class_type: "KSamplerSelect", inputs: { sampler_name: "res_multistep" } },
                steps: { class_type: "BasicScheduler", inputs: { model, scheduler: "simple", steps: files.turbo ? 8 : 20, denoise: 1 } },
                made: { class_type: "SamplerCustomAdvanced", inputs: { noise: ["noise", 0], guider: ["guide", 0], sampler: ["sampler", 0], sigmas: ["steps", 0], latent_image: ["start", 1] } },
                frames: { class_type: "VAEDecode", inputs: { samples: ["made", 0], vae: ["vae", 0] } },
                sound: { class_type: "VAEDecodeAudio", inputs: { samples: ["made", 0], vae: ["soundVae", 0] } },
                ...saved(["frames", 0], ["sound", 0]),
            };
        },
    },
};

export const filesGb = (files: ModelFiles) => Math.round(Object.values(files).reduce((sum, { gb }) => sum + gb, 0));
export const modelGb = (model: LocalVideoModel) => filesGb(VIDEO_MODELS[model].files);

/** Which of ComfyUI's files a model uses, as ComfyUI names them (`listed`: by folder), and what is still to be downloaded. */
export function modelFiles(wanted: ModelFiles, listed: Partial<Record<Folder, string[]>>): { files: Files; missing: ModelFile[] } {
    const files: Files = {}, missing: ModelFile[] = [];
    for (const [key, file] of Object.entries(wanted) as [FileKey, ModelFile][]) {
        // People sort their models into folders of their own.
        const found = file.names.flatMap((name) => (listed[file.folder] ?? []).filter((path) => path.split(/[\\/]/).pop() === name))[0];
        if (found) files[key] = found;
        else if (!file.optional) missing.push(file);
    }
    return { files, missing };
}

/** The nearest shape clips are made in. */
export const nearestShape = (width: number, height: number): AspectRatio => {
    const shape = Math.log(width / height);
    return ([["16:9", 16 / 9], ["9:16", 9 / 16], ["1:1", 1]] as const).reduce((best, next) => Math.abs(Math.log(next[1]) - shape) < Math.abs(Math.log(best[1]) - shape) ? next : best)[0];
};

/** Whether ComfyUI is new enough: "0.36.0" and such. One whose version can't be read is given a try. */
export function newEnough(version: string | undefined, least: string): boolean {
    const numbers = (text: string) => text.split(".").map((part) => Number.parseInt(part, 10));
    const have = numbers(version ?? ""), need = numbers(least);
    if (have.some(Number.isNaN)) return true;
    for (const [index, part] of need.entries()) if ((have[index] ?? 0) !== part) return (have[index] ?? 0) > part;
    return true;
}
