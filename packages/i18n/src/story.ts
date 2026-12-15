import { resources as base } from "./base";
import enStory from "../locales/en/story.json";
import esStory from "../locales/es/story.json";
import jaStory from "../locales/ja/story.json";
import ptStory from "../locales/pt-BR/story.json";
import zhStory from "../locales/zh-CN/story.json";

export const resources = {
    en: { ...base["en"], story: enStory },
    es: { ...base["es"], story: esStory },
    ja: { ...base["ja"], story: jaStory },
    "pt-BR": { ...base["pt-BR"], story: ptStory },
    "zh-CN": { ...base["zh-CN"], story: zhStory },
};
