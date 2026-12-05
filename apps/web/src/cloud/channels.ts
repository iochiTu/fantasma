import { modelListSchema, type ModelCatalogEntry } from "@fantasmai/contracts";
import type { ModelChannel } from "@infinite-canvas/shared/channels";
import type { ChannelAdapter } from "@workbench/services/channels/runtime";
import { t } from "@workbench/lib/i18n";
import { cloudConfig } from "./config";

/** The built-in channel and group for models that run on the Fantasmai API and use credits. */
export const CLOUD_CHANNEL_ID = "fantasmai";
export const CLOUD_GROUP_ID = "fantasmai";
/** Call scripts the cloud models select. They only mark the model as ready: the cloud adapter runs these calls. */
export const CLOUD_SCRIPT_IDS = { image: "builtin:fantasmai-image", video: "builtin:fantasmai-video" } as const;

const CATALOG_CACHE_KEY = "fantasmai:catalog";
let catalog: ModelCatalogEntry[] = [];

export function catalogEntry(id: string): ModelCatalogEntry | undefined {
    return catalog.find((entry) => entry.id === id && entry.enabled);
}

/** Which workbench model list a catalog model belongs in. */
function workbenchCapability(entry: ModelCatalogEntry): "image" | "video" | undefined {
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
 * The user's own channels (kept in the browser, as upstream does) plus the Fantasmai channel first.
 * The Fantasmai channel is never saved: it always reflects the API's current catalog.
 */
export async function cloudChannels(browser: ChannelAdapter): Promise<ChannelAdapter> {
    catalog = await loadCatalog();
    const own = (channels: ModelChannel[]) => channels.filter((channel) => channel.id !== CLOUD_CHANNEL_ID);
    return {
        async load() {
            const saved = await browser.load();
            return [cloudChannel(), ...own(saved ?? [])];
        },
        async save(channels) {
            return [cloudChannel(), ...await browser.save(own(channels))];
        },
        async listModels(channel, group, format, signal) {
            if (channel.id !== CLOUD_CHANNEL_ID) return browser.listModels(channel, group, format, signal);
            return cloudChannel().groups[0].models.map((model) => model.name);
        },
    };
}
