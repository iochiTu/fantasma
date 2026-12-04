import { Brush, Camera, Upload, Copy, Download, FileText, FolderPlus, Grid2x2, Info, Lock, LockOpen, Maximize2, RefreshCw, Scissors, Trash2, ZoomIn } from "lucide-react";
import type { NodeToolContribution } from "@infinite-canvas/plugin-sdk";
import { canvasApply, nodePreviewImage, nodeRetry, nodeTools } from "@infinite-canvas/plugin-sdk/builtin";
import { CanvasNodeType } from "@infinite-canvas/shared/canvas/schema/canvas";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { hasNodeMedia } from "@workbench/lib/media-source";
import { readNodeResource } from "@workbench/lib/canvas/node-registry";
import { hostActions, runNodeCommand } from "@workbench/lib/canvas/host-actions";
import { t } from "@workbench/lib/i18n";

export function registerBuiltinImageTools() {
    const tools: Array<[string, NodeToolContribution["resolve"]]> = [
        ["info", (ctx) => ({ title: t("workbench:nodeTools.infoTitle"), label: t("workbench:nodeTools.info"), icon: <Info className="size-4" />, run: () => hostActions.nodeOpenInfo({ nodeId: ctx.node.id }) })],
        ["delete", (ctx) => ({ title: t("workbench:nodeTools.removeTitle"), label: t("common:actions.delete"), icon: <Trash2 className="size-4" />, danger: true, run: runNodeCommand(ctx, canvasApply, { ops: [{ type: "delete_node", ids: [ctx.node.id] }] }) })],
        ["retry", (ctx) => ctx.node.metadata?.status === "error" ? { title: t("workbench:nodeTools.retryTitle"), label: t("common:actions.retry"), icon: <RefreshCw className="size-4" />, run: runNodeCommand(ctx, nodeRetry, { nodeId: ctx.node.id }) } : null],
        ["save-asset", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.saveAssetTitle"), label: t("workbench:nodeTools.saveAsset"), icon: <FolderPlus className="size-4" />, run: () => hostActions.nodeSaveAsset({ nodeId: ctx.node.id }) } : null],
        ["download", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.downloadImage"), label: t("common:actions.download"), icon: <Download className="size-4" />, run: () => hostActions.nodeDownloadResource({ nodeId: ctx.node.id }) } : null],
        ["copy-prompt", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.copyPromptTitle"), label: t("workbench:nodeTools.copyPrompt"), icon: <Copy className="size-4" />, run: () => hostActions.nodeCopyPrompt({ nodeId: ctx.node.id }) } : null],
        ["reverse-prompt", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.reversePromptTitle"), label: t("workbench:nodeTools.reversePrompt"), icon: <FileText className="size-4" />, run: () => hostActions.nodeCreateImageReversePrompt({ nodeId: ctx.node.id }) } : null],
        ["replace", (ctx) => ({ title: t(`workbench:nodeTools.${hasNodeMedia(ctx.node) ? "replace" : "upload"}Image`), label: t(`workbench:nodeTools.${hasNodeMedia(ctx.node) ? "replace" : "upload"}Image`), icon: <Upload className="size-4" />, run: () => hostActions.canvasOpenMediaPicker({ nodeId: ctx.node.id }) })],
        ["resize", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? {
            title: ctx.node.metadata?.freeResize ? t("workbench:nodeTools.toLockedRatio") : t("workbench:nodeTools.toFreeRatio"),
            label: ctx.node.metadata?.freeResize ? t("workbench:nodeTools.freeRatio") : t("workbench:nodeTools.lockedRatio"),
            icon: ctx.node.metadata?.freeResize ? <LockOpen className="size-4" /> : <Lock className="size-4" />,
            active: Boolean(ctx.node.metadata?.freeResize), defaultVisible: false,
            run: () => hostActions.nodeSetImageFreeResize({ nodeId: ctx.node.id, freeResize: !ctx.node.metadata?.freeResize }),
        } : null],
        ["mask", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.maskTitle"), label: t("workbench:nodeTools.mask"), icon: <Brush className="size-4" />, run: () => hostActions.nodeOpenImageEditor({ nodeId: ctx.node.id, tool: "mask" }) } : null],
        ["crop", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.cropTitle"), label: t("workbench:nodeTools.crop"), icon: <Scissors className="size-4" />, run: () => hostActions.nodeOpenImageEditor({ nodeId: ctx.node.id, tool: "crop" }) } : null],
        ["split", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.splitTitle"), label: t("workbench:nodeTools.split"), icon: <Grid2x2 className="size-4" />, run: () => hostActions.nodeOpenImageEditor({ nodeId: ctx.node.id, tool: "split" }) } : null],
        ["upscale", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.upscaleTitle"), label: t("workbench:nodeTools.upscale"), icon: <ZoomIn className="size-4" />, run: () => hostActions.nodeOpenImageEditor({ nodeId: ctx.node.id, tool: "upscale" }) } : null],
        ["angle", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.angleTitle"), label: t("workbench:nodeTools.angle"), icon: <Camera className="size-4" />, defaultVisible: false, run: () => hostActions.nodeOpenImageEditor({ nodeId: ctx.node.id, tool: "angle" }) } : null],
        ["view", (ctx) => readNodeResource(ctx.node, "render", ctx.scope)?.kind === "image" ? { title: t("workbench:nodeTools.viewTitle"), label: t("workbench:nodeTools.view"), icon: <Maximize2 className="size-4" />, run: runNodeCommand(ctx, nodePreviewImage, { nodeId: ctx.node.id }) } : null],
    ];
    const disposers = tools.map(([id, resolve]) => builtinPlugin.extensions.contribute(nodeTools, {
        id: `builtin:image-${id}`,
        value: { resolve: (ctx) => ctx.node.type === CanvasNodeType.Image ? resolve(ctx) : null },
    }));
    return () => { for (const dispose of disposers) dispose(); };
}
