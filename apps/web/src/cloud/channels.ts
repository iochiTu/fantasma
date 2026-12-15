import { modelListSchema, type ModelCatalogEntry } from "@fantasmai/contracts";
import type { ModelChannel } from "@infinite-canvas/shared/channels";
import type { ChannelAdapter } from "@workbench/services/channels/runtime";
import { t } from "@workbench/lib/i18n";
import { cloudConfig } from "./config";

/** The built-in channel and group for models that run on the Fantasmai API and use credits. */
export const CLOUD_CHANNEL_ID = "fantasmai";
export const CLOUD_GROUP_ID = "fantasmai";
/** Call scripts the cloud models select. They only mark the model as ready: the cloud adapter runs these calls. */
export const CLOUD_SCRIPT_IDS = { image: "builtin:fantasmai-image", video: "builtin:fantasmai-video", audio: "builtin:fantasmai-audio", text: "builtin:fantasmai-text" } as const;

const CATALOG_CACHE_KEY = "fantasmai:catalog";
let catalog: ModelCatalogEntry[] = [];

export function catalogEntry(id: string): ModelCatalogEntry | undefined {
    return catalog.find((entry) => entry.id === id && entry.enabled);
}

/** Every model in the catalog, including ones that can't run right now. */
export function catalogEntries(): readonly ModelCatalogEntry[] {
    return catalog;
}

/** Which workbench model list a catalog model belongs in. */
export function workbenchCapability(entry: ModelCatalogEntry): keyof typeof CLOUD_SCRIPT_IDS | undefined {
    if (entry.capabilities.includes("llm")) return "text";
    if (entry.capabilities.includes("text_to_speech")) return "audio";
    if (entry.capabilities.some((capability) => capability === "text_to_image" || capability === "image_edit_multi_ref")) return "image";
    if (entry.capabilities.some((capability) => capability.includes("video"))) return "video";
    return undefined;
}

/** The catalog from the API, or the last one seen when the API can't be reached. */
async function loadCatalog(): Promise<ModelCatalogEntry[]> {
    try {
        const response = await fetch(`${cloudConfig().apiUrl}/v1/models`, { signal: AbortSignal.timeout(8_000) });
        const { models } = modelListSchema.parse(await response.json());
        localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(models));
        return models;
    } catch (error) {
        console.warn("[cloud] model catalog unavailable", error);
        const cached = modelListSchema.shape.models.safeParse(JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY) ?? "[]"));
        return cached.success ? cached.data : [];
    }
}

function cloudChannel(): ModelChannel {
    return {
        id: CLOUD_CHANNEL_ID,
        name: "Fantasmai",
        baseUrl: cloudConfig().apiUrl,
        groups: [{
            id: CLOUD_GROUP_ID,
            name: t("workbench:cloud.models.group"),
            apiKey: "",
            hasApiKey: true,
            models: catalog.filter((entry) => entry.enabled).flatMap((entry) => {
                const capability = workbenchCapability(entry);
                return capability ? [{ name: entry.id, capability, scriptId: CLOUD_SCRIPT_IDS[capability] }] : [];
            }),
        }],
    };
}

/**
 * Only the Fantasmai channel. While signed in, every model runs on the API with credits, so the user's own
 * channels (and the API keys in them) aren't loaded or used; they stay in this browser's storage untouched.
 * The channel is never saved: it always reflects the API's current catalog.
 */
export async function cloudChannels(): Promise<ChannelAdapter> {
    catalog = await loadCatalog();
    return {
        async load() { return [cloudChannel()]; },
        async save() { return [cloudChannel()]; },
        async listModels() { return cloudChannel().groups[0].models.map((model) => model.name); },
    };
}
