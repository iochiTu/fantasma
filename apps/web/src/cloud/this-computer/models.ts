import { THIS_COMPUTER_LIMITS, type LocalJobRequest, type LocalModel, type LocalStatus, type ModelCatalogEntry } from "@fantasmai/contracts";
import { imageRequest, videoRequest, type ImageOptions, type VideoOptions } from "../generation-options";

/** The channel and group of models that run on this computer (contracts this-computer.ts). */
export const THIS_COMPUTER_ID = "this-computer";
const PREFIX = `${THIS_COMPUTER_ID}::`;

/** As the workbench stores a chosen model: group and model. Shorts and Stories use the whole of it as the model's id. */
export const localModelValue = (id: string) => `${PREFIX}${id}`;
export const isLocalModel = (value: string | undefined): value is string => Boolean(value?.startsWith(PREFIX));

/** The ones that can make something right now: this computer is strong enough, and nothing is left to set up. */
export const readyModels = (status: LocalStatus | undefined): LocalModel[] => status?.models.filter(({ works, needs }) => works !== "no" && !needs) ?? [];

const wholeSeconds = ({ leastSec = 1, mostSec = 5 }: LocalModel) => {
    const first = Math.ceil(leastSec);
    return Array.from({ length: Math.max(1, Math.floor(mostSec) - first + 1) }, (_, index) => first + index);
};

/** A local model as if it stood in the catalog, at no credits, so that everything that asks for limits and prices works with it. */
export function localEntry(model: LocalModel): ModelCatalogEntry {
    const common = { id: localModelValue(model.id), displayName: model.name, provider: THIS_COMPUTER_ID, tier: "quality", aspectRatios: model.aspectRatios, enabled: true } as const;
    if (model.kind === "image") return {
        ...common, capabilities: model.references ? ["text_to_image", "image_edit_multi_ref"] : ["text_to_image"], maxReferenceImages: model.references, pricing: { unit: "image", credits: 0 },
    };
    const resolutions = model.resolutions ?? ["480p"];
    return {
        ...common, capabilities: ["text_to_video", ...(model.references > 0 ? ["image_to_video_first" as const] : []), ...(model.references > 1 ? ["image_to_video_first_last" as const] : [])],
        durationsSec: wholeSeconds(model), resolutions, maxReferenceImages: 0, pricing: { unit: "second", creditsByResolution: Object.fromEntries(resolutions.map((name) => [name, 0])) },
    };
}

/** One picture; several are asked for one after another. */
export function localImageJob(model: LocalModel, prompt: string, references: string[], options: ImageOptions): LocalJobRequest {
    return { model: model.id, prompt, aspectRatio: imageRequest(localEntry(model), prompt, [], options).aspectRatio, references };
}

export function localVideoJob(model: LocalModel, prompt: string, frames: string[], options: VideoOptions): LocalJobRequest {
    const { aspectRatio, durationSec, resolution, generateAudio } = videoRequest(localEntry(model), prompt, [], options);
    return { model: model.id, prompt, aspectRatio, references: frames, seconds: durationSec, resolution, sound: generateAudio };
}

/** Why the model can't work from these pictures, before any is sent. */
export function picturesProblem(model: LocalModel, count: number, mode?: VideoOptions["mode"]): "tooManyPictures" | "onlyFrames" | undefined {
    if (model.kind === "video" && count && mode === "reference") return "onlyFrames";
    return count > Math.min(model.references, THIS_COMPUTER_LIMITS.references) ? "tooManyPictures" : undefined;
}
