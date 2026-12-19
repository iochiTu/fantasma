import { useLayoutEffect, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CanvasSession } from "@workbench/lib/canvas/canvas-session";
import type { CanvasViewController } from "@workbench/lib/canvas/canvas-view";
import { bindHostActions } from "@workbench/lib/canvas/host-actions";
import { FadeContent } from "@workbench/components/ui/react-bits";
import { CanvasTopBar } from "./canvas-top-bar";
import { CanvasZoomControls } from "./canvas-zoom-controls";

type ShortcutAction = "pan" | "zoom" | "zoomExact" | "snapOff" | "upload" | "marquee" | "addSelection" | "selectAll" | "delete" | "escape" | "copyPaste" | "group" | "ungroup" | "undo" | "redo";
type ShortcutEntry = {
    label: ShortcutAction;
    combos: readonly (readonly string[])[];
};

const shortcutGroups: readonly { title: "view" | "edit" | "history"; items: readonly ShortcutEntry[] }[] = [
    {
        title: "view",
        items: [
            { label: "pan", combos: [["Space", "drag"], ["Ctrl", "drag"]] },
            { label: "zoom", combos: [["wheel"]] },
            { label: "zoomExact", combos: [["zoomSlider"]] },
            { label: "snapOff", combos: [["Alt", "drag"]] },
            { label: "upload", combos: [["dropFile"]] },
        ],
    },
    {
        title: "edit",
        items: [
            { label: "marquee", combos: [["drag"]] },
            { label: "addSelection", combos: [["Shift", "click"], ["Cmd", "click"]] },
            { label: "selectAll", combos: [["Ctrl / Cmd", "A"]] },
            { label: "delete", combos: [["Delete"], ["Backspace"]] },
            { label: "escape", combos: [["Esc"]] },
        ],
    },
    {
        title: "history",
        items: [
            { label: "copyPaste", combos: [["Ctrl / Cmd", "C / V"]] },
            { label: "group", combos: [["Ctrl / Cmd", "G"]] },
            { label: "ungroup", combos: [["Ctrl / Cmd", "Shift", "G"]] },
            { label: "undo", combos: [["Ctrl / Cmd", "Z"]] },
            { label: "redo", combos: [["Ctrl / Cmd", "Shift", "Z"], ["Ctrl / Cmd", "Y"]] },
        ],
    },
];

const shortcutWords = ["drag", "wheel", "zoomSlider", "click", "dropFile"] as const;
const isShortcutWord = (key: string): key is (typeof shortcutWords)[number] => (shortcutWords as readonly string[]).includes(key);

export function CanvasChrome({ session, view }: { session: CanvasSession; view: CanvasViewController }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [open, setOpen] = useState(false);
    const opener = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => bindHostActions(session, { canvasOpenShortcuts: () => setOpen(true) }), [session]);

    return <>
        <CanvasTopBar canvasScope={view.scope} />
        <CanvasZoomControls session={session} view={view} shortcutsOpen={open} />
        <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45 duration-200 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0" />
                <Dialog.Content aria-describedby={undefined}
                    onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
                    }}
                    className="workbench-dialog fixed left-1/2 top-1/2 z-[1000] flex max-h-[calc(100dvh_-_32px)] w-[calc(100%_-_24px)] max-w-[780px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-(--workbench-elevated-panel) text-(--workbench-elevated-text) outline-none duration-200 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95">
                    <header className="flex shrink-0 items-center justify-between border-b border-border px-6 py-4">
                        <Dialog.Title className="text-base font-semibold">{t("canvasShortcuts.title")}</Dialog.Title>
                        <Dialog.Close aria-label={t("common:actions.close")} className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                            <X aria-hidden className="size-4" />
                        </Dialog.Close>
                    </header>
                    <div className="thin-scrollbar min-h-0 overflow-y-auto px-6 py-5">
                        <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
                            {shortcutGroups.map((group, groupIndex) => (
                                <FadeContent
                                    key={group.title}
                                    y={6}
                                    duration={0.2}
                                    delay={groupIndex * 0.04}
                                    className={groupIndex === 2 ? "md:col-span-2" : undefined}
                                >
                                    <h3 className="mb-2 px-2 text-xs font-medium text-muted-foreground">{t(`canvasShortcuts.groups.${group.title}`)}</h3>
                                    <div className={groupIndex === 2 ? "grid gap-x-8 md:grid-cols-2" : undefined}>
                                        {group.items.map((item) => (
                                            <div key={item.label} className="flex items-center justify-between gap-4 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-foreground/[0.04]">
                                                <span className="min-w-28 flex-1 text-sm text-foreground/85">{t(`canvasShortcuts.actions.${item.label}`)}</span>
                                                <span className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                                                    {item.combos.map((combo, comboIndex) => (
                                                        <span key={combo.join("+")} className="inline-flex items-center gap-1">
                                                            {comboIndex > 0 ? <span className="px-0.5 text-[11px] text-muted-foreground/60">/</span> : null}
                                                            {combo.map((key, keyIndex) => (
                                                                <span key={key} className="inline-flex items-center gap-1">
                                                                    {keyIndex > 0 ? <span className="text-[11px] text-muted-foreground/55">+</span> : null}
                                                                    <kbd className="inline-flex min-w-6 items-center justify-center rounded-[6px] border border-foreground/12 bg-foreground/[0.045] px-1.5 py-1 font-mono text-[11px] font-medium leading-none text-foreground/90">
                                                                        {isShortcutWord(key) ? t(`canvasShortcuts.keys.${key}`) : key}
                                                                    </kbd>
                                                                </span>
                                                            ))}
                                                        </span>
                                                    ))}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </FadeContent>
                            ))}
                        </div>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </>;
}
