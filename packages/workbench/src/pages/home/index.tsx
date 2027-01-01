import { useEffect, useRef, useState, type UIEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { AlertDialog } from "radix-ui";
import { ArrowRight, ArrowUpRight, Clapperboard, History, ImageIcon, PanelsTopLeft, Plus, Sparkles, Video } from "lucide-react";
import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { nanoid } from "nanoid";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { PromptMasonry } from "@workbench/components/prompts/prompt-masonry";
import { usePromptList } from "@workbench/components/prompts/use-prompt-list";
import { PromptDetailDialog } from "@workbench/components/prompts/prompt-detail-dialog";
import { CreateComposer } from "@workbench/pages/create/components/create-composer";
import { CanvasProjectCard } from "@workbench/components/canvas/canvas-project-card";
import { CanvasDeleteProjectsDialog } from "@workbench/components/canvas/canvas-delete-projects-dialog";
import { PromptSelectDialog } from "@workbench/components/prompts/prompt-select-dialog";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { ImagePreviewGroup } from "@workbench/components/ui/image-preview-group";
import { AnimatedContent, ClickSpark, FadeContent, MOTION_TAB_SPRING, Skeleton } from "@workbench/components/ui/react-bits";
import { useCopyText } from "@workbench/hooks/use-copy-text";
import { useGroupedImagePreview } from "@workbench/hooks/use-grouped-image-preview";
import { useReferenceImages } from "@workbench/hooks/use-reference-images";
import { useReferencePaste } from "@workbench/hooks/use-reference-paste";
import { ALL_PROMPTS_OPTION, type Prompt } from "@workbench/services/api/prompts";
import { savePromptAssets } from "@workbench/services/prompt-assets";
import { stageCreateDraft } from "@workbench/services/create/draft";
import { greetingKey } from "@workbench/lib/greeting";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { useConfigStore, useEffectiveConfig } from "@workbench/stores/use-config-store";
import { useHostFeatures } from "@workbench/services/host-features";
import type { CreateMode } from "@workbench/services/create/logs";

const SCENES = [
    ["silk", "image"], ["orbit", "video"], ["citrus", "image"],
    ["coast", "video"], ["plush", "image"], ["rush", "video"],
] as const;

const HOME_SECTION_EASE = [0.22, 1, 0.36, 1] as const;
const MATERIALS_LOAD_AHEAD = 480;

export default function HomePage() {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate();
    const config = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const projects = useCanvasStore((state) => state.projects);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const { homeHero, homeModes, hiddenCapabilities, defaultHomeMode, homeModesFirst } = useHostFeatures();
    const userPickedModeRef = useRef(false);
    const [mode, setMode] = useState(() => defaultHomeMode ?? "create");
    useEffect(() => {
        if (!userPickedModeRef.current && defaultHomeMode) setMode(defaultHomeMode);
    }, [defaultHomeMode]);
    const [type, setType] = useState<CreateMode>("agent");
    const [prompt, setPrompt] = useState("");
    const [preparing, setPreparing] = useState(false);
    const [promptDialogOpen, setPromptDialogOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const { query: promptsQuery, items: prompts } = usePromptList({ keyword: "", tags: [], category: ALL_PROMPTS_OPTION });
    const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
    const copyText = useCopyText();
    const pageSignal = useRef(new AbortController());
    const pageAbort = () => pageSignal.current.signal;
    const { references, setReferences, acceptReferences, addReferenceFiles, pasteReferenceImages, readReference } = useReferenceImages(undefined, { registerAssets: true });
    const { preview, open: openPreview } = useGroupedImagePreview();
    useReferencePaste((files) => void addReferenceFiles(files, pageAbort()), () => void pasteReferenceImages(pageAbort()));

    useEffect(() => {
        const controller = new AbortController();
        pageSignal.current = controller;
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (promptsQuery.isError) console.error("[home] read prompts", promptsQuery.error);
    }, [promptsQuery.error, promptsQuery.isError]);

    const loadMorePrompts = (event: UIEvent<HTMLElement>) => {
        const target = event.currentTarget;
        if (promptsQuery.hasNextPage && !promptsQuery.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - MATERIALS_LOAD_AHEAD) void promptsQuery.fetchNextPage();
    };

    const startCreate = async () => {
        const text = prompt.trim();
        if (!text || preparing) return;
        setPreparing(true);
        try {
            const files = [];
            for (const item of references) {
                const blob = await readReference(item, pageAbort());
                files.push(new File([blob], item.name, { type: item.type || "image/png" }));
            }
            stageCreateDraft({ type, files, prompt: text, submit: true });
            navigate("/create");
        } catch (error) {
            console.error("[home] prepare create", error);
            if (!pageAbort().aborted) toast.error(t("home.referencesFailed"), workbenchMessageOptions.error);
        } finally {
            if (!pageAbort().aborted) setPreparing(false);
        }
    };

    const insertPickedAsset = async (payload: CanvasAssetInput) => {
        if (payload.kind === "text") chooseIdea(payload.content);
        else if (payload.kind === "image") await acceptReferences([{ id: nanoid(), name: payload.title, type: payload.mimeType, dataUrl: payload.url, storageKey: payload.storageKey }], pageAbort(), "append");
        else toast.warning(t("home.assetTypeUnsupported"), workbenchMessageOptions.warning);
    };
    const savePromptAsset = async (item: Prompt) => {
        try {
            const result = await savePromptAssets(item);
            if (result.imageFailed) toast.warning(t("home.assetSavedPartial"), workbenchMessageOptions.warning);
            else toast.success(t("home.assetSaved"), workbenchMessageOptions.success);
        } catch (error) {
            console.error("[home] save prompt asset", error);
            toast.error(t("home.assetSaveFailed"), workbenchMessageOptions.error);
        }
    };

    const composer = useRef<HTMLElement>(null);
    const [replacement, setReplacement] = useState<{ text: string; type: CreateMode } | null>(null);
    const appliedPrompt = useRef("");
    const applyIdea = (text: string, nextType: CreateMode) => {
        userPickedModeRef.current = true;
        setMode("create");
        setType(nextType);
        setPrompt(text);
        appliedPrompt.current = text;
        requestAnimationFrame(() => {
            composer.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus({ preventScroll: true });
            composer.current?.scrollIntoView({ block: "nearest" });
        });
    };
    const chooseIdea = (text: string, nextType = type) => {
        if (prompt.trim() && prompt !== appliedPrompt.current && prompt !== text) {
            setReplacement({ text, type: nextType });
        } else {
            applyIdea(text, nextType);
        }
    };
    const hostModeItems = (homeModes ?? []).map((item) => ({ id: item.id, label: item.label(), Icon: item.icon ?? Clapperboard }));
    const baseModeItems = [
        { id: "create", label: t("home.modeCreate"), Icon: Sparkles },
        { id: "canvas", label: t("home.modeCanvas"), Icon: PanelsTopLeft },
    ];
    const modes = homeModesFirst ? [...hostModeItems, ...baseModeItems] : [...baseModeItems, ...hostModeItems];
    const activeHostMode = homeModes?.find((item) => item.id === mode);

    return <main className="relative isolate h-full overflow-y-auto bg-background text-foreground" onScroll={loadMorePrompts}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[310px] overflow-hidden bg-[#112440] sm:h-[clamp(330px,31vw,480px)]">
            <img src="/studio/sky.webp" alt="" fetchPriority="high" className="h-[195px] w-full object-cover object-[91%_top] sm:h-full sm:object-[65%_top]" />
            <div className={cn("absolute inset-0", homeHero
                ? "bg-linear-to-br from-[#090d16]/90 via-[#151828]/78 to-[#3a160c]/60"
                : "bg-linear-to-r from-[#09152d]/85 via-[#09152d]/40 to-transparent sm:via-transparent")} />
            <div className="absolute inset-0 bg-linear-to-t from-background via-transparent via-55% to-transparent" />
        </div>
        <div className="mx-auto w-full max-w-[1280px] px-3 pb-16 sm:px-8 xl:px-12">
            <header className="mx-auto flex min-h-48 max-w-[1000px] flex-col items-start justify-center gap-3.5 px-1 py-6 text-white sm:min-h-[clamp(210px,18vw,320px)] sm:gap-5 sm:py-8">
                {homeHero && (homeHero.badge || homeHero.platforms?.length) ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                        {homeHero.badge ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-amber-100 backdrop-blur-md">
                                <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden />
                                {homeHero.badge()}
                            </span>
                        ) : null}
                        {homeHero.platforms?.map((platform) => (
                            <span key={platform} className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium tracking-wide text-white/95 backdrop-blur-md">
                                {platform}
                            </span>
                        ))}
                    </div>
                ) : null}
                <div className="drop-shadow-md">
                    <p className="mb-1 text-sm font-medium text-white/85 sm:text-base">{t(greetingKey())}</p>
                    <h1 className={cn("text-balance font-serif text-[clamp(1.85rem,4vw,3.5rem)] leading-[1.06] tracking-[-0.035em]", homeHero ? "max-w-[15em]" : "max-w-[6.2em] sm:max-w-[12em]")}>
                        {homeHero?.headline ? homeHero.headline() : t("common:studio.question")}
                    </h1>
                    {homeHero?.subtitle ? (
                        <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-white/80 sm:text-sm">
                            {homeHero.subtitle()}
                        </p>
                    ) : null}
                </div>
                <div className="flex max-w-full flex-wrap gap-1 rounded-xl border border-white/20 bg-[#112440]/70 p-1 backdrop-blur-md" role="group" aria-label={t("home.modes")}>
                    {modes.map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={mode === id}
                        className={cn("flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium transition-colors sm:px-4", mode === id ? "bg-white text-[#112440]" : "hover:bg-white/15")}
                        onClick={() => {
                            userPickedModeRef.current = true;
                            setMode(id);
                        }}>
                        <Icon className="hidden size-4 min-[375px]:block" />{label}
                    </button>)}
                </div>
            </header>

            <motion.section ref={composer} key={mode} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: HOME_SECTION_EASE }}
                className={cn("mx-auto max-w-[1000px] scroll-mt-4", mode !== "create" && "rounded-2xl border bg-card p-4 shadow-sm sm:p-6")}
                aria-label={modes.find((item) => item.id === mode)?.label}>
                {activeHostMode ? <activeHostMode.Component /> : mode === "create" ? <CreateComposer
                    inline
                    type={type}
                    onTypeChange={setType}
                    prompt={prompt}
                    onPromptChange={setPrompt}
                    references={references}
                    running={preparing}
                    config={config}
                    updateConfig={updateConfig}
                    onGenerate={() => void startCreate()}
                    onAddFiles={(files) => void addReferenceFiles(files, pageAbort())}
                    onRemoveReference={(id) => setReferences((items) => items.filter((item) => item.id !== id))}
                    onPreviewReference={(item, items = references) => {
                        const list = items.length ? items : [item];
                        const index = Math.max(0, list.findIndex((reference) => reference.id === item.id));
                        void openPreview(list.map((reference, order) => ({
                            id: `reference:${reference.id}`,
                            alt: t("home.referenceAlt", { index: order + 1 }),
                            storageKey: reference.storageKey,
                            url: reference.url || reference.dataUrl,
                            signal: pageAbort(),
                            read: (signal) => readReference(reference, signal),
                        })), index);
                    }}
                    onOpenPrompts={() => setPromptDialogOpen(true)}
                    onOpenAssets={() => setAssetPickerOpen(true)}
                    openConfigDialog={openConfigDialog}
                /> : <div>
                    <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                        <div>
                            <h2 className="text-base font-semibold">{t("home.canvasTitle")}</h2>
                            <p className="mt-1 text-xs text-muted-foreground">{t("home.canvasSubtitle")}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/canvas")}>{t("home.allCanvases")}</Button>
                            <ClickSpark><Button type="button" size="sm" onClick={() => navigate("/canvas?mode=new")}><Plus className="size-4" />{t("home.newCanvas")}</Button></ClickSpark>
                        </div>
                    </div>
                    {!hydrated ? <div role="status" aria-label={t("home.loadingCanvases")} className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                        {Array.from({ length: 3 }, (_, index) => <div key={index} className="flex min-h-44 flex-col justify-between rounded-2xl bg-[#f1eee8] p-5 dark:bg-white/5">
                            <div className="space-y-3"><Skeleton className="h-6 w-2/3 rounded-lg" /><Skeleton className="h-4 w-1/2 rounded" /></div>
                            <Skeleton className="mt-8 h-3.5 w-28 rounded" />
                        </div>)}
                    </div> : projects.length ? <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                        {projects.slice(0, 3).map((project, index) => <AnimatedContent key={project.id} distance={10} duration={0.22} delay={index * 0.04}><CanvasProjectCard project={project} /></AnimatedContent>)}
                    </div> : <div className="mt-5 flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-10 text-center">
                        <p className="text-sm text-muted-foreground">{t("home.noCanvases")}</p>
                        <Button type="button" size="sm" onClick={() => navigate("/canvas?mode=new")}><Plus className="size-4" />{t("home.newCanvas")}</Button>
                    </div>}
                    <CanvasDeleteProjectsDialog />
                </div>}
            </motion.section>

            {mode === "create" && <section className="mt-7 sm:mt-8" aria-labelledby="home-scenes">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <h2 id="home-scenes" className="text-xl font-semibold tracking-tight">{t("common:studio.ideas")}</h2>
                    <Link to="/create/history" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
                        <History className="size-4" />{t("create.history")}
                    </Link>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                    {SCENES.map(([scene, kind]) => {
                        if (hiddenCapabilities?.includes(kind)) return null;
                        const Icon = kind === "video" ? Video : ImageIcon;
                        const title = t(`common:studio.${scene}`);
                        const label = t(`composer.types.${kind}`);
                        return <button type="button" key={scene} disabled={preparing} aria-label={t("common:studio.editScene", { title, type: label })}
                            onClick={() => chooseIdea(t(`common:studio.${scene}Prompt`), kind)}
                            className="group relative isolate flex aspect-[4/5] flex-col items-start justify-between overflow-hidden rounded-xl bg-muted p-3 text-left text-white outline-offset-4 sm:aspect-square xl:aspect-[5/6]">
                            <img src={`/studio/${scene}.webp`} alt="" className="absolute inset-0 -z-10 size-full object-cover motion-safe:transition-transform motion-safe:duration-500 group-hover:scale-105 group-focus-visible:scale-105" />
                            <span className="absolute inset-0 -z-10 bg-linear-to-t from-black/80 via-transparent to-transparent" />
                            <span className="flex items-center gap-1 rounded-md bg-black/55 px-2 py-1 text-xs font-medium backdrop-blur-sm"><Icon className="size-3.5" />{label}</span>
                            <span className="flex w-full items-center justify-between gap-1 text-sm font-semibold sm:text-base">{title}<ArrowUpRight className="size-4 shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" /></span>
                        </button>;
                    })}
                </div>
            </section>}

            <section className="mt-9" aria-labelledby="home-materials">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="home-materials" className="text-xl font-semibold tracking-tight">{t("home.materials")}</h2>
                    <Link to="/prompts" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
                        {t("home.viewPrompts")}<ArrowRight className="size-4" />
                    </Link>
                </div>
                {promptsQuery.isLoading ? <div role="status" aria-label={t("common:status.loading")} className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
                    {Array.from({ length: 8 }, (_, item) => <Skeleton key={item} className="aspect-square rounded-xl" />)}
                </div> : promptsQuery.isError ? <p className="mt-4 rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">{t("home.materialsFailed")}</p> : prompts.length ? <div className="mt-4"><PromptMasonry items={prompts} onOpen={setSelectedPrompt} onCopy={(item) => void copyText(item.prompt, t("home.promptCopied"))} onSave={(item) => void savePromptAsset(item)} /></div> : <p className="mt-4 rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">{t("home.noMaterials")}</p>}
                {!promptsQuery.isLoading && !promptsQuery.isError && prompts.length ? <p className="mt-6 text-center text-xs text-muted-foreground">
                    {promptsQuery.isFetchingNextPage ? t("common:status.loading") : promptsQuery.hasNextPage ? t("common:status.loadMore") : t("common:status.end")}
                </p> : null}
            </section>
        </div>
        <AlertDialog.Root open={!!replacement} onOpenChange={(open) => { if (!open) setReplacement(null); }}>
            <AlertDialog.Portal>
                <AlertDialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
                <AlertDialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-popover p-5 text-popover-foreground shadow-xl">
                    <AlertDialog.Title className="text-base font-semibold">{t("common:studio.replace")}</AlertDialog.Title>
                    <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">{t("home.replaceHint")}</AlertDialog.Description>
                    <div className="mt-5 flex flex-wrap justify-end gap-2">
                        <AlertDialog.Cancel asChild><Button variant="outline">{t("common:actions.cancel")}</Button></AlertDialog.Cancel>
                        <AlertDialog.Action asChild><Button onClick={() => replacement && applyIdea(replacement.text, replacement.type)}>{t("common:studio.confirm")}</Button></AlertDialog.Action>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Portal>
        </AlertDialog.Root>
        <PromptDetailDialog prompt={selectedPrompt} onUse={(text) => { setSelectedPrompt(null); chooseIdea(text); }} onClose={() => setSelectedPrompt(null)} onCopy={(text) => void copyText(text, t("home.promptCopied"))} onSaveAsset={(item) => void savePromptAsset(item)} />
        <PromptSelectDialog open={promptDialogOpen} onOpenChange={setPromptDialogOpen} onSelect={chooseIdea} />
        <AssetPickerModal open={assetPickerOpen} parentSignal={pageSignal.current.signal} onInsert={insertPickedAsset} onClose={() => setAssetPickerOpen(false)} />
        {preview ? <ImagePreviewGroup items={preview.items} current={preview.index} open onChange={preview.select} onOpenChange={(open) => { if (!open) preview.close(); }} /> : null}
    </main>;
}

