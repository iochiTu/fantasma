import { Hand, Info, MousePointerClick, RefreshCw, Trash2, Ungroup } from "lucide-react";
import type { NodeToolContribution } from "@infinite-canvas/plugin-sdk";
import { canvasApply, canvasDeleteNodes, canvasUngroupNodes, nodeRetry, nodeTools } from "@infinite-canvas/plugin-sdk/builtin";
import { CanvasNodeType } from "@infinite-canvas/shared/canvas/schema/canvas";
import { getNodeDefinition } from "@workbench/lib/canvas/node-registry";
import { hostActions, runNodeCommand } from "@workbench/lib/canvas/host-actions";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { t } from "@workbench/lib/i18n";

export function registerBuiltinNodeTools() {
    const tools: Array<[string, NodeToolContribution["resolve"]]> = [
        ["info", (ctx) => ({ title: t("workbench:nodeTools.infoTitle"), label: t("workbench:nodeTools.info"), icon: <Info className="size-4" />, run: () => hostActions.nodeOpenInfo({ nodeId: ctx.node.id }) })],
        ["ungroup", (ctx) => ctx.node.type === CanvasNodeType.Group && getNodeDefinition(ctx.node.type) ? { title: t("workbench:nodeTools.ungroupTitle"), label: t("workbench:nodeTools.ungroup"), icon: <Ungroup className="size-4" />, run: runNodeCommand(ctx, canvasUngroupNodes, { nodeIds: [ctx.node.id] }) } : null],
        ["delete", (ctx) => ({ title: t("workbench:nodeTools.removeTitle"), label: t("common:actions.delete"), icon: <Trash2 className="size-4" />, danger: true, run: runNodeCommand(ctx, canvasDeleteNodes, { nodeIds: [ctx.node.id] }) })],
        ["retry", (ctx) => ctx.node.metadata?.status === "error" && getNodeDefinition(ctx.node.type) ? { title: t("workbench:nodeTools.retryTitle"), label: t("common:actions.retry"), icon: <RefreshCw className="size-4" />, run: runNodeCommand(ctx, nodeRetry, { nodeId: ctx.node.id }) } : null],
        ["interaction-toggle", (ctx) => {
            const definition = getNodeDefinition(ctx.node.type);
            if (!definition?.interactionToggle || !ctx.node.metadata?.content || definition.forceInteractive?.(ctx.node)) return null;
            const interactive = Boolean(ctx.node.metadata.interactive);
            return {
                title: interactive ? t("workbench:nodeTools.interactiveTitle") : t("workbench:nodeTools.movableTitle"),
                label: interactive ? t("workbench:canvasToolbar.move") : t("workbench:nodeTools.interact"),
                icon: interactive ? <Hand className="size-4" /> : <MousePointerClick className="size-4" />,
                active: interactive,
                run: runNodeCommand(ctx, canvasApply, { ops: [{ type: "update_node", id: ctx.node.id, metadata: { interactive: !interactive } }] }),
            };
        }],
    ];
    const disposers = tools.map(([id, resolve]) => builtinPlugin.extensions.contribute(nodeTools, {
        id: `builtin:${id}`,
        value: { resolve: (ctx) => ctx.node.type === CanvasNodeType.Image || ctx.node.type === CanvasNodeType.Video || ctx.node.type === CanvasNodeType.Audio ? null : resolve(ctx) },
    }));
    return () => { for (const dispose of disposers) dispose(); };
}
