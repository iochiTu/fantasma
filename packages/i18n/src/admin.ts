import { resources as base } from "./base";
import enAdmin from "../locales/en/admin.json";
import esAdmin from "../locales/es/admin.json";
import ptAdmin from "../locales/pt-BR/admin.json";
import zhAdmin from "../locales/zh-CN/admin.json";

export const resources = {
    en: { ...base["en"], admin: enAdmin },
    es: { ...base["es"], admin: esAdmin },
    "pt-BR": { ...base["pt-BR"], admin: ptAdmin },
    "zh-CN": { ...base["zh-CN"], admin: zhAdmin },
};
