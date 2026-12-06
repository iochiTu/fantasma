import { ChartColumn } from "lucide-react";
import type { PluginPage } from "@infinite-canvas/plugin-sdk";
import { Overview } from "../components/overview";
import { t } from "../i18n";

export const statisticsPage: PluginPage = { id: "api-stats:statistics", get title() { return t("title"); }, icon: <ChartColumn className="size-4" />, navigation: true, Content: ({ ctx }) => <Overview ctx={ctx} /> };
