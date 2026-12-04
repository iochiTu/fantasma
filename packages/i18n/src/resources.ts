import enCommon from "../locales/en/common.json";
import enErrors from "../locales/en/errors.json";
import enMobile from "../locales/en/mobile.json";
import enStory from "../locales/en/story.json";
import enWorkbench from "../locales/en/workbench.json";
import zhCommon from "../locales/zh-CN/common.json";
import zhErrors from "../locales/zh-CN/errors.json";
import zhMobile from "../locales/zh-CN/mobile.json";
import zhStory from "../locales/zh-CN/story.json";
import zhWorkbench from "../locales/zh-CN/workbench.json";
import type { Locale } from "./config";

/**
 * Namespaces: common (shared words), errors (API error codes), story (story pipeline terms
 * shared by web and mobile), workbench (web only), mobile (mobile only).
 */
export const NAMESPACES = ["common", "errors", "story", "workbench", "mobile"] as const;
export type Namespace = (typeof NAMESPACES)[number];

const en = { common: enCommon, errors: enErrors, story: enStory, workbench: enWorkbench, mobile: enMobile };

/** English is the source of truth for keys and for the typed `t()` keys. */
export type SourceResources = typeof en;

export const resources: Record<Locale, Record<Namespace, Record<string, unknown>>> = {
    en,
    "zh-CN": { common: zhCommon, errors: zhErrors, story: zhStory, workbench: zhWorkbench, mobile: zhMobile },
};
