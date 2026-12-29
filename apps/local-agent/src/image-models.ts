import type { AspectRatio } from "@fantasmai/contracts";
import { filesGb, type Files, type Graph, type Graphics, type ModelFile, type StudioModel } from "./video-models";

/**
 * AI picture models that run on the user's own graphics card, in ComfyUI, beside the video models. The graph is ComfyUI's own
 * template (Comfy-Org/workflow_templates: image_flux2_klein_text_to_image and image_flux2_klein_image_edit_4b_distilled, the
 * quick model of each) without the switches. Pure: `comfy.ts` talks to ComfyUI.
 */
export const LOCAL_IMAGE_MODELS = ["flux-2-klein"] as const;
export type LocalImageModel = (typeof LOCAL_IMAGE_MODELS)[number];
export const MAX_LOCAL_REFERENCES = 4;

export type PictureRequest = { prompt: string; width: number; height: number; seed: number; /** Names as ComfyUI has them in its input folder. */ references: string[] };

export type ImageModel = StudioModel & {
    about: string; licence: string;
    files: { image: ModelFile; text: ModelFile; picture: ModelFile };
    sizes: Record<AspectRatio, [number, number]>;
    works(graphics: Graphics, memoryGb: number): "well" | "slow" | "no";
    needs: string;
    graph(request: PictureRequest, files: Files): Graph;
};

export const IMAGE_MODELS: Record<LocalImageModel, ImageModel> = {
    "flux-2-klein": {
        name: "FLUX.2 klein (4B)", about: "Pictures from words, or from up to 4 pictures of the same people, things and places.", licence: "Apache 2.0: free for any use, everywhere",
        // Its text encoder came with 0.9.2; the nodes are older.
        template: "FLUX.2 [Klein] 4B Distilled: Image Edit", leastComfyUI: "0.9.2",
        files: {
            image: { folder: "diffusion_models", names: ["flux-2-klein-4b-fp8.safetensors", "flux-2-klein-4b.safetensors"], url: "https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/main/flux-2-klein-4b-fp8.safetensors", gb: 4.1 },
            text: { folder: "text_encoders", names: ["qwen_3_4b.safetensors"], url: "https://huggingface.co/Comfy-Org/flux2-klein-4B/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors", gb: 8 },
            picture: { folder: "vae", names: ["flux2-vae.safetensors", "full_encoder_small_decoder.safetensors"], url: "https://huggingface.co/Comfy-Org/flux2-dev/resolve/main/split_files/vae/flux2-vae.safetensors", gb: 0.4 },
        },
        sizes: { "16:9": [1536, 864], "9:16": [864, 1536], "1:1": [1152, 1152] },
        works: ({ maker, memoryGb }, ram) => maker === "apple" ? (ram >= 16 ? "slow" : "no") : memoryGb < 6 || ram < 16 ? "no" : maker === "nvidia" && memoryGb >= 8 ? "well" : "slow",
        needs: "a graphics card with 8 GB of memory (6 GB with patience) and 16 GB of RAM",
        graph: ({ prompt, width, height, seed, references }, files) => {
            const last = references.length - 1, guided = (side: string, words: string): [string, number] => [last < 0 ? words : `${side}${last}`, 0];
            return {
                model: { class_type: "UNETLoader", inputs: { unet_name: files.image, weight_dtype: "default" } },
                text: { class_type: "CLIPLoader", inputs: { clip_name: files.text, type: "flux2", device: "default" } },
                vae: { class_type: "VAELoader", inputs: { vae_name: files.picture } },
                wanted: { class_type: "CLIPTextEncode", inputs: { clip: ["text", 0], text: prompt } },
                avoid: { class_type: "ConditioningZeroOut", inputs: { conditioning: ["wanted", 0] } },
                // Each picture goes to both sides, one after another.
                ...Object.assign({}, ...references.map((image, index): Graph => ({
                    [`file${index}`]: { class_type: "LoadImage", inputs: { image } },
                    [`scaled${index}`]: { class_type: "ImageScaleToTotalPixels", inputs: { image: [`file${index}`, 0], upscale_method: "nearest-exact", megapixels: 1, resolution_steps: 1 } },
                    [`seen${index}`]: { class_type: "VAEEncode", inputs: { pixels: [`scaled${index}`, 0], vae: ["vae", 0] } },
                    [`with${index}`]: { class_type: "ReferenceLatent", inputs: { conditioning: [index ? `with${index - 1}` : "wanted", 0], latent: [`seen${index}`, 0] } },
                    [`without${index}`]: { class_type: "ReferenceLatent", inputs: { conditioning: [index ? `without${index - 1}` : "avoid", 0], latent: [`seen${index}`, 0] } },
                }))) as Graph,
                start: { class_type: "EmptyFlux2LatentImage", inputs: { width, height, batch_size: 1 } },
                noise: { class_type: "RandomNoise", inputs: { noise_seed: seed } },
                guide: { class_type: "CFGGuider", inputs: { model: ["model", 0], positive: guided("with", "wanted"), negative: guided("without", "avoid"), cfg: 1 } },
                sampler: { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
                steps: { class_type: "Flux2Scheduler", inputs: { steps: 4, width, height } },
                made: { class_type: "SamplerCustomAdvanced", inputs: { noise: ["noise", 0], guider: ["guide", 0], sampler: ["sampler", 0], sigmas: ["steps", 0], latent_image: ["start", 0] } },
                image: { class_type: "VAEDecode", inputs: { samples: ["made", 0], vae: ["vae", 0] } },
                save: { class_type: "SaveImage", inputs: { images: ["image", 0], filename_prefix: "Fantasmai" } },
            };
        },
    },
};

export const imageModelGb = (model: LocalImageModel) => filesGb(IMAGE_MODELS[model].files);
