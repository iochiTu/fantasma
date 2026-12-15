import { resources as admin } from "./admin";
import { resources as mobile } from "./mobile";
import { resources as web } from "./web";
import { createI18n as initialize, type CreateI18nOptions } from "./index";

export * from "./index";

// Only catalog checks need the complete set of translations.
export const resources = {
    "en": { ...web["en"], ...mobile["en"], ...admin["en"] },
    "es": { ...web["es"], ...mobile["es"], ...admin["es"] },
    "ja": { ...web["ja"], ...mobile["ja"], ...admin["ja"] },
    "pt-BR": { ...web["pt-BR"], ...mobile["pt-BR"], ...admin["pt-BR"] },
    "zh-CN": { ...web["zh-CN"], ...mobile["zh-CN"], ...admin["zh-CN"] },
};
export type SourceResources = typeof resources.en;
export type Namespace = keyof SourceResources;
export const NAMESPACES = Object.keys(resources.en) as Namespace[];

export function createI18n(options: Omit<CreateI18nOptions, "resources">) {
    return initialize({ ...options, resources });
}
