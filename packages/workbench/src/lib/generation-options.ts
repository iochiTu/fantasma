import { SUPPORTED_LOCALES } from "@fantasmai/i18n";
import { t } from "@workbench/lib/i18n";
import { audioFormatOptions, audioSpeedLabel, audioVoiceOptions } from "./audio-generation";
import { mediaRatioOptions, mediaScaleOptions, videoRatioOptions } from "./media-size";

/** 偏好设置中可增删的生成可选项，运行时面板只展示启用的项。 */
export type GenerationOptionCategory =
    | "quality"
    | "imageScale"
    | "imageRatio"
    | "imageCount"
    | "videoResolution"
    | "videoRatio"
    | "audioVoice"
    | "audioFormat"
    | "audioSpeed";

export type GenerationOption = { value: string; label: string; enabled: boolean };

export type GenerationOptions = Record<GenerationOptionCategory, GenerationOption[]>;

const qualityValues = ["auto", "low", "medium", "high", "xhigh", "max"] as const;
const imageCountValues = ["1", "2", "3", "4", "5", "6"];
const videoResolutionValues = ["480", "720", "1080"];
const audioSpeedValues = ["0.75", "1", "1.25", "1.5"];

/** 内置选项的默认标签。可按语言生成，用来认出旧配置里保存的默认标签并改用当前语言显示。 */
function builtinLabel(category: GenerationOptionCategory, value: string, lng?: string): string | undefined {
    const auto = () => t("workbench:labels.level.auto", { lng });
    if (category === "quality") return (qualityValues as readonly string[]).includes(value) ? t(`workbench:labels.level.${value as (typeof qualityValues)[number]}`, { lng }) : undefined;
    if (category === "imageScale") return value === "auto" ? auto() : value.toUpperCase();
    if (category === "imageRatio" || category === "videoRatio") return value === "auto" ? auto() : value;
    if (category === "imageCount") return t("workbench:composer.imageCount", { count: Number(value), lng });
    return undefined;
}

const builtinOption = (category: GenerationOptionCategory, value: string) => ({ value, get label() { return builtinLabel(category, value) ?? value; } });

export const generationOptionCatalog: Record<GenerationOptionCategory, { label: string; options: { value: string; label: string }[] }> = {
    quality: {
        get label() { return t("workbench:generationOptions.quality"); },
        options: qualityValues.map((value) => builtinOption("quality", value)),
    },
    imageScale: {
        get label() { return t("workbench:generationOptions.imageScale"); },
        options: mediaScaleOptions.map((value) => builtinOption("imageScale", value)),
    },
    imageRatio: {
        get label() { return t("workbench:generationOptions.imageRatio"); },
        options: mediaRatioOptions.map((item) => builtinOption("imageRatio", item.value)),
    },
    imageCount: {
        get label() { return t("workbench:generationOptions.imageCount"); },
        options: imageCountValues.map((value) => builtinOption("imageCount", value)),
    },
    videoResolution: {
        get label() { return t("workbench:generationOptions.videoResolution"); },
        options: videoResolutionValues.map((value) => ({ value, label: `${value}p` })),
    },
    videoRatio: {
        get label() { return t("workbench:generationOptions.videoRatio"); },
        options: videoRatioOptions.map((item) => builtinOption("videoRatio", item.value)),
    },
    audioVoice: {
        get label() { return t("workbench:generationOptions.audioVoice"); },
        options: audioVoiceOptions,
    },
    audioFormat: {
        get label() { return t("workbench:generationOptions.audioFormat"); },
        options: audioFormatOptions,
    },
    audioSpeed: {
        get label() { return t("workbench:generationOptions.audioSpeed"); },
        options: audioSpeedValues.map((value) => ({ value, label: audioSpeedLabel(value) })),
    },
};

export const defaultGenerationOptions: GenerationOptions = Object.fromEntries(
    Object.entries(generationOptionCatalog).map(([category, item]) => [category, item.options.map((option) => ({ ...option, enabled: true }))]),
) as GenerationOptions;

function optionEntry(value: unknown): GenerationOption | null {
    if (!value || typeof value !== "object") return null;
    const entry = value as Partial<GenerationOption>;
    if (typeof entry.value !== "string" || !entry.value.trim()) return null;
    return { value: entry.value.trim(), label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : entry.value.trim(), enabled: entry.enabled !== false };
}

export function normalizeGenerationOptions(value?: Partial<GenerationOptions> | null): GenerationOptions {
    return Object.fromEntries(
        Object.entries(generationOptionCatalog).map(([category, item]) => {
            const key = category as GenerationOptionCategory;
            const saved = Array.isArray(value?.[key]) ? value[key]!.map(optionEntry).filter((entry): entry is GenerationOption => Boolean(entry)) : [];
            const byValue = new Map(saved.map((entry) => [entry.value, entry]));
            const options: GenerationOption[] = item.options.map((option) => {
                const current = byValue.get(option.value);
                const label = current?.label;
                const builtIn = !label || label === option.value || SUPPORTED_LOCALES.some((lng) => label === builtinLabel(key, option.value, lng));
                return { value: option.value, label: builtIn ? option.label : label, enabled: current?.enabled !== false };
            });
            for (const entry of saved) if (!options.some((option) => option.value === entry.value)) options.push(entry);
            if (!options.some((option) => option.enabled)) options[0] = { ...options[0], enabled: true };
            return [category, options];
        }),
    ) as GenerationOptions;
}

/** 保证当前值即使被移除也仍能在面板里显示和识别。 */
export function visibleOptions<T extends { value: string; label: string }>(options: readonly T[], current: string) {
    const list = [...options];
    if (current && !list.some((option) => option.value === current)) list.unshift({ value: current, label: current } as unknown as T);
    return list;
}
