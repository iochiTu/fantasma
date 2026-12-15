import { resources as base } from "./api";
import enMobile from "../locales/en/mobile.json";
import esMobile from "../locales/es/mobile.json";
import jaMobile from "../locales/ja/mobile.json";
import ptMobile from "../locales/pt-BR/mobile.json";
import zhMobile from "../locales/zh-CN/mobile.json";

export const resources = {
    en: { ...base["en"], mobile: enMobile },
    es: { ...base["es"], mobile: esMobile },
    ja: { ...base["ja"], mobile: jaMobile },
    "pt-BR": { ...base["pt-BR"], mobile: ptMobile },
    "zh-CN": { ...base["zh-CN"], mobile: zhMobile },
};
