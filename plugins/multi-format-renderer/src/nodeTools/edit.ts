import { createElement } from "react";
import { Eye, Pencil } from "lucide-react";
import type { NodeToolContribution } from "@infinite-canvas/plugin-sdk";
import { renderer } from "../nodes/document";
import { formats, formatOf } from "../nodes/format";
import { t } from "../i18n";

export const toggleEdit: NodeToolContribution = {
    resolve: (ctx) => {
        const { node } = ctx;
        if (node.type !== renderer.type) return null;
        const editing = Boolean(node.metadata?.editing);
        return {
            title: editing ? t("tool.previewTitle") : t("tool.editTitle", { format: formats[formatOf(node)] }),
            label: editing ? t("tool.preview") : t("tool.edit"), icon: editing ? createElement(Eye) : createElement(Pencil), active: editing,
            run: () => ctx.transact([{ type: "update_node", id: node.id, metadata: { editing: !editing } }]),
        };
    },
};
