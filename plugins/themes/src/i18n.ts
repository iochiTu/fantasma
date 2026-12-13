import { createTranslator } from "@infinite-canvas/plugin-sdk/i18n";
import en from "./locales/en.json";
import es from "./locales/es.json";
import ja from "./locales/ja.json";
import ptBR from "./locales/pt-BR.json";
import zhCN from "./locales/zh-CN.json";

// The plugin's text in every language the host app speaks; English is the source.
export const { t, useT } = createTranslator({ en, es, ja, "pt-BR": ptBR, "zh-CN": zhCN });
