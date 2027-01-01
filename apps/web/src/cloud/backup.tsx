import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { ChevronDown, Download, HardDrive, LoaderCircle, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { exportCanvasProjects } from "@workbench/lib/canvas/canvas-export";
import { importProjectArchive } from "@workbench/lib/canvas/work-archive";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import { exportAssets, importAssetPackage } from "@workbench/pages/assets/asset-transfer";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { packEverything, restoreEverything } from "./backup-all";
import { useBrowserStorage } from "./storage";
import { exportStories, restoreStories } from "./stories/backup";

type Busy = "everything" | "canvases" | "library" | "stories" | "restore";

/** Today's date for a backup's file name (the file system's order, not the user's locale). */
const stamp = () => new Date().toISOString().slice(0, 10);

/**
 * Work made in the editors lives only in this browser, so the account menu and the Projects page offer backups: everything in one
 * file (`backup-all.ts`), or only a part: canvases and the Library in upstream's own formats (the same files the Canvases and Assets
 * pages export and import), stories in their own (`stories/backup.ts`, with the files they use). Any of them restores here.
 */
export function BackupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const storage = useBrowserStorage(open);
    const [busy, setBusy] = useState<Busy>();
    const file = useRef<HTMLInputElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const returnFocus = useRef<HTMLElement | null>(null);
    const manageStorage = useRef(false);

    async function run(kind: Busy, work: (signal: AbortSignal) => Promise<string | void>) {
        setBusy(kind);
        try {
            const done = await work(new AbortController().signal);
            if (done) toast.success(done, workbenchMessageOptions.success);
        } catch (error) {
            console.error(`[cloud] backup ${kind} failed`, error);
            toast.error(kind === "restore" ? t("cloud.backup.restoreFailed") : t("cloud.backup.exportFailed"), workbenchMessageOptions.error);
        } finally {
            setBusy(undefined);
        }
    }

    const exportEverything = () => run("everything", async (signal) => {
        const { zip, missing } = await packEverything(signal), url = URL.createObjectURL(zip);
        Object.assign(document.createElement("a"), { href: url, download: `fantasmai-backup-${stamp()}.zip` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
        if (missing) toast.warning(t("cloud.backup.missing", { count: missing }), workbenchMessageOptions.info);
        else return t("cloud.backup.saved");
    });
    const exportCanvases = () => run("canvases", async (signal) => {
        await exportCanvasProjects(useCanvasStore.getState().projects, `fantasmai-canvases-${stamp()}`, signal);
    });
    const exportLibrary = () => run("library", async (signal) => {
        const { assets, folders } = useAssetStore.getState();
        await exportAssets(assets, `fantasmai-library-${stamp()}.zip`, signal, folders);
    });
    const exportStoryBackup = () => run("stories", async (signal) => {
        await exportStories(`fantasmai-stories-${stamp()}.zip`, signal);
    });
    const restore = (picked: File) => run("restore", async (signal) => {
        const all = await restoreEverything(picked, signal);
        if (all) {
            if (all.lost) toast.warning(t("cloud.backup.lost", { count: all.lost }), workbenchMessageOptions.info);
            return all.projects || all.files ? t("cloud.backup.restoredAll", { projects: t("cloud.backup.countProjects", { count: all.projects }), files: t("cloud.backup.countFiles", { count: all.files }) }) : t("cloud.backup.nothingMissing");
        }
        // A Library package names its files in assets.json, a stories backup in stories.json; anything else must be a canvas archive.
        const count = await importAssetPackage(picked, signal).catch(() => null);
        if (count !== null) return t("cloud.backup.restoredFiles", { count });
        const stories = await restoreStories(picked, signal);
        if (stories !== null) return t("cloud.backup.restoredStories", { count: stories });
        const ids = await importProjectArchive(picked, signal);
        return t("cloud.backup.restoredCanvases", { count: ids.length });
    });

    const usage = storage.usedBytes !== undefined && storage.quotaBytes
        ? t("cloud.backup.usage", { used: formatStorageBytes(storage.usedBytes), quota: formatStorageBytes(storage.quotaBytes) })
        : undefined;
    const spinner = (kind: Busy) => busy === kind ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : null;
    return <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
        <DialogContent className="workbench-dialog max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] p-4 sm:max-w-md sm:p-6 [&>button]:top-2 [&>button]:right-2 [&>button]:size-11"
            onOpenAutoFocus={(event) => {
                event.preventDefault();
                returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                heading.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
                event.preventDefault();
                returnFocus.current?.focus({ preventScroll: true });
                returnFocus.current = null;
                if (manageStorage.current) useConfigStore.getState().openConfigDialog(false, "builtin:local-storage");
                manageStorage.current = false;
            }}>
            <DialogHeader>
                <DialogTitle ref={heading} tabIndex={-1} className="outline-none">{t("cloud.backup.title")}</DialogTitle>
            </DialogHeader>
            <div className="min-h-0 min-w-0 space-y-5 overflow-y-auto overscroll-contain px-1 pb-1 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal">
                <DialogDescription>{t("cloud.backup.intro")}</DialogDescription>
                <section className="space-y-1.5 rounded-lg border border-border p-3 text-sm" aria-label={t("cloud.backup.storageTitle")}>
                    <p className="flex items-center gap-2 font-medium"><HardDrive className="size-4 text-muted-foreground" aria-hidden />{t("cloud.backup.storageTitle")}</p>
                    {usage ? <p className="text-muted-foreground">{usage}</p> : null}
                    <p className={storage.persisted === false ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}>
                        {storage.persisted ? t("cloud.backup.persisted") : t("cloud.backup.notPersisted")}
                    </p>
                    <Button type="button" variant="link" className="px-0" disabled={Boolean(busy)} onClick={() => { manageStorage.current = true; onOpenChange(false); }}>
                        {t("cloud.account.manageStorage")}
                    </Button>
                </section>
                <section className="space-y-2" aria-label={t("cloud.backup.exportTitle")}>
                    <h3 className="text-sm font-medium">{t("cloud.backup.exportTitle")}</h3>
                    <Button type="button" disabled={Boolean(busy)} onClick={() => void exportEverything()}>
                        {spinner("everything") ?? <Download className="size-4" aria-hidden />}{t(busy === "everything" ? "cloud.backup.packing" : "cloud.backup.exportEverything")}
                    </Button>
                    <p className="text-xs text-muted-foreground">{t("cloud.backup.everythingHint")}</p>
                    <details className="group space-y-2">
                        <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
                            {t("cloud.backup.onlyPart")}<ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
                        </summary>
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void exportCanvases()}>
                                {spinner("canvases") ?? <Download className="size-4" aria-hidden />}{t("cloud.backup.exportCanvases")}
                            </Button>
                            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void exportLibrary()}>
                                {spinner("library") ?? <Download className="size-4" aria-hidden />}{t("cloud.backup.exportLibrary")}
                            </Button>
                            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void exportStoryBackup()}>
                                {spinner("stories") ?? <Download className="size-4" aria-hidden />}{t("cloud.backup.exportStories")}
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">{t("cloud.backup.exportHint")}</p>
                    </details>
                </section>
                <section className="space-y-2" aria-label={t("cloud.backup.restoreTitle")}>
                    <h3 className="text-sm font-medium">{t("cloud.backup.restoreTitle")}</h3>
                    <input ref={file} type="file" accept=".zip,application/zip" className="hidden" onChange={(event) => {
                        const picked = event.target.files?.[0];
                        event.target.value = "";
                        if (picked) void restore(picked);
                    }} />
                    <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => file.current?.click()}>
                        {spinner("restore") ?? <Upload className="size-4" aria-hidden />}{busy === "restore" ? t("cloud.backup.restoring") : t("cloud.backup.restore")}
                    </Button>
                    <p className="text-xs text-muted-foreground">{t("cloud.backup.restoreHint")}</p>
                </section>
            </div>
        </DialogContent>
    </Dialog>;
}
