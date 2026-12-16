import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LayoutGrid, Menu, MessageSquare, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { PluginLayoutProps } from "@infinite-canvas/plugin-sdk";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { RECENT_LIMIT } from "@workbench/constant/navigation-tools";
import { UserStatusActions } from "./user-status-actions";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { useCreateSessionStore } from "@workbench/stores/use-create-session-store";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@workbench/components/ui/sheet";

export function MobileNavDrawer({ items }: { items: PluginLayoutProps["items"] }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [open, setOpen] = useState(false);
    const projects = useCanvasStore((state) => open ? state.projects : null);
    const sessions = useCreateSessionStore((state) => open ? state.sessions : null);
    const content = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const store = useCreateSessionStore.getState();
        if (!store.hydrated) void store.load();
        const desktop = window.matchMedia("(min-width: 48rem)");
        const closeOnDesktop = () => { if (desktop.matches) setOpen(false); };
        closeOnDesktop();
        desktop.addEventListener("change", closeOnDesktop);
        return () => desktop.removeEventListener("change", closeOnDesktop);
    }, [open]);
    return <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
            <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center text-muted-foreground md:hidden" aria-label={t("nav.openMenu")}>
                <Menu className="size-5" />
            </button>
        </SheetTrigger>
        <SheetContent side="left" ref={content} tabIndex={-1} aria-describedby={undefined} showCloseButton={false}
            onOpenAutoFocus={(event) => { event.preventDefault(); content.current?.focus({ preventScroll: true }); }}
            className="max-w-full gap-0 bg-(--workbench-elevated-panel) text-(--workbench-elevated-text) outline-none data-[side=left]:w-[280px] data-[side=left]:border-0"
            overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none">
            <SheetHeader className="h-[57px] shrink-0 flex-row items-center gap-2 border-b px-6 py-4">
                <SheetClose className="grid size-11 place-items-center rounded text-current/50 hover:bg-muted hover:text-current" aria-label={t("common:actions.close")}>
                    <X className="size-4" />
                </SheetClose>
                <SheetTitle className="text-base font-semibold text-inherit">{t("nav.menuTitle")}</SheetTitle>
            </SheetHeader>
            <nav aria-label={t("nav.main")} className="min-h-0 flex-1 space-y-1 overflow-y-auto p-6">
                {items.map((item) => <SheetClose key={item.id} asChild>
                    <Link to={item.to} aria-current={item.active ? "page" : undefined}
                        className={cn("flex items-center gap-3 rounded-lg px-3 py-3 text-base text-inherit transition hover:bg-muted [&_svg]:size-5", item.active && "bg-accent font-medium text-primary")}>
                        {item.label}
                    </Link>
                </SheetClose>)}
                {sessions?.length ? <>
                    <h3 className="px-3 pt-5 pb-1 text-xs font-medium text-muted-foreground">{t("sidebar.sessions")}</h3>
                    {sessions.slice(0, RECENT_LIMIT).map((session) => <SheetClose key={session.id} asChild>
                        <Link className="flex min-h-11 items-center gap-3 rounded-lg px-3 hover:bg-muted" to={`/create?session=${encodeURIComponent(session.id)}`}>
                            <MessageSquare aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                            <span className="truncate">{session.title || t("sidebar.untitledSession")}</span>
                        </Link>
                    </SheetClose>)}
                </> : null}
                {projects?.length ? <>
                    <h3 className="px-3 pt-5 pb-1 text-xs font-medium text-muted-foreground">{t("sidebar.canvases")}</h3>
                    {projects.slice(0, RECENT_LIMIT).map((project) => <SheetClose key={project.id} asChild>
                        <Link className="flex min-h-11 items-center gap-3 rounded-lg px-3 hover:bg-muted" to={`/canvas/${encodeURIComponent(project.id)}`}>
                            <LayoutGrid aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                            <span className="truncate">{project.title || t("sidebar.untitledCanvas")}</span>
                        </Link>
                    </SheetClose>)}
                </> : null}
            </nav>
            <div className="flex justify-center border-t border-border px-4 py-3">
                <UserStatusActions mobileDrawer />
            </div>
        </SheetContent>
    </Sheet>;
}
