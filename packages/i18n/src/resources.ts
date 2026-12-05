import enCommon from "../locales/en/common.json";
import enErrors from "../locales/en/errors.json";
import enMobile from "../locales/en/mobile.json";
import enStory from "../locales/en/story.json";
import enWorkbench from "../locales/en/workbench.json";
import esCommon from "../locales/es/common.json";
import esErrors from "../locales/es/errors.json";
import esMobile from "../locales/es/mobile.json";
import esStory from "../locales/es/story.json";
import esWorkbench from "../locales/es/workbench.json";
import ptCommon from "../locales/pt-BR/common.json";
import ptErrors from "../locales/pt-BR/errors.json";
import ptMobile from "../locales/pt-BR/mobile.json";
import ptStory from "../locales/pt-BR/story.json";
import ptWorkbench from "../locales/pt-BR/workbench.json";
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
    es: { common: esCommon, errors: esErrors, story: esStory, workbench: esWorkbench, mobile: esMobile },
    "pt-BR": { common: ptCommon, errors: ptErrors, story: ptStory, workbench: ptWorkbench, mobile: ptMobile },
    "zh-CN": { common: zhCommon, errors: zhErrors, story: zhStory, workbench: zhWorkbench, mobile: zhMobile },
};
