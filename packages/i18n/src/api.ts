import { resources as base } from "./story";
import enLegal from "../locales/en/legal.json";
import esLegal from "../locales/es/legal.json";
import jaLegal from "../locales/ja/legal.json";
import ptLegal from "../locales/pt-BR/legal.json";
import zhLegal from "../locales/zh-CN/legal.json";

export const resources = {
    en: { ...base["en"], legal: enLegal },
    es: { ...base["es"], legal: esLegal },
    ja: { ...base["ja"], legal: jaLegal },
    "pt-BR": { ...base["pt-BR"], legal: ptLegal },
    "zh-CN": { ...base["zh-CN"], legal: zhLegal },
};
