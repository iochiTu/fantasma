import { resources as base } from "./story";
import enWorkbench from "../locales/en/workbench.json";
import esWorkbench from "../locales/es/workbench.json";
import jaWorkbench from "../locales/ja/workbench.json";
import ptWorkbench from "../locales/pt-BR/workbench.json";
import zhWorkbench from "../locales/zh-CN/workbench.json";

export const resources = {
    en: { ...base["en"], workbench: enWorkbench },
    es: { ...base["es"], workbench: esWorkbench },
    ja: { ...base["ja"], workbench: jaWorkbench },
    "pt-BR": { ...base["pt-BR"], workbench: ptWorkbench },
    "zh-CN": { ...base["zh-CN"], workbench: zhWorkbench },
};
