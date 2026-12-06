import { createElement } from "react";
import { RefreshCw } from "lucide-react";
import type { NodeToolContribution } from "@infinite-canvas/plugin-sdk";
import { t } from "../i18n";

export const reset: NodeToolContribution = {
    resolve: (ctx) => ctx.node.type === "panorama:viewer" && (ctx.node.metadata?.storageKey || ctx.node.metadata?.content) ? {
        title: t("reset.title"), label: t("reset.label"), icon: createElement(RefreshCw),
        run: () => ctx.transact([{ type: "update_node", id: ctx.node.id, metadata: { content: "", storageKey: undefined } }]),
    } : null,
};
