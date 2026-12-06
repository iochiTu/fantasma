import { FileText } from "lucide-react";
import type { CanvasNodeDefinition } from "@infinite-canvas/plugin-sdk";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { t, useT } from "../i18n";

function NoteText({ content, color }: { content?: string; color: string }) {
    const t = useT();
    return <p style={{ color }}>{content || t("note.placeholder")}</p>;
}

// 自定义节点；颜色沿用当前画布主题，面板只编辑本节点。文字用 getter 和 useT() 读取，跟随宿主语言。
export const note: CanvasNodeDefinition = {
    type: "template:note",
    get title() { return t("note.title"); },
    icon: <FileText size={16} />,
    get description() { return t("note.description"); },
    defaultSize: { width: 240, height: 120 },
    defaultMetadata: { content: "" },
    Content: ({ ctx }) => <NoteText content={ctx.node.metadata?.content as string | undefined} color={ctx.theme.node.text} />,
    Panel: function NotePanel({ ctx, onClose }) {
        const t = useT();
        return <div data-canvas-no-zoom>
            <Textarea value={ctx.node.metadata?.content ?? ""} onChange={({ currentTarget }) => void ctx.updateMetadata({ content: currentTarget.value }).catch((error) => { if (!ctx.scope.signal.aborted) console.error("[template] save note", error); })} />
            <button type="button" onClick={onClose}>{t("note.done")}</button>
        </div>;
    },
    onDoubleClick: (ctx) => { ctx.openPanel(); return true; },
};
