import { useRef, useState } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import type { CanvasNodePanelProps } from "@infinite-canvas/plugin-sdk";
import { formatOf, formats, type Format } from "./format";
import { useT } from "../i18n";

// Model-facing instructions stay in English; visible text in the output follows the language of the user's request.
const sameLanguage = "Write any visible text in the same language as the user's request.";
const systems: Record<Format, string> = {
    html: `You are a front-end engineer. Following the user's request, output one complete, self-contained HTML document with its styles and scripts inline and no external resources. Output only the code: no explanations and no code fences. ${sameLanguage}`,
    markdown: `Following the user's request, output the Markdown body. Output only Markdown: no explanations, and don't wrap the whole text in a code fence. ${sameLanguage}`,
    svg: `Following the user's request, output one complete, self-contained SVG that starts with <svg and includes a viewBox. Output only the SVG code: no explanations and no code fences. ${sameLanguage}`,
};

// 去掉模型偶尔加上的整段代码围栏。
const stripFence = (text: string) => text.trim().replace(/^```[a-z]*\n([\s\S]*?)\n?```$/i, "$1").trim();

export function RendererPanel({ ctx }: CanvasNodePanelProps) {
    const t = useT();
    const format = formatOf(ctx.node);
    const content = (ctx.node.metadata?.content as string | undefined) ?? "";
    const [prompt, setPrompt] = useState("");
    const [running, setRunning] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);

    const run = async () => {
        if (!prompt.trim() || running) return;
        const upstream = ctx.getUpstream().map((node) => node.metadata?.content).filter((text): text is string => typeof text === "string" && Boolean(text)).join("\n\n");
        const parts = [prompt, content ? `Current ${formats[format]} content (edit this):\n${content}` : "", upstream ? `Reference material:\n${upstream}` : ""].filter(Boolean);
        const abort = new AbortController();
        controller.current = abort;
        setRunning(true);
        setError("");
        try {
            const { text } = await ctx.plugin.models.generateText({ prompt: parts.join("\n\n"), system: systems[format], signal: abort.signal });
            abort.signal.throwIfAborted();
            await ctx.updateMetadata({ content: stripFence(text), prompt, editing: false });
            setPrompt("");
        } catch (cause) {
            if (!abort.signal.aborted && !ctx.scope.signal.aborted) {
                console.error("[multi-format-renderer] generate", cause);
                setError(t("panel.failed"));
            }
        } finally {
            if (controller.current === abort) controller.current = null;
            setRunning(false);
        }
    };

    return (
        <div
            data-canvas-no-zoom
            className="rounded-2xl border p-3 shadow-2xl backdrop-blur"
            style={{ background: ctx.theme.toolbar.panel, borderColor: ctx.theme.toolbar.border, color: ctx.theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <Textarea
                rows={4}
                value={prompt}
                disabled={running}
                placeholder={content ? t("panel.editPlaceholder", { format: formats[format] }) : t("panel.createPlaceholder", { format: formats[format] })}
                aria-label={t("panel.prompt")}
                className="resize-none border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void run(); }
                }}
            />
            <div className="mt-2 flex items-center justify-between gap-2">
                <span role={error ? "alert" : "status"} className="min-w-0 truncate text-xs" style={{ color: ctx.theme.node.muted }}>{error || (running ? t("generating") : t("panel.hint", { format: formats[format] }))}</span>
                <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="shrink-0 rounded-full"
                    aria-label={running ? t("panel.stop") : t("panel.start")}
                    disabled={!running && !prompt.trim()}
                    onClick={() => running ? controller.current?.abort() : void run()}
                >
                    {running ? <Square className="size-4" /> : <ArrowUp className="size-4" />}
                </Button>
            </div>
        </div>
    );
}
