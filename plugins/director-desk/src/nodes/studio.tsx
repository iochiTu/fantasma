import { Box } from "lucide-react";
import type { CanvasNodeDefinition } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Studio } from "../components/studio";
import { t, useT } from "../i18n";

function Placeholder({ text, muted, onOpen }: { text: string; muted: string; onOpen(): void }) {
    const t = useT();
    return <div className="flex h-full w-full flex-col items-center justify-center gap-4" style={{ color: text }}>
        <Box size={36} aria-hidden style={{ color: muted }} />
        <p className="text-sm">{t("node.description")}</p>
        <Button type="button" variant="outline" onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onOpen(); }}>{t("node.open")}</Button>
    </div>;
}
export const studio: CanvasNodeDefinition = {
    type: "director-desk:studio", get title() { return t("studio.title"); }, get description() { return t("node.description"); }, icon: <Box />, defaultSize: { width: 350, height: 350 },
    appearance: { background: "fill", border: "normal", bottomGradient: false },
    panelPresentation: "fullscreen",
    Content: ({ ctx }) => <Placeholder text={ctx.theme.node.text} muted={ctx.theme.node.muted} onOpen={() => ctx.openPanel()} />,
    Panel: ({ ctx, onClose }) => <Studio ctx={ctx.plugin} node={ctx} onClose={onClose} />,
};
