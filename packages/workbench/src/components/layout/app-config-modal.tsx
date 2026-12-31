import { Bot, CircleAlert, Download, HardDrive, MessageSquareText, Network, Palette, Pencil, Puzzle, Server, Settings2, SlidersHorizontal, Upload, X } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { Dialog, Tabs } from "radix-ui";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FadeContent, MOTION_TAB_SPRING } from "@workbench/components/ui/react-bits";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { ParseKeys } from "i18next";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { PluginScope } from "@infinite-canvas/plugin-sdk/scope";
import { layouts, themes } from "@infinite-canvas/plugin-sdk/builtin";
import { applicationBinding, pluginRegistry } from "@workbench/lib/plugins/registry";
import { usePluginStore } from "@workbench/stores/use-plugin-store";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { network } from "@workbench/services/network/runtime";
import { useHostFeatures, type HostSettingsTab } from "@workbench/services/host-features";
import { exportAppConfig, importAppConfig } from "@workbench/services/config-file";
import { workspaceConfigWrites } from "@workbench/stores/use-workspace-config-store";
import { getModelConfigIssue, modelOptionLabel, useConfigStore, channelWrites } from "@workbench/stores/use-config-store";
import { listCallScripts, useCallScriptStore } from "@workbench/stores/use-call-script-store";
import { ConfigAppearance } from "./config-appearance";
import { ConfigChannels } from "./config-channels";
import { ConfigExternalAgent } from "./config-external-agent";
import { ConfigLocalProxy } from "./config-local-proxy";
import { ConfigLocalStorage } from "./config-local-storage";
import { ConfigObjectStorage } from "./config-object-storage";
import { ConfigPlugins } from "./config-plugins";
import { ConfigPreferences } from "./config-preferences";
import { ConfigPromptSources } from "./config-prompt-sources";
import styles from "./app-config-modal.module.css";

type SettingsTab = { id: string; title: ParseKeys<"workbench">; icon: ReactNode; page?: boolean; hidden?: boolean; Content: (props: { signal: AbortSignal }) => ReactNode };
const allTabs = ([
    { id: "builtin:channels", title: "settings.tabs.channels", icon: <SlidersHorizontal className="size-[18px]" />, page: true, Content: ConfigChannels },
    { id: "builtin:external-agent", title: "settings.tabs.externalAgent", icon: <Bot className="size-[18px]" />, Content: ConfigExternalAgent },
    { id: "builtin:plugins", title: "settings.tabs.plugins", icon: <Puzzle className="size-[18px]" />, page: true, Content: ConfigPlugins },
    { id: "builtin:appearance", title: "settings.tabs.appearance", icon: <Palette className="size-[18px]" />, Content: ConfigAppearance },
    { id: "builtin:local-proxy", title: "settings.tabs.localProxy", icon: <Network className="size-[18px]" />, hidden: network.kind !== "browser", Content: ConfigLocalProxy },
    { id: "builtin:object-storage", title: "settings.tabs.objectStorage", icon: <Server className="size-[18px]" />, Content: ConfigObjectStorage },
    { id: "builtin:preferences", title: "settings.tabs.preferences", icon: <Settings2 className="size-[18px]" />, Content: ConfigPreferences },
    { id: "builtin:prompt-sources", title: "settings.tabs.promptSources", icon: <MessageSquareText className="size-[18px]" />, Content: ConfigPromptSources },
    { id: "builtin:local-storage", title: "settings.tabs.localStorage", icon: <HardDrive className="size-[18px]" />, Content: ConfigLocalStorage },
] satisfies SettingsTab[]).filter((tab) => !tab.hidden);

function AppConfigPanel() {
    const { t } = useTranslation(["workbench", "common"]);
    const configInputRef = useRef<HTMLInputElement>(null);
    const [view, setView] = useState<{ tabId: string; scope: PluginScope } | null>(null);
    const [hoveredTabId, setHoveredTabId] = useState<string | null>(null);
    const open = useConfigStore((state) => state.isConfigOpen);
    const selection = useConfigStore((state) => state.configSelection);
    const config = useConfigStore((state) => state.config);
    const configModel = useConfigStore((state) => state.configModel);
    const features = useHostFeatures();
    usePluginStore((state) => state.revision);
    const appearanceEmpty = !pluginRegistry.query(themes, applicationBinding).length && !pluginRegistry.query(layouts, applicationBinding).length;
    const ownTabs = allTabs.filter((tab) => (tab.id !== "builtin:appearance" || !appearanceEmpty) && !features.hiddenSettingsTabs?.includes(tab.id));
    const appTabs: (SettingsTab | HostSettingsTab & { page?: undefined })[] = [...ownTabs.slice(0, 1), ...features.settingsTabs ?? [], ...ownTabs.slice(1)];
    if (features.preferenceControls) appTabs.sort((a, b) => Number(b.id === "builtin:preferences") - Number(a.id === "builtin:preferences"));
    const tabTitle = (tab: (typeof appTabs)[number]) => typeof tab.title === "function" ? tab.title() : features.settingsTabTitleOverrides?.[tab.id]?.() ?? t(tab.title);
    const current = appTabs.find((tab) => tab.id === selection.tab) ?? appTabs[0];
    const activeId = current.id;
    useLayoutEffect(() => {
        if (!open) return;
        if (useConfigStore.getState().configSelection.tab !== activeId) useConfigStore.setState({ configSelection: { tab: activeId } });
        const scope = new PluginScope();
        setView({ tabId: activeId, scope });
        return () => {
            scope.cancel();
            void scope.close().catch((error) => console.error("[settings] view cleanup failed", error));
        };
    }, [open, activeId]);
    const scripts = useCallScriptStore((state) => state.scripts);
    const removedBuiltinIds = useCallScriptStore((state) => state.removedBuiltinIds);
    const pluginScripts = useCallScriptStore((state) => state.pluginScripts);
    const configIssue = configModel !== null ? getModelConfigIssue(config, configModel, listCallScripts(scripts, removedBuiltinIds, pluginScripts)) : null;

    const loadConfigFile = async (file: File) => {
        if (!view || view.scope.signal.aborted) return;
        try {
            await importAppConfig(file);
            if (view.scope.signal.aborted) return;
            useConfigStore.setState({ configSelection: { tab: "builtin:channels" } });
            toast.success(t("settings.imported"), workbenchMessageOptions.success);
        } catch {
            if (!view.scope.signal.aborted) toast.error(t("settings.importFailed"), workbenchMessageOptions.error);
        }
    };

    const configNotice = configIssue ? (
        <div role="alert" className={`${styles.settingsWarning} mb-5 flex gap-3 rounded-xl border px-4 py-3`}>
            <CircleAlert className="mt-0.5 size-5 shrink-0 text-(--channel-warning)" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="text-base font-semibold">{t("settings.cannotGenerate")}</span>
                        {configModel ? <span className="min-w-0 text-xs text-(--channel-secondary) [overflow-wrap:anywhere]">{t("settings.currentModel", { model: modelOptionLabel(config, configModel) })}</span> : null}
                    </div>
                    <p className="m-0 mt-1 text-sm leading-6 [overflow-wrap:anywhere]">{configIssue.message}</p>
                </div>
                {configIssue.channelId ? <Button type="button" variant="ghost" size="xs" className="shrink-0 self-start sm:self-center" onClick={() => useConfigStore.setState({ configSelection: { tab: "builtin:channels", channelId: configIssue.channelId!, groupId: configIssue.groupId } })}><Pencil aria-hidden className="size-3.5" />{t("settings.editGroup")}</Button> : null}
            </div>
        </div>
    ) : null;

    const ready = view?.tabId === activeId && !view.scope.signal.aborted ? view : undefined;
    const content = ready ? <current.Content signal={ready.scope.signal} /> : null;

    const selectTab = (tab: string) => useConfigStore.setState({ configSelection: { tab } });
    return <Tabs.Root orientation="vertical" className="flex h-[min(740px,calc(100dvh_-_84px))] min-h-0 flex-col sm:h-[min(740px,calc(100dvh_-_128px))] sm:flex-row" value={activeId} onValueChange={selectTab}>
        <div className="flex min-h-0 shrink-0 items-center gap-2 border-b border-(--channel-line) px-4 py-2 sm:w-48 sm:flex-col sm:items-stretch sm:gap-0 sm:border-r sm:border-b-0 sm:px-3 sm:py-5 lg:w-52">
            <div className="min-w-0 flex-1 sm:hidden">
                <Select value={activeId} onValueChange={selectTab}>
                    <SelectTrigger className="min-h-11 w-full text-base" aria-label={t("settings.tabList")}><SelectValue /></SelectTrigger>
                    <SelectContent>{appTabs.map((tab) => <SelectItem key={tab.id} value={tab.id} className="min-h-11">
                        <span className="flex min-w-0 items-center gap-2 [&_svg]:shrink-0">{tab.icon}<span className="truncate">{tabTitle(tab)}</span></span>
                    </SelectItem>)}</SelectContent>
                </Select>
            </div>
            <LayoutGroup id="settings-tabs">
                <Tabs.List aria-label={t("settings.tabList")} className="hidden min-h-0 flex-1 flex-col gap-1 overflow-y-auto sm:flex" onMouseLeave={() => setHoveredTabId(null)}>
                    {appTabs.map((tab) => {
                        const active = activeId === tab.id;
                        return <Tabs.Trigger key={tab.id} value={tab.id} title={tabTitle(tab)} className={styles.settingsTab} onMouseEnter={() => setHoveredTabId(tab.id)}>
                            <AnimatePresence>
                                {hoveredTabId === tab.id && !active ? (
                                    <motion.span layoutId="settings-tab-hover" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ layout: MOTION_TAB_SPRING, opacity: { duration: 0.14 } }} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg bg-foreground/[0.04]" />
                                ) : null}
                            </AnimatePresence>
                            {active ? <motion.span layoutId="settings-tab-active" transition={MOTION_TAB_SPRING} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg bg-(--settings-hover)" /> : null}
                            <span className="relative z-10 flex items-center gap-3 [&_svg]:shrink-0">{tab.icon}<span>{tabTitle(tab)}</span></span>
                        </Tabs.Trigger>;
                    })}
                </Tabs.List>
            </LayoutGroup>
            {features.hideConfigImportExport ? null : <div className="shrink-0 border-(--channel-line) sm:mt-4 sm:border-t sm:pt-3">
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:gap-1">
                    <Button type="button" variant="ghost" className="h-9 min-w-0 px-1 sm:flex-auto sm:px-2" title={t("settings.importConfig")} aria-label={t("settings.importConfig")} onClick={() => configInputRef.current?.click()}><Upload aria-hidden className="size-4" /><span className="hidden sm:inline">{t("common:actions.import")}</span></Button>
                    <Button type="button" variant="ghost" className="h-9 min-w-0 px-1 sm:flex-auto sm:px-2" title={t("settings.exportConfig")} aria-label={t("settings.exportConfig")} onClick={() => {
                        void exportAppConfig().catch(() => { if (view && !view.scope.signal.aborted) toast.error(t("settings.exportFailed"), workbenchMessageOptions.error); });
                    }}><Download aria-hidden className="size-4" /><span className="hidden sm:inline">{t("common:actions.export")}</span></Button>
                </div>
                <p className="m-0 hidden pt-2 text-center text-xs leading-5 text-balance text-(--channel-tertiary) sm:block">{t("settings.containsKeys")}</p>
            </div>}
        </div>
        <Tabs.Content key={activeId} value={activeId} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {current.page ? <FadeContent y={6} duration={0.2} className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {configNotice ? <div className="shrink-0 px-4 pt-4">{configNotice}</div> : null}
                {content}
            </FadeContent> : <FadeContent y={6} duration={0.2} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 lg:px-8">
                <h2 className="sr-only sm:not-sr-only sm:mb-6 sm:text-lg sm:font-semibold">{tabTitle(current)}</h2>
                {configNotice}
                {content}
            </FadeContent>}
        </Tabs.Content>
        <input ref={configInputRef} type="file" accept="application/json,.json" className="hidden" onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void loadConfigFile(file);
        }} />
    </Tabs.Root>;
}

export function AppConfigModal({ noticeOpen }: { noticeOpen: boolean }) {
    const { t } = useTranslation(["workbench", "common"]);
    const isConfigOpen = useConfigStore((state) => state.isConfigOpen);
    const returnFocus = useRef<HTMLElement | null>(null);
    const dialog = useRef<HTMLDivElement>(null);
    return <Dialog.Root open={isConfigOpen} onOpenChange={(next) => {
        if (next || noticeOpen) return;
        const { config, configModel, configSelection, shouldPromptContinue, clearPromptContinue, setConfigDialogOpen } = useConfigStore.getState();
        setConfigDialogOpen(false);
        void Promise.all([channelWrites.flush(), workspaceConfigWrites.flush()]).then(() => {
            const current = useConfigStore.getState();
            if (!current.isConfigOpen && current.configSelection === configSelection && shouldPromptContinue && configModel !== null && !getModelConfigIssue(config, configModel)) toast.success(t("settings.savedContinue"), workbenchMessageOptions.success);
        }).catch(() => undefined);
        clearPromptContinue();
    }}>
        <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto bg-black/45 px-2 duration-200 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0">
                <Dialog.Content ref={dialog} aria-describedby={undefined} className={`${styles.settings} ${styles.channels} workbench-dialog relative w-full max-w-[1320px] rounded-2xl bg-(--workbench-elevated-panel) text-(--workbench-elevated-text) outline-none duration-200 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95`}
                    onOpenAutoFocus={() => { if (document.activeElement instanceof HTMLElement && !dialog.current?.contains(document.activeElement)) returnFocus.current = document.activeElement; }}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        if (useConfigStore.getState().isConfigOpen) return;
                        const target = returnFocus.current;
                        returnFocus.current = null;
                        if (target?.isConnected && (document.activeElement === document.body || event.currentTarget instanceof HTMLElement && event.currentTarget.contains(document.activeElement))) target.focus({ preventScroll: true });
                    }}
                    onEscapeKeyDown={(event) => {
                        const target = event.target instanceof Element ? event.target : null;
                        const owner = target?.closest('[role="dialog"]');
                        if (noticeOpen || (owner && owner !== dialog.current) || target?.closest('[role="combobox"][aria-expanded="true"]')) event.preventDefault();
                        else event.stopPropagation();
                    }}
                    onPointerDownOutside={(event) => { if (noticeOpen) event.preventDefault(); }}>
                    <header className="flex items-center justify-between border-b border-(--channel-line) py-[18px] pr-3 pl-6">
                        <Dialog.Title className="m-0 text-base leading-6 font-semibold">{t("settings.title")}</Dialog.Title>
                        <Dialog.Close aria-label={t("common:actions.close")} className="absolute top-2 right-2 grid size-11 cursor-pointer place-items-center rounded-lg text-(--channel-secondary) hover:bg-muted hover:text-foreground"><X aria-hidden className="size-5" /></Dialog.Close>
                    </header>
                    {isConfigOpen && <AppConfigPanel />}
                </Dialog.Content>
            </Dialog.Overlay>
        </Dialog.Portal>
    </Dialog.Root>;
}

