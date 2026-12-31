import { assetKindLabels } from "@workbench/constant/labels";
import { Check, Copy, Download, Folder, FolderPlus, ListChecks, LoaderCircle, MoreHorizontal, MoveRight, PencilLine, Search, Trash2, Upload, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { currentLocale, t as translate } from "@workbench/lib/i18n";
import { saveAs } from "file-saver";
import { ContextMenu, Dialog, DropdownMenu } from "radix-ui";
import { Button as AssetButton } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { ListEmpty } from "@workbench/components/ui/list-empty";
import { AnimatePresence, motion } from "motion/react";
import { FadeContent, MOTION_EASE, MOTION_POPOVER_SPRING, Skeleton } from "@workbench/components/ui/react-bits";
import { AssetEditor } from "./asset-editor";
import { AssetDialog } from "./asset-dialog";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";

import { useCopyText } from "@workbench/hooks/use-copy-text";
import { MediaPlayer } from "@workbench/components/media-player";
import { readMediaBlob } from "@workbench/services/file-storage";
import { formatBytes } from "@workbench/lib/image-utils";
import { getImagePreviewRevision, loadImagePreview, readImageBlob, subscribeImagePreviews } from "@workbench/services/image-storage";
import { assetCoverUrl, flushAssetWrites, useAssetStore, type Asset, type AssetFolder, type AssetKind } from "@workbench/stores/use-asset-store";
import { exportAssets, importAssetPackage } from "./asset-transfer";
import { StorageError } from "@infinite-canvas/shared/storage-data";
import { normalizeMediaFile } from "@workbench/lib/media-source";
import { saveMediaAsset } from "@workbench/services/asset-upload";
import { defaultAssetFolderId } from "@infinite-canvas/shared/sync-records";
import { AssetFolderMoveDialog, AssetFolderNameDialog, type AssetMoveTarget } from "./asset-folder-dialogs";
import { allAssetsFolderId, assetFolderId, assetFolderTreeCounts, defaultAssetFolder, folderChildren, folderLatestUpdatedAt, folderPath } from "@workbench/lib/asset-folders";

const sortOptions = ["newest", "oldest", "name"] as const;
const assetPageSize = 10;
type AssetSort = (typeof sortOptions)[number];
type ContextMenuItem = { label: string; run: () => void; danger?: boolean } | { separator: true };

export default function AssetsPage({ embedded = false }: { embedded?: boolean }) {
    const { t } = useTranslation(["workbench", "common"]);
    const deleteDescription = useId();
    const copyText = useCopyText();
    const uploadInputRef = useRef<HTMLInputElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const assets = useAssetStore((state) => state.assets);
    const folders = useAssetStore((state) => state.folders);
    const updateAsset = useAssetStore((state) => state.updateAsset);
    const addFolder = useAssetStore((state) => state.addFolder);
    const updateFolder = useAssetStore((state) => state.updateFolder);
    const removeFolder = useAssetStore((state) => state.removeFolder);
    const downloads = useRef<AbortController | null>(null);
    useLayoutEffect(() => {
        const controller = new AbortController();
        downloads.current = controller;
        return () => { controller.abort(); if (downloads.current === controller) downloads.current = null; };
    }, []);
    const [keyword, setKeyword] = useState("");
    const [kindFilter, setKindFilter] = useState<AssetKind | "all" | "folder">("all");
    const [sort, setSort] = useState<AssetSort>("newest");
    const [currentFolder, setCurrentFolder] = useState<string>(allAssetsFolderId);
    const [visibleCount, setVisibleCount] = useState(assetPageSize);
    const loadMoreRef = useRef<HTMLDivElement>(null);
    const [editor, setEditor] = useState<{ asset: Asset; trigger: HTMLElement | null } | null>(null);
    const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
    const [folderDialog, setFolderDialog] = useState<{ mode: "create"; parentId: string | null } | { mode: "rename"; folder: AssetFolder } | null>(null);
    const [moving, setMoving] = useState<AssetMoveTarget | null>(null);
    const [deletingFolder, setDeletingFolder] = useState<AssetFolder | null>(null);
    const [deletion, setDeletion] = useState<{ asset: Asset; accepted: boolean } | null>(null);
    const [batchDeletion, setBatchDeletion] = useState(false);
    const [savingDeletion, setSavingDeletion] = useState(false);
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [uploading, setUploading] = useState(false);
    useLayoutEffect(() => {
        if (previewAsset && !assets.includes(previewAsset)) setPreviewAsset(assets.find((asset) => asset.id === previewAsset.id) ?? null);
    }, [assets, previewAsset]);

    const validAssets = useMemo(() => assets.filter((asset) => asset.kind === "text" || asset.kind === "image" || asset.kind === "video" || asset.kind === "audio"), [assets]);
    const folderCounts = useMemo(() => assetFolderTreeCounts(validAssets, folders), [validAssets, folders]);
    const breadcrumb = useMemo(() => currentFolder === allAssetsFolderId ? [] : folderPath(folders, currentFolder), [folders, currentFolder]);
    const firstVisit = embedded && !validAssets.length && !folders.length && currentFolder === allAssetsFolderId;
    // Show loose files directly in the web Library. Keep Default reachable if it has subfolders.
    const loose = embedded && !folders.some((folder) => folder.parentId === defaultAssetFolderId);

    useEffect(() => {
        if (currentFolder !== allAssetsFolderId && !breadcrumb.length) setCurrentFolder(allAssetsFolderId);
    }, [breadcrumb.length, currentFolder]);

    const visibleFolders = useMemo(() => {
        if (kindFilter !== "all" && kindFilter !== "folder") return [];
        const roots = currentFolder === allAssetsFolderId
            ? [...(loose ? [] : [defaultAssetFolder]), ...folderChildren(folders, null)].sort((a, b) => a.name.localeCompare(b.name, currentLocale()))
            : folderChildren(folders, currentFolder);
        const query = keyword.trim().toLowerCase();
        return query ? roots.filter((folder) => folder.name.toLowerCase().includes(query)) : roots;
    }, [folders, currentFolder, keyword, kindFilter, loose]);

    const filteredAssets = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        const folderOnly = kindFilter === "folder";
        const atRoot = currentFolder === allAssetsFolderId;
        const folderId = atRoot ? defaultAssetFolderId : currentFolder;
        const source = atRoot && (query || kindFilter !== "all") ? validAssets
            : atRoot && !loose ? [] : validAssets.filter((asset) => assetFolderId(asset, folders) === folderId);
        return (folderOnly ? [] : source)
            .filter((asset) => kindFilter === "all" || asset.kind === kindFilter)
            .filter((asset) => !query || assetSearchText(asset).includes(query))
            .sort((a, b) => sort === "name" ? a.title.localeCompare(b.title, currentLocale())
                : sort === "oldest" ? Date.parse(a.createdAt) - Date.parse(b.createdAt)
                    : Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }, [validAssets, folders, currentFolder, keyword, kindFilter, sort, loose]);

    const visibleAssets = useMemo(() => filteredAssets.slice(0, visibleCount), [filteredAssets, visibleCount]);
    const hasMoreAssets = visibleCount < filteredAssets.length;
    useEffect(() => {
        for (const asset of visibleAssets) if (asset.kind === "image") void loadImagePreview(asset.data.storageKey);
    }, [visibleAssets]);

    useEffect(() => {
        const target = loadMoreRef.current;
        if (!target || !hasMoreAssets) return;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) setVisibleCount((count) => count + assetPageSize);
        }, { rootMargin: "240px" });
        observer.observe(target);
        return () => observer.disconnect();
    }, [hasMoreAssets, visibleCount]);

    const selectedAssets = useMemo(() => assets.filter((asset) => selected.has(asset.id)), [assets, selected]);

    const openForm = (asset: Asset) => setEditor({
        asset,
        trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });

    const selectFolder = (id: string) => {
        setCurrentFolder(id);
        setVisibleCount(assetPageSize);
        setSelecting(false);
        setSelected(new Set());
    };

    const toggleSelected = (id: string) => setSelected((previous) => {
        const next = new Set(previous);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    const stopSelecting = () => {
        setSelecting(false);
        setSelected(new Set());
    };

    const clearFilters = () => {
        setKeyword("");
        setKindFilter("all");
        setVisibleCount(assetPageSize);
    };

    const allFilteredSelected = filteredAssets.length > 0 && filteredAssets.every((asset) => selected.has(asset.id));
    const toggleSelectAll = () => setSelected((previous) => {
        const next = new Set(previous);
        if (allFilteredSelected) for (const asset of filteredAssets) next.delete(asset.id);
        else for (const asset of filteredAssets) next.add(asset.id);
        return next;
    });

    const submitFolderName = (name: string) => {
        if (!folderDialog) return;
        try {
            if (folderDialog.mode === "create") addFolder(name, folderDialog.parentId);
            else updateFolder(folderDialog.folder.id, { name });
            setFolderDialog(null);
        } catch (error) {
            toast.error(folderErrorMessage(error), workbenchMessageOptions.error);
        }
    };

    const moveInto = (parentId: string | null) => {
        if (!moving) return;
        try {
            if (moving.kind === "asset") updateAsset(moving.asset.id, { folderId: parentId ?? defaultAssetFolderId });
            else if (moving.kind === "assets") for (const asset of moving.assets) updateAsset(asset.id, { folderId: parentId ?? defaultAssetFolderId });
            else updateFolder(moving.folder.id, { parentId });
            toast.success(t("assets.moved"), workbenchMessageOptions.success);
            setMoving(null);
        } catch (error) {
            toast.error(folderErrorMessage(error), workbenchMessageOptions.error);
        }
    };

    const deleteFolder = () => {
        if (!deletingFolder) return;
        try {
            removeFolder(deletingFolder.id);
            if (currentFolder === deletingFolder.id) setCurrentFolder(allAssetsFolderId);
            toast.success(t("assets.folderDeleted"), workbenchMessageOptions.success);
            setDeletingFolder(null);
        } catch (error) {
            toast.error(folderErrorMessage(error), workbenchMessageOptions.error);
            setDeletingFolder(null);
        }
    };

    const copyAssetText = async (asset: Asset) => {
        if (asset.kind !== "text") return;
        copyText(asset.data.content, t("assets.textCopied"));
    };

    const downloadAsset = async (asset: Asset) => {
        if (asset.kind !== "image" && asset.kind !== "video" && asset.kind !== "audio") return;
        const pageSignal = downloads.current?.signal;
        if (!pageSignal || pageSignal.aborted || !useAssetStore.getState().assets.includes(asset)) return;
        const controller = new AbortController();
        const signal = AbortSignal.any([pageSignal, controller.signal]);
        const unsubscribe = useAssetStore.subscribe((state) => { if (!state.assets.includes(asset)) controller.abort(); });
        try {
            const blob = asset.kind === "image" ? await readImageBlob(asset.data.storageKey, asset.data.dataUrl, { signal }) : await readMediaBlob(asset.data.storageKey, asset.data.url, { signal });
            signal.throwIfAborted();
            const ext = asset.data.mimeType?.split("/")[1]?.split("+")[0] || (asset.kind === "video" ? "mp4" : asset.kind === "audio" ? "mp3" : "png");
            saveAs(blob, `${asset.title || "asset"}.${ext}`);
        } catch (error) {
            if (signal.aborted) return;
            console.error("[assets] download", error);
            toast.error(t("assets.downloadFailed"), workbenchMessageOptions.error);
        } finally {
            unsubscribe();
        }
    };

    const uploadAssets = async (fileList: FileList | null) => {
        const files = Array.from(fileList ?? []);
        const signal = downloads.current?.signal;
        if (!files.length || !signal || signal.aborted) return;
        if (files.length === 1 && (files[0].type === "application/zip" || files[0].name.toLowerCase().endsWith(".zip"))) {
            setUploading(true);
            try { await importAssetZip(files[0]); }
            finally { if (!signal.aborted) setUploading(false); }
            return;
        }
        setUploading(true);
        const folderId = currentFolder === allAssetsFolderId ? defaultAssetFolderId : currentFolder;
        let count = 0;
        try {
            for (const rawFile of files) {
                const file = normalizeMediaFile(rawFile);
                const kind = file.type.startsWith("image/") ? "image" as const : file.type.startsWith("video/") ? "video" as const : file.type.startsWith("audio/") ? "audio" as const : null;
                if (!kind) continue;
                await saveMediaAsset(file, kind, { title: file.name, source: translate("workbench:assetSources.imported"), folderId }, signal);
                count += 1;
            }
            if (signal.aborted) return;
            if (count) {
                clearFilters();
                toast.success(t("assets.imported", { count }), workbenchMessageOptions.success);
            }
            else toast.warning(t("assets.mediaOnly"), workbenchMessageOptions.warning);
        } catch (error) {
            if (!signal.aborted) toast.error(t("assets.saveFailed"), workbenchMessageOptions.error);
        } finally {
            if (!signal.aborted) setUploading(false);
            if (uploadInputRef.current) uploadInputRef.current.value = "";
        }
    };

    const exportSelectedAssets = async () => {
        if (!selectedAssets.length) {
            toast.warning(t("assets.selectFirst"), workbenchMessageOptions.warning);
            return;
        }
        const signal = downloads.current?.signal;
        if (!signal || signal.aborted) return;
        try { await exportAssets(selectedAssets, t("assets.exportFileName"), signal, folders); }
        catch (error) {
            if (!signal.aborted) { console.error("[assets] export", error); toast.error(t("assets.exportFailed"), workbenchMessageOptions.error); }
        }
    };

    const importAssetZip = async (file?: File) => {
        const signal = downloads.current?.signal;
        if (!file || !signal || signal.aborted) return;
        try {
            const count = await importAssetPackage(file, signal);
            if (!signal.aborted) toast.success(t("assets.imported", { count }), workbenchMessageOptions.success);
        } catch (error) {
            if (signal.aborted) return;
            const invalid = error instanceof StorageError && error.code === "STORAGE_INVALID";
            toast.error(invalid ? t("assets.importInvalid") : t("assets.importSaveFailed"), workbenchMessageOptions.error);
        } finally {
            if (uploadInputRef.current) uploadInputRef.current.value = "";
        }
    };

    const confirmDelete = async () => {
        const signal = downloads.current?.signal;
        if (!deletion || savingDeletion || !signal || signal.aborted) return;
        const { asset } = deletion;
        setSavingDeletion(true);
        try {
            if (!deletion.accepted) {
                const store = useAssetStore.getState();
                if (!store.assets.includes(asset)) {
                    toast.error(t("create.assetChanged"), workbenchMessageOptions.error);
                    setDeletion(null);
                    return;
                }
                store.removeAsset(asset.id);
                deletion.accepted = true;
            }
            await flushAssetWrites();
            if (signal.aborted) return;
            if (useAssetStore.getState().assets.some((item) => item.id === asset.id)) toast.error(t("create.assetChanged"), workbenchMessageOptions.error);
            else toast.success(t("assets.deleted"), workbenchMessageOptions.success);
            setDeletion(null);
        } catch (error) {
            if (signal.aborted) return;
            console.error("[assets] delete", error);
            toast.error(t("assets.deleteNotSaved"), workbenchMessageOptions.error);
        } finally { if (!signal.aborted) setSavingDeletion(false); }
    };

    const confirmBatchDelete = async () => {
        const signal = downloads.current?.signal;
        if (!signal || signal.aborted || savingDeletion) return;
        setSavingDeletion(true);
        try {
            const store = useAssetStore.getState();
            for (const asset of selectedAssets) if (store.assets.some((item) => item.id === asset.id)) store.removeAsset(asset.id);
            await flushAssetWrites();
            if (signal.aborted) return;
            toast.success(t("assets.deletedMany", { count: selectedAssets.length }), workbenchMessageOptions.success);
            setBatchDeletion(false);
            stopSelecting();
        } catch (error) {
            if (!signal.aborted) {
                console.error("[assets] batch delete", error);
                toast.error(t("assets.deleteNotSaved"), workbenchMessageOptions.error);
            }
        } finally { if (!signal.aborted) setSavingDeletion(false); }
    };

    const assetMenuItems = (asset: Asset): ContextMenuItem[] => [
        { label: t("assets.view"), run: () => setPreviewAsset(asset) },
        { label: t("common:actions.edit"), run: () => openForm(asset) },
        { label: t("assets.moveTo"), run: () => setMoving({ kind: "asset", asset }) },
        asset.kind === "text"
            ? { label: t("assets.copyText"), run: () => void copyAssetText(asset) }
            : { label: t("common:actions.download"), run: () => void downloadAsset(asset) },
        { separator: true },
        { label: t("common:actions.delete"), run: () => setDeletion({ asset, accepted: false }), danger: true },
    ];

    const backgroundItems: ContextMenuItem[] = [
        { label: t("assets.newFolder"), run: () => setFolderDialog({ mode: "create", parentId: currentFolder === allAssetsFolderId ? null : currentFolder }) },
        { label: t("assets.import"), run: () => uploadInputRef.current?.click() },
    ];
    const folderMenuItems = (folder: AssetFolder): ContextMenuItem[] => folder.id === defaultAssetFolderId ? [] : [
        { label: t("common:actions.rename"), run: () => setFolderDialog({ mode: "rename", folder }) },
        { label: t("assets.moveTo"), run: () => setMoving({ kind: "folder", folder }) },
        { separator: true },
        { label: t("assets.deleteFolder"), run: () => setDeletingFolder(folder), danger: true },
    ];

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-900 dark:text-stone-100">
            <AssetContextMenuView items={backgroundItems}>
                <main className={embedded ? "min-h-0 flex-1 overflow-y-auto p-4 sm:p-6" : "min-h-0 flex-1 overflow-y-auto studio-surface px-6 py-6"}>
                    <div className="mx-auto w-full max-w-[1600px]">
                        <header className="asset-toolbar" data-empty={firstVisit || undefined} onContextMenu={(event) => event.stopPropagation()} onPointerDown={(event) => { if (event.pointerType !== "mouse") event.stopPropagation(); }}>
                            {embedded ? null : <h1 className="asset-toolbar-title studio-title">{t("composer.myAssets")}</h1>}
                            {firstVisit ? <>
                                <img src="/studio/first-file.webp" alt="" width={480} height={360} className="w-44 sm:w-56" />
                                <h2 className="text-2xl font-bold">{t("assets.firstFile")}</h2>
                                <p className="max-w-md text-base text-muted-foreground">{t("assets.firstHint")}</p>
                            </> : <>

                            <label className="asset-toolbar-search">
                                <Search aria-hidden className="size-4 shrink-0 text-(--asset-secondary)" />
                                <Input ref={searchRef} value={keyword} placeholder={t("assets.search")} aria-label={t("assets.search")} onChange={(event) => { setKeyword(event.target.value); setVisibleCount(assetPageSize); }} />
                                {keyword && <button type="button" aria-label={t("channels.editor.clearSearch")} className="asset-clear" onClick={() => { setKeyword(""); setVisibleCount(assetPageSize); }}><X aria-hidden className="size-3.5" /></button>}
                            </label>

                            <Select value={kindFilter} onValueChange={(value) => { setKindFilter(value as AssetKind | "all" | "folder"); setVisibleCount(assetPageSize); }}>
                                <SelectTrigger className="asset-toolbar-select" aria-label={t("assets.kind")}><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {(["all", "folder", "text", "image", "video", "audio"] as const).map((option) => <SelectItem key={option} value={option}>{t(`assets.kindFilter.${option}`)}</SelectItem>)}
                                </SelectContent>
                            </Select>

                            <Select value={sort} onValueChange={(value) => { setSort(value as AssetSort); setVisibleCount(assetPageSize); }}>
                                <SelectTrigger className="asset-toolbar-select" aria-label={t("assets.sort")}><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {sortOptions.map((option) => <SelectItem key={option} value={option}>{t(`assets.sorts.${option}`)}</SelectItem>)}
                                </SelectContent>
                            </Select>

                            </>}
                            <div className="asset-toolbar-actions">
                                {!firstVisit && <AssetButton type="button" variant="outline" className="asset-toolbar-button" aria-pressed={selecting} onClick={() => selecting ? stopSelecting() : setSelecting(true)}>
                                    <ListChecks aria-hidden className="size-4" />{t("assets.select")}
                                </AssetButton>}
                                <AssetButton type="button" variant="outline" className="asset-toolbar-button" onClick={() => setFolderDialog({ mode: "create", parentId: currentFolder === allAssetsFolderId ? null : currentFolder })}>
                                    <FolderPlus aria-hidden className="size-4" />{t("assets.newFolder")}
                                </AssetButton>
                                <AssetButton type="button" className="asset-toolbar-button asset-toolbar-primary" aria-busy={uploading} disabled={uploading} onClick={() => uploadInputRef.current?.click()}>
                                    {uploading ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Upload aria-hidden className="size-4" />}{t("assets.import")}
                                </AssetButton>
                            </div>
                        </header>

                        {breadcrumb.length ? <div className="asset-breadcrumb-bar">
                            <button type="button" className="asset-breadcrumb" onClick={() => selectFolder(allAssetsFolderId)}>{t("composer.myAssets")}</button>
                            {breadcrumb.map((folder) => <span key={folder.id} className="flex min-w-0 items-center gap-1.5">
                                <span aria-hidden className="text-(--asset-secondary)">/</span>
                                <button type="button" aria-current={folder.id === currentFolder ? "page" : undefined} className="asset-breadcrumb max-w-[220px] truncate" onClick={() => selectFolder(folder.id)}>{folder.name}</button>
                            </span>)}
                        </div> : null}

                        <AnimatePresence initial={false}>
                            {selecting ? <motion.div initial={{ opacity: 0, height: 0, y: -4 }} animate={{ opacity: 1, height: "auto", y: 0 }} exit={{ opacity: 0, height: 0, y: -4 }} transition={{ duration: 0.18, ease: MOTION_EASE }} className="overflow-hidden">
                                <div className="asset-batch-bar">
                                    <span className="text-sm">{t("assets.selectedCount", { count: selected.size })}</span>
                                    <AssetButton type="button" variant="outline" size="sm" disabled={!selected.size} onClick={() => setMoving({ kind: "assets", assets: selectedAssets })}><MoveRight className="size-3.5" />{t("assets.moveTo")}</AssetButton>
                                    <AssetButton type="button" variant="outline" size="sm" className="asset-delete" disabled={!selected.size} onClick={() => setBatchDeletion(true)}><Trash2 className="size-3.5" />{t("common:actions.delete")}</AssetButton>
                                    <AssetButton type="button" variant="outline" size="sm" disabled={!filteredAssets.length} onClick={toggleSelectAll}>{allFilteredSelected ? t("assets.deselectAll") : t("assets.selectAll")}</AssetButton>
                                    <AssetButton type="button" variant="outline" size="sm" disabled={!selected.size} onClick={() => void exportSelectedAssets()}><Download className="size-3.5" />{t("assets.export")}</AssetButton>
                                    <button type="button" className="asset-breadcrumb ml-auto" onClick={stopSelecting}>{t("common:actions.cancel")}</button>
                                </div>
                            </motion.div> : null}
                        </AnimatePresence>

                        <FadeContent key={currentFolder} y={5} duration={0.18} className="mt-6 flex flex-col gap-5">
                            {visibleFolders.length ? <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                                {visibleFolders.map((folder) => <FolderCard key={folder.id} folder={folder} count={folderCounts.get(folder.id) ?? 0}
                                    age={folderAge(validAssets, folders, folder)}
                                    onOpen={() => selectFolder(folder.id)}
                                    menuItems={folderMenuItems(folder)} />)}
                            </div> : null}

                            {visibleAssets.length ? <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                                {visibleAssets.map((asset) => (
                                    <AssetCard key={asset.id} asset={asset} selecting={selecting} selected={selected.has(asset.id)}
                                        onSelect={() => toggleSelected(asset.id)}
                                        onOpen={() => setPreviewAsset(asset)} menuItems={assetMenuItems(asset)} />
                                ))}
                            </div> : null}

                            {!firstVisit && !visibleFolders.length && !visibleAssets.length && <div className="grid justify-items-center gap-4 py-12">
                                <ListEmpty className="my-0" text={kindFilter === "folder" ? t("assets.noFoldersFound") : keyword.trim() || kindFilter !== "all" ? t("assets.noAssetsFound") : t("assets.emptyFolder")} />
                                {keyword.trim() || kindFilter !== "all" ? <AssetButton variant="outline" onClick={() => { clearFilters(); searchRef.current?.focus(); }}>{t("assets.clearFilters")}</AssetButton> : null}
                            </div>}

                            {(visibleFolders.length || filteredAssets.length) ? <p className="text-center text-[13px] text-stone-500 dark:text-stone-400">
                                {hasMoreAssets ? t("assets.total", { count: filteredAssets.length + visibleFolders.length }) : t("assets.allShown", { count: filteredAssets.length + visibleFolders.length })}
                            </p> : null}

                            {hasMoreAssets ? <div ref={loadMoreRef} aria-hidden className="h-8" /> : null}
                        </FadeContent>
                    </div>
                </main>
            </AssetContextMenuView>

            {editor && <AssetEditor asset={editor.asset} trigger={editor.trigger} onClosed={() => setEditor((current) => current === editor ? null : current)} />}

            <AssetDetailDialog asset={previewAsset} onClose={() => setPreviewAsset(null)} onCopy={copyAssetText} onDownload={downloadAsset} />

            <AssetFolderNameDialog open={Boolean(folderDialog)} title={folderDialog?.mode === "rename" ? t("assets.renameFolder") : t("assets.newFolder")}
                initialName={folderDialog?.mode === "rename" ? folderDialog.folder.name : ""}
                onClose={() => setFolderDialog(null)} onSubmit={submitFolderName} />

            <AssetFolderMoveDialog open={Boolean(moving)} folders={folders} target={moving} onClose={() => setMoving(null)} onMove={moveInto} />

            <AssetDialog title={t("assets.deleteFolder")} open={Boolean(deletingFolder)} width={520} descriptionId={`${deleteDescription}-folder`}
                onDismiss={() => setDeletingFolder(null)}
                action={<AssetButton type="button" variant="destructive" aria-label={t("assets.deleteFolder")} onClick={deleteFolder}>{t("promptSources.deleteSpaced")}</AssetButton>}>
                <p id={`${deleteDescription}-folder`}>{deletingFolder && t("assets.deleteFolderQuestion", { name: deletingFolder.name })}</p>
            </AssetDialog>

            <input ref={uploadInputRef} type="file" accept="image/*,video/*,audio/*,application/zip,.zip" multiple className="hidden" onChange={(event) => void uploadAssets(event.target.files)} />

            <AssetDialog title={t("assets.deleteAsset")} open={Boolean(deletion)} width={520} descriptionId={deleteDescription}
                onDismiss={() => { if (!savingDeletion) setDeletion(null); }}
                action={<AssetButton type="button" variant="destructive" aria-label={t("common:actions.delete")} aria-busy={savingDeletion} onClick={() => void confirmDelete()}>{savingDeletion && <LoaderCircle aria-hidden className="size-4 animate-spin" />}{t("promptSources.deleteSpaced")}</AssetButton>}>
                <p id={deleteDescription}>{deletion && t("assets.deleteAssetQuestion", { title: deletion.asset.title })}</p>
            </AssetDialog>

            <AssetDialog title={t("assets.deleteSelected")} open={batchDeletion} width={520} descriptionId={`${deleteDescription}-batch`}
                onDismiss={() => { if (!savingDeletion) setBatchDeletion(false); }}
                action={<AssetButton type="button" variant="destructive" aria-label={t("assets.deleteSelected")} aria-busy={savingDeletion} onClick={() => void confirmBatchDelete()}>{savingDeletion && <LoaderCircle aria-hidden className="size-4 animate-spin" />}{t("promptSources.deleteSpaced")}</AssetButton>}>
                <p id={`${deleteDescription}-batch`}>{t("assets.deleteSelectedQuestion", { count: selectedAssets.length })}</p>
            </AssetDialog>
        </div>
    );
}

function FolderCard({ folder, count, age, onOpen, menuItems }: {
    folder: AssetFolder;
    count: number;
    age?: string;
    onOpen: () => void;
    menuItems: ContextMenuItem[];
}) {
    return <AssetContextMenuView items={menuItems}>
        <article className="asset-folder-card">
            <div className="asset-folder-heading flex items-center gap-2">
                <button type="button" className="asset-folder-title truncate" onClick={onOpen}>{folder.name}</button>
                {menuItems.length > 0 && <ActionsMenu title={folder.name} items={menuItems} />}
            </div>
            <button type="button" className="asset-folder-card-icon" aria-label={translate("workbench:assets.openFolder", { name: folder.name })} onClick={onOpen}><Folder aria-hidden strokeWidth={1.2} /></button>
            <div className="flex flex-wrap gap-2">
                <span className="asset-tag">{translate("workbench:assets.kindFilter.folder")}</span>
                <span className="asset-tag">{translate("workbench:assets.items", { count })}{count && age ? ` · ${age}` : ""}</span>
            </div>
        </article>
    </AssetContextMenuView>;
}

function AssetCard({ asset, selecting, selected, onSelect, onOpen, menuItems }: {
    asset: Asset;
    selecting: boolean;
    selected: boolean;
    onSelect: () => void;
    onOpen: () => void;
    menuItems: ContextMenuItem[];
}) {
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const [failedCover, setFailedCover] = useState<string>();
    const cover = assetCoverUrl(asset);
    const activate = selecting ? onSelect : onOpen;
    const badge = selecting ? <button type="button" className={`asset-select-badge${selected ? " is-selected" : ""}`} aria-label={selected ? translate("workbench:assets.deselect") : translate("workbench:assets.selectAsset")} aria-pressed={selected}
        onClick={(event) => { event.stopPropagation(); onSelect(); }}>{selected && <Check aria-hidden className="size-3.5" />}</button> : null;
    return (
        <AssetContextMenuView items={menuItems}>
            <article className={`asset-card relative overflow-hidden${selected ? " is-selected" : ""}`}>
                {badge}
                {!selecting && <div className="asset-card-more-wrap"><ActionsMenu title={asset.title} items={menuItems} /></div>}
                <button type="button" aria-label={asset.title} aria-pressed={selecting ? selected : undefined} className="asset-card-cover block cursor-pointer text-left" onClick={activate}>
                    {asset.kind === "text" ? (
                        <div className="flex aspect-[4/3] items-start overflow-hidden p-4 text-left text-sm leading-6 text-stone-700 dark:text-stone-300"><span className="line-clamp-6 whitespace-pre-wrap">{asset.data.content}</span></div>
                    ) : cover && cover !== failedCover ? (
                        <img src={cover} alt={asset.title} onError={() => setFailedCover(cover)} className="aspect-[4/3] w-full object-cover" />
                    ) : (
                        <div className="flex aspect-[4/3] items-center justify-center bg-stone-100 p-5 text-center text-sm leading-6 text-stone-600 dark:bg-stone-900 dark:text-stone-300">
                            {asset.kind === "audio" ? translate("workbench:assets.audioFile") : translate("workbench:assets.noCover")}
                        </div>
                    )}
                </button>
                <button type="button" className="block w-full text-left" onClick={activate}>
                    <div className="flex items-center gap-2 px-3 py-2.5">
                        <h2 className="line-clamp-1 min-w-0 flex-1 text-sm font-semibold text-stone-950 dark:text-stone-100">{asset.title}</h2>
                        <span className="asset-tag shrink-0">{assetKindLabels[asset.kind]}</span>
                    </div>
                </button>
            </article>
        </AssetContextMenuView>
    );
}

function AssetDetailDialog({ asset, onClose, onCopy, onDownload }: { asset: Asset | null; onClose: () => void; onCopy: (asset: Asset) => void; onDownload: (asset: Asset) => void }) {
    const [originalUrl, setOriginalUrl] = useState<string>();
    const [originalError, setOriginalError] = useState(false);
    useEffect(() => {
        if (!asset || asset.kind !== "image") {
            setOriginalUrl(undefined);
            setOriginalError(false);
            return;
        }
        const controller = new AbortController();
        let active = true, url: string | undefined;
        setOriginalUrl(undefined);
        setOriginalError(false);
        readImageBlob(asset.data.storageKey, asset.data.dataUrl, { signal: controller.signal }).then((blob) => {
            if (!active) return;
            url = URL.createObjectURL(blob);
            setOriginalUrl(url);
        }).catch((error) => {
            if (active && !controller.signal.aborted) {
                console.error("[assets] read original", error);
                setOriginalError(true);
            }
        });
        return () => {
            active = false;
            controller.abort();
            if (url) URL.revokeObjectURL(url);
        };
    }, [asset]);
    const meta = !asset ? "" : asset.kind === "text"
        ? translate("workbench:assets.characters", { count: asset.data.content.length })
        : asset.kind === "audio"
            ? `${formatBytes(asset.data.bytes)} · ${asset.data.mimeType}`
            : `${asset.data.width} × ${asset.data.height} · ${formatBytes(asset.data.bytes)} · ${asset.data.mimeType}`;
    return <Dialog.Root open={Boolean(asset)} onOpenChange={(open) => { if (!open) onClose(); }}>
        <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45 duration-200 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0" />
            <Dialog.Content aria-describedby={undefined}
                className="asset-detail workbench-dialog fixed top-1/2 left-1/2 z-[1000] w-[calc(100%-24px)] max-w-[760px] -translate-x-1/2 -translate-y-1/2 rounded-lg bg-(--workbench-elevated-panel) p-5 text-(--workbench-elevated-text) outline-none duration-200 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95">
                <Dialog.Close aria-label={translate("common:actions.close")} className="absolute right-3 top-3 grid size-8 place-items-center rounded text-current/50 hover:bg-muted hover:text-current"><X aria-hidden className="size-5" /></Dialog.Close>
                {asset ? <div className="flex h-[min(520px,68vh)] flex-col gap-3">
                    <Dialog.Title className="shrink-0 pr-8 text-base font-semibold">{asset.title}</Dialog.Title>
                    <div className={`flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-stone-200 dark:border-stone-800 ${asset.kind === "text" ? "bg-background" : "bg-stone-950"}`}>
                        {asset.kind === "image" ? (
                            originalUrl ? <img src={originalUrl} alt={asset.title} className="mx-auto block max-h-full max-w-full object-contain" />
                                : originalError ? <div className="grid min-h-48 place-items-center text-sm text-stone-400">{translate("workbench:assets.originalFailed")}</div>
                                    : <Skeleton role="status" aria-label={translate("workbench:assets.originalLoading")} className="size-full rounded-none bg-white/10" />
                        ) : asset.kind === "video" ? (
                            <MediaPlayer key={asset.id} source={{ kind: "video", storageKey: asset.data.storageKey, url: asset.data.url }} className="max-h-full w-full" />
                        ) : asset.kind === "audio" ? (
                            <MediaPlayer key={asset.id} source={{ kind: "audio", storageKey: asset.data.storageKey, url: asset.data.url }} className="w-full p-3" />
                        ) : (
                            <div className="h-full w-full overflow-y-auto whitespace-pre-wrap p-4 text-sm leading-6">{asset.data.content}</div>
                        )}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <span className="asset-tag">{assetKindLabels[asset.kind]}</span>
                        <span className="text-xs text-(--asset-secondary)">{meta}</span>
                        {asset.kind === "text" ? <AssetButton type="button" size="sm" variant="outline" onClick={() => onCopy(asset)}><Copy className="size-4" />{translate("workbench:assets.copyText")}</AssetButton> : null}
                        {asset.kind !== "text" ? <AssetButton type="button" size="sm" variant="outline" onClick={() => onDownload(asset)}><Download className="size-4" />{translate("common:actions.download")}</AssetButton> : null}
                    </div>
                </div> : null}
            </Dialog.Content>
        </Dialog.Portal>
    </Dialog.Root>;
}

function folderAge(assets: Asset[], folders: AssetFolder[], folder: AssetFolder) {
    const latest = folderLatestUpdatedAt(assets, folders, folder);
    if (latest === undefined) return undefined;
    const days = Math.max(0, Math.floor((Date.now() - latest) / 86_400_000));
    return days === 0 ? translate("workbench:assets.today") : translate("workbench:assets.days", { count: days });
}

function assetSearchText(asset: Asset) {
    return [asset.title, asset.source || "", asset.note || "", asset.kind === "text" ? asset.data.content : asset.data.mimeType].join(" ").toLowerCase();
}

function folderErrorMessage(error: unknown) {
    const code = error instanceof Error ? error.message : "";
    if (code === "ASSET_FOLDER_NOT_EMPTY") return translate("workbench:assets.folderErrors.notEmpty");
    if (code === "ASSET_FOLDER_NAME_REQUIRED") return translate("workbench:assets.folderErrors.nameRequired");
    if (code === "ASSET_FOLDER_CYCLE") return translate("workbench:assets.folderErrors.cycle");
    if (code === "ASSET_FOLDER_MISSING") return translate("workbench:assets.folderErrors.missing");
    if (code === "ASSET_FOLDER_DEFAULT") return translate("workbench:assets.folderErrors.default");
    return translate("workbench:assets.folderErrors.failed");
}

function ActionsMenu({ title, items }: { title: string; items: ContextMenuItem[] }) {
    return (
        <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
                <button type="button" className="asset-card-more" aria-label={translate("workbench:assets.actionsFor", { title })}><MoreHorizontal aria-hidden className="size-4" /></button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={4} className="asset-folder-menu origin-(--radix-dropdown-menu-content-transform-origin) duration-150 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95">
                    <MenuItems items={items} />
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
    );
}

function MenuItems({ items, context }: { items: ContextMenuItem[]; context?: boolean }) {
    const Menu = context ? ContextMenu : DropdownMenu;
    return items.map((item, index) => "separator" in item
        ? <Menu.Separator key={index} className="asset-folder-menu-separator" />
        : <Menu.Item key={item.label} className={`asset-folder-menu-item${item.danger ? " asset-folder-menu-danger" : ""}`} onSelect={item.run}>{item.label}</Menu.Item>);
}

function AssetContextMenuView({ items, children }: { items: ContextMenuItem[]; children: ReactElement }) {
    return <ContextMenu.Root>
        <ContextMenu.Trigger asChild disabled={!items.length}
            onPointerDown={(event) => { if (event.pointerType !== "mouse") event.stopPropagation(); }}
            onContextMenu={(event) => event.stopPropagation()}>
            {children}
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
            <ContextMenu.Content className="asset-folder-menu origin-(--radix-context-menu-content-transform-origin) duration-150 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95" collisionPadding={8}>
                <MenuItems items={items} context />
            </ContextMenu.Content>
        </ContextMenu.Portal>
    </ContextMenu.Root>;
}
