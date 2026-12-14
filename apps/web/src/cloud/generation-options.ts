import {
    DEFAULT_SPEECH_VOICE, SPEECH_MAX_CHARS, SPEECH_VOICES, estimateCredits, speechCredits,
    type AspectRatio, type ImageGenerationRequest, type ModelCatalogEntry, type SpeechGenerationRequest, type SpeechVoice, type VideoGenerationRequest,
} from "@fantasmai/contracts";

/**
 * Turns the workbench's generation options into API requests the model supports. The workbench offers
 * more choices than a given model has (any ratio, 1–15 images, any length), so each one maps to the
 * closest supported value instead of failing.
 */

/** The API's per-job image limit. More images run as more jobs (the workbench already sends one per slot). */
export const MAX_IMAGES_PER_JOB = 4;

const ratioOf = (value: string | null | undefined) => {
    const match = /^(\d+(?:\.\d+)?)\s*[:x]\s*(\d+(?:\.\d+)?)$/i.exec(value?.trim() ?? "");
    return match && Number(match[1]) > 0 && Number(match[2]) > 0 ? Number(match[1]) / Number(match[2]) : undefined;
};

function closest<T>(options: readonly T[], distance: (option: T) => number): T | undefined {
    return [...options].sort((a, b) => distance(a) - distance(b))[0];
}

/** The first choice that reads as a ratio ("16:9", "1024x1536"); square when there is none ("auto"). */
export function closestAspectRatio(choices: (string | null | undefined)[], supported: readonly AspectRatio[] = ["1:1"]): AspectRatio {
    const wanted = choices.map(ratioOf).find((value) => value !== undefined) ?? 1;
    return closest(supported, (ratio) => Math.abs(Math.log(ratioOf(ratio)!) - Math.log(wanted))) ?? "1:1";
}

/** Vertical lines: "720p" → 720, "2k" → 1440, "4K" → 2880. 0 when unreadable. */
export function resolutionLines(value: string): number {
    const match = /^(\d+(?:\.\d+)?)\s*([pk])$/i.exec(value.trim());
    if (!match) return 0;
    return match[2].toLowerCase() === "p" ? Number(match[1]) : Number(match[1]) * 720;
}

export type ImageOptions = { ratio?: string; size?: string; count: number };

export function imageRequest(entry: ModelCatalogEntry, prompt: string, referenceAssetIds: string[], options: ImageOptions): ImageGenerationRequest {
    return {
        kind: "image",
        modelId: entry.id,
        prompt,
        referenceAssetIds,
        aspectRatio: closestAspectRatio([options.ratio, options.size], entry.aspectRatios),
        count: Math.min(MAX_IMAGES_PER_JOB, Math.max(1, Math.floor(options.count) || 1)),
    };
}

export type VideoOptions = { seconds: string; size: string | null; resolution: string; ratio: string; generateAudio: boolean; mode: "frames" | "reference" };

/** Frames mode: the first image opens the clip and a second one ends it. Reference mode (or 3+ images): all are references. */
export function videoRequest(entry: ModelCatalogEntry, prompt: string, imageAssetIds: string[], options: VideoOptions): VideoGenerationRequest {
    const seconds = Number(options.seconds) || 6;
    const lines = resolutionLines(options.resolution);
    const frames = options.mode === "frames" && imageAssetIds.length <= 2;
    return {
        kind: "video",
        modelId: entry.id,
        prompt,
        aspectRatio: closestAspectRatio([options.ratio, options.size], entry.aspectRatios),
        durationSec: closest(entry.durationsSec ?? [seconds], (option) => Math.abs(option - seconds)) ?? seconds,
        resolution: closest(entry.resolutions ?? [options.resolution], (option) => Math.abs(resolutionLines(option) - lines)) ?? options.resolution,
        generateAudio: options.generateAudio,
        referenceAssetIds: frames ? [] : imageAssetIds,
        ...(frames && imageAssetIds[0] && { firstFrameAssetId: imageAssetIds[0] }),
        ...(frames && imageAssetIds[1] && { lastFrameAssetId: imageAssetIds[1] }),
    };
}

export type AudioOptions = { voice?: string };

export function normalizeCloudSpeechVoice(value: string | undefined): SpeechVoice {
    return (SPEECH_VOICES as readonly string[]).includes(value ?? "") ? (value as SpeechVoice) : DEFAULT_SPEECH_VOICE;
}

export function audioRequest(entry: ModelCatalogEntry, text: string, options: AudioOptions, language?: string): SpeechGenerationRequest {
    return {
        kind: "audio",
        modelId: entry.id,
        text: text.trim().slice(0, SPEECH_MAX_CHARS),
        voice: normalizeCloudSpeechVoice(options.voice),
        ...(language ? { language } : {}),
    };
}

export type CostOptions =
    | { kind: "image"; count: number }
    | { kind: "video"; seconds: string; resolution: string }
    | { kind: "audio"; text: string };

/**
 * Credits a generate button would hold, priced like the requests above: images as one job each (the
 * workbench sends one per slot), video as one clip at the nearest supported length and resolution.
 * Null when the model can't price it.
 */
export function generationCredits(entry: ModelCatalogEntry, options: CostOptions): number | null {
    if (options.kind === "image") {
        const each = estimateCredits(entry, imageRequest(entry, "", [], { count: 1 }));
        return each === null ? null : each * Math.max(1, Math.floor(options.count) || 1);
    }
    if (options.kind === "audio") {
        const text = options.text.trim();
        return text ? speechCredits(entry, text.slice(0, SPEECH_MAX_CHARS)) : null;
    }
    return estimateCredits(entry, videoRequest(entry, "", [], { seconds: options.seconds, size: null, resolution: options.resolution, ratio: "", generateAudio: false, mode: "frames" }));
}
