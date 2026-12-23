import type { FeedFilter } from "@fantasmai/contracts";
import { Sheet, SheetContent, SheetTitle } from "@workbench/components/ui/sheet";
import { applicationActionClassName } from "@workbench/components/layout/builtin-application-actions";
import { Newspaper, PanelRightOpen } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useMatch, useNavigate } from "react-router-dom";
import { FeedPanel } from "./shorts/components/feed-panel";
import { useFeed } from "./shorts/feed";
import { makeShortProject, saveShortProject } from "./shorts/store";

const NEWS_STORAGE_KEY = "fantasmai:news-sidebar";

function defaultExpanded(): boolean {
    if (typeof window === "undefined") return true;
    const saved = localStorage.getItem(NEWS_STORAGE_KEY);
    if (saved === "on") return true;
    if (saved === "off") return false;
    return typeof window.matchMedia === "function" && window.matchMedia("(min-width: 80rem)").matches;
}

let desktopExpanded = defaultExpanded();
let mobileDrawerOpen = false;
let unreadCount = 0;
let activePicker: ((topic: string) => void) | null = null;
const listeners = new Set<() => void>();

function emit() {
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function setDesktopExpanded(next: boolean) {
    desktopExpanded = next;
    try {
        localStorage.setItem(NEWS_STORAGE_KEY, next ? "on" : "off");
    } catch {
        // Ignore storage write errors in private windows.
    }
    emit();
}

function setDrawerOpen(next: boolean) {
    mobileDrawerOpen = next;
    emit();
}

function useDesktopNewsLayout() {
    const [wide, setWide] = useState(
        () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 64rem)").matches,
    );
    useEffect(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
        const query = window.matchMedia("(min-width: 64rem)");
        const update = () => setWide(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);
    return wide;
}

/** Allows the active Shorts studio route to intercept news topic clicks in place instead of creating a new draft. */
export function registerShortsTopicPicker(handler: ((topic: string) => void) | null) {
    activePicker = handler;
}

export function toggleNewsSidebar(useSheet: boolean) {
    if (useSheet) setDrawerOpen(!mobileDrawerOpen);
    else setDesktopExpanded(!desktopExpanded);
}

/** Top-bar News toggle button rendered on every route (desktop + mobile + canvas). */
export function NewsTopBarButton({ style }: { style?: CSSProperties }) {
    const { t } = useTranslation("workbench");
    const wide = useDesktopNewsLayout();
    const isCanvas = Boolean(useMatch("/canvas/:id"));
    const useSheet = !wide || isCanvas;
    const snap = useSyncExternalStore(subscribe, () => `${unreadCount}:${desktopExpanded}:${mobileDrawerOpen}`);
    const count = Number(snap.split(":")[0]) || 0;
    const open = useSheet ? mobileDrawerOpen : desktopExpanded;
    const label = open ? t("cloud.shorts.feed.hide") : t("cloud.shorts.feed.openSidebar");

    return (
        <button
            type="button"
            onClick={() => toggleNewsSidebar(useSheet)}
            style={style}
            aria-label={label}
            aria-expanded={open}
            title={label}
            className={`${applicationActionClassName} relative`}
        >
            <Newspaper className="size-4" aria-hidden />
            {count > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold leading-none text-white shadow-xs">
                    {count > 9 ? "9+" : count}
                </span>
            ) : null}
        </button>
    );
}

/**
 * Global right-side News & Trends sidebar mounted in UserLayout across every route in Cloud mode.
 * Clicking any trending card on Shorts edits the current project; on any other page it creates a new Short with that topic.
 */
export function GlobalNewsSidebar() {
    const { t, i18n } = useTranslation("workbench");
    const navigate = useNavigate();
    const wide = useDesktopNewsLayout();
    const isCanvas = Boolean(useMatch("/canvas/:id"));
    const [creating, setCreating] = useState(false);
    // Kept here so that collapsing the sidebar doesn't lose it.
    const [filter, setFilter] = useState<FeedFilter>();

    const state = useSyncExternalStore(subscribe, () => `${desktopExpanded}:${mobileDrawerOpen}`);
    const expanded = state.startsWith("true:");
    const drawerOpen = state.endsWith(":true");

    const showInline = wide && !isCanvas && expanded;
    const showRail = wide && !isCanvas && !expanded;
    const feed = useFeed(true, showInline || drawerOpen);
    const unseenSize = feed.unseen.size;

    useEffect(() => {
        if (unreadCount === unseenSize) return;
        unreadCount = unseenSize;
        emit();
    }, [unseenSize]);

    const handlePick = useCallback((topic: string) => {
        setDrawerOpen(false);
        if (activePicker) {
            activePicker(topic);
            return;
        }
        if (creating) return;
        setCreating(true);
        const draft = { ...makeShortProject(i18n.language), topic: topic.trim() };
        void saveShortProject(draft)
            .then((created) => navigate(`/shorts/${encodeURIComponent(created.id)}?autodraft=1`))
            .finally(() => setCreating(false));
    }, [creating, i18n.language, navigate]);

    return (
        <>
            {showInline ? (
                <aside
                    aria-label={t("cloud.shorts.feed.title")}
                    className="thin-scrollbar h-full w-80 shrink-0 overflow-y-auto border-l border-border bg-card/95 backdrop-blur-sm"
                >
                    <FeedPanel
                        feed={feed}
                        busy={creating}
                        filter={filter}
                        onFilter={setFilter}
                        onPick={handlePick}
                        onHide={() => setDesktopExpanded(false)}
                    />
                </aside>
            ) : null}

            {showRail ? (
                <aside
                    aria-label={t("cloud.shorts.feed.title")}
                    className="flex h-full w-10 shrink-0 flex-col items-center border-l border-border bg-card/85 py-3"
                >
                    <button
                        type="button"
                        onClick={() => setDesktopExpanded(true)}
                        aria-label={t("cloud.shorts.feed.openSidebar")}
                        title={t("cloud.shorts.feed.openSidebar")}
                        className="relative flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                        <PanelRightOpen className="size-4" aria-hidden />
                        {unseenSize > 0 ? (
                            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold leading-none text-white">
                                {unseenSize > 9 ? "9+" : unseenSize}
                            </span>
                        ) : null}
                    </button>
                    <button
                        type="button"
                        onClick={() => setDesktopExpanded(true)}
                        aria-label={t("cloud.shorts.feed.openSidebar")}
                        className="mt-3 flex flex-1 cursor-pointer items-start justify-center pt-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase transition-colors hover:text-foreground"
                        style={{ writingMode: "vertical-rl" }}
                    >
                        {t("cloud.shorts.feed.title")}
                    </button>
                </aside>
            ) : null}

            <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
                <SheetContent aria-describedby={undefined}>
                    <SheetTitle className="sr-only">{t("cloud.shorts.feed.title")}</SheetTitle>
                    {/* The panel scrolls, not the drawer, so its close button stays in place. */}
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        <FeedPanel
                            feed={feed}
                            busy={creating}
                            filter={filter}
                            onFilter={setFilter}
                            onPick={handlePick}
                        />
                    </div>
                </SheetContent>
            </Sheet>
        </>
    );
}
