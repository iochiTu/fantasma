import { assetListSchema, storyListResponseSchema, type Asset, type StorySummary } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { Dialog } from "radix-ui";
import { AudioLines, Check, Clapperboard, ImageIcon, Loader2, Video, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { cloudJson } from "../api";
import { copyFile, copyStory } from "./import";
import { readStories } from "./local-store";
import { problemText } from "./storyboard";

type Tab = "stories" | "files";

/**
 * "From your phone and assistants": the stories and Library files the account keeps on the server (made in the phone app,
 * or by an agent), each copied into this browser on request. Copies are the browser's own; nothing syncs back.
 */
export function PhoneImportDialog({ open, onOpenChange, onOpenStory }: { open: boolean; onOpenChange: (open: boolean) => void; onOpenStory: (id: string) => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [tab, setTab] = useState<Tab>("stories");
    const [busy, setBusy] = useState(false);
    return <Dialog.Root open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
        <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] flex max-h-[min(640px,calc(100vh-32px))] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
                <header className="flex items-start justify-between gap-3">
                    <div className="flex flex-col gap-1">
                        <Dialog.Title className="text-base font-semibold">{t("cloud.stories.phone.title")}</Dialog.Title>
                        <Dialog.Description className="text-sm text-muted-foreground">{t("cloud.stories.phone.intro")}</Dialog.Description>
                    </div>
                    <Dialog.Close asChild>
                        <Button type="button" size="icon-sm" variant="ghost" disabled={busy} aria-label={t("common:actions.close")}><X className="size-4" aria-hidden /></Button>
                    </Dialog.Close>
                </header>
                <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
                    <TabsList>
                        <TabsTrigger value="stories" disabled={busy}>{t("cloud.stories.phone.stories")}</TabsTrigger>
                        <TabsTrigger value="files" disabled={busy}>{t("cloud.stories.phone.files")}</TabsTrigger>
                    </TabsList>
                </Tabs>
                <div className="min-h-0 flex-1 overflow-y-auto">
                    {open && tab === "stories" ? <PhoneStories onBusy={setBusy} onOpenStory={(id) => { onOpenChange(false); onOpenStory(id); }} /> : null}
                    {open && tab === "files" ? <PhoneFiles /> : null}
                </div>
            </Dialog.Content>
        </Dialog.Portal>
    </Dialog.Root>;
}

function PhoneStories({ onBusy, onOpenStory }: { onBusy: (busy: boolean) => void; onOpenStory: (id: string) => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [stories, setStories] = useState<StorySummary[]>();
    const [error, setError] = useState<unknown>();
    const [copied, setCopied] = useState<ReadonlySet<string>>(new Set());
    const [copying, setCopying] = useState<{ id: string; done: number; total: number }>();
    const abort = useRef<AbortController | null>(null);
    const load = useCallback(() => {
        setError(undefined);
        cloudJson("/v1/stories?limit=100", storyListResponseSchema).then(({ stories: next }) => setStories(next), setError);
        void readStories().then((docs) => setCopied(new Set(docs.flatMap((doc) => (doc.importedFrom ? [doc.importedFrom] : [])))), () => undefined);
    }, []);
    useEffect(load, [load]);
    useEffect(() => () => abort.current?.abort(), []);

    const copy = async (story: StorySummary) => {
        const controller = new AbortController();
        abort.current = controller;
        onBusy(true);
        setCopying({ id: story.id, done: 0, total: 0 });
        try {
            const { id, skipped } = await copyStory(story.id, { signal: controller.signal, onProgress: (done, total) => setCopying({ id: story.id, done, total }) });
            setCopied((current) => new Set([...current, story.id]));
            toast.success(t("cloud.stories.phone.storyCopied", { title: story.title || story.idea }), {
                ...workbenchMessageOptions.success,
                ...(skipped ? { description: t("cloud.stories.phone.skipped", { count: skipped }) } : {}),
                action: { label: t("cloud.stories.phone.open"), onClick: () => onOpenStory(id) },
            });
        } catch (failure) {
            if (!controller.signal.aborted) toast.error(problemText(failure, t("cloud.stories.phone.copyFailed")), workbenchMessageOptions.error);
        } finally {
            if (abort.current === controller) abort.current = null;
            setCopying(undefined);
            onBusy(false);
        }
    };

    if (error && !stories) return <Problem error={error} onRetry={load} />;
    if (!stories) return <Loading />;
    if (!stories.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t("cloud.stories.phone.noStories")}</p>;
    return <ul className="flex flex-col gap-2">
        {stories.map((story) => {
            const mine = copying?.id === story.id;
            return <li key={story.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
                {story.coverUrl ? <img src={story.coverUrl} alt="" className="size-12 shrink-0 rounded-md bg-muted object-cover" draggable={false} />
                    : <Clapperboard className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{story.title || story.idea}</span>
                    <span className="text-xs text-muted-foreground">{t("cloud.stories.shots", { count: story.shotCount })}</span>
                </span>
                {mine ? <span className="flex items-center gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        {copying.total ? t("cloud.stories.phone.copying", { done: formatNumber(i18n.language, copying.done), total: formatNumber(i18n.language, copying.total) }) : t("cloud.stories.phone.starting")}
                    </span>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={t("common:actions.cancel")} onClick={() => abort.current?.abort()}><X className="size-4" aria-hidden /></Button>
                </span>
                    : <Button type="button" size="sm" variant={copied.has(story.id) ? "ghost" : "outline"} disabled={Boolean(copying)} onClick={() => void copy(story)}>
                        {copied.has(story.id) ? <><Check aria-hidden />{t("cloud.stories.phone.copyAgain")}</> : t("cloud.stories.phone.copy")}
                    </Button>}
            </li>;
        })}
    </ul>;
}

function PhoneFiles() {
    const { t } = useTranslation(["workbench", "common"]);
    const [assets, setAssets] = useState<Asset[]>();
    const [cursor, setCursor] = useState<string | null>(null);
    const [error, setError] = useState<unknown>();
    const [loading, setLoading] = useState(false);
    const [copying, setCopying] = useState<ReadonlySet<string>>(new Set());
    // Files copied before carry the phone file's id, so they show as copied.
    const library = useAssetStore((state) => state.assets);
    const copied = useMemo(() => new Set(library.flatMap((asset) => (typeof asset.metadata?.serverAssetId === "string" ? [asset.metadata.serverAssetId] : []))), [library]);
    const load = useCallback((after: string | null) => {
        setError(undefined);
        setLoading(true);
        cloudJson(`/v1/assets?limit=30${after ? `&cursor=${encodeURIComponent(after)}` : ""}`, assetListSchema)
            .then((page) => {
                setAssets((current) => [...(after ? current ?? [] : []), ...page.assets]);
                setCursor(page.nextCursor);
            }, setError)
            .finally(() => setLoading(false));
    }, []);
    useEffect(() => load(null), [load]);

    const copy = async (asset: Asset) => {
        setCopying((current) => new Set([...current, asset.id]));
        try {
            await copyFile(asset);
            toast.success(t("cloud.stories.phone.fileCopied"), workbenchMessageOptions.success);
        } catch (failure) {
            toast.error(problemText(failure, t("cloud.stories.phone.copyFailed")), workbenchMessageOptions.error);
        } finally {
            setCopying((current) => new Set([...current].filter((id) => id !== asset.id)));
        }
    };

    if (error && !assets) return <Problem error={error} onRetry={() => load(null)} />;
    if (!assets) return <Loading />;
    if (!assets.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t("cloud.stories.phone.noFiles")}</p>;
    return <div className="flex flex-col gap-3">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {assets.map((asset) => {
                const done = copied.has(asset.id);
                const Icon = asset.kind === "video" ? Video : asset.kind === "audio" ? AudioLines : ImageIcon;
                return <li key={asset.id} className="flex flex-col gap-1.5 rounded-lg border border-border p-2">
                    <span className="relative flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
                        {asset.thumbnailUrl || asset.kind === "image" ? <img src={asset.thumbnailUrl ?? asset.url} alt="" className="size-full object-cover" draggable={false} />
                            : <Icon className="size-5" aria-hidden />}
                    </span>
                    <span className="truncate text-xs text-muted-foreground" title={asset.prompt}>{asset.prompt || t(`assetSources.untitled.${asset.kind}`)}</span>
                    <Button type="button" size="sm" variant={done ? "ghost" : "outline"} disabled={done || copying.has(asset.id)} onClick={() => void copy(asset)}>
                        {copying.has(asset.id) ? <Loader2 className="animate-spin" aria-hidden /> : done ? <Check aria-hidden /> : null}
                        {done ? t("cloud.stories.phone.copied") : t("cloud.stories.phone.copy")}
                    </Button>
                </li>;
            })}
        </ul>
        {cursor ? <Button type="button" variant="ghost" disabled={loading} onClick={() => load(cursor)}>
            {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}{t("cloud.stories.phone.more")}
        </Button> : null}
    </div>;
}

function Loading() {
    const { t } = useTranslation(["common"]);
    return <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{t("common:status.loading")}</div>;
}

function Problem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    return <div className="flex flex-col items-start gap-3 py-4">
        <p className="text-sm text-destructive">{problemText(error, t("cloud.stories.phone.loadFailed"))}</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>{t("common:actions.retry")}</Button>
    </div>;
}
