import type { AspectRatio } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { modelOptionLabel, useConfigStore } from "@workbench/stores/use-config-store";
import { Calendar, Copy, Download, ExternalLink, FileArchive, Loader2, Send, Share2, Sparkles, Subtitles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { copyText } from "../../clipboard";
import { formatModelPrices } from "../../model-settings";
import { isShortsOwnKey, problemMessage } from "../pipeline";
import {
    PLATFORM_PRESETS, buildPublishBundle, buildReleaseScheduleIcs, canNativeShareFiles, draftPublishCopy, formatPublishText, formatSrt, resolveShortTextModel, safeSlug,
    sendToPlatformDraft, shareRenderedVideo, triggerBlobDownload, type PublishItem, type PublishVideo,
} from "../publish";
import { useSocial } from "../../social";
import { PostDialog } from "./post-dialog";
import { PUBLISH_PLATFORMS, type PublishPlatform, type ShortPublishDraft } from "../store";

const CADENCE_DAYS = [1, 2, 7] as const;

function tomorrowDateInput(): string {
    const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
const PLATFORM_LABELS: Record<PublishPlatform, string> = {
    tiktok: "TikTok",
    youtube: "YouTube",
    instagram: "Instagram",
    x: "X",
};

/** The posting tools for one item: its text, sending it to a platform, a .zip of finished videos and reminders to post. Nothing is posted unless the user does it: on the platform, or with Post in post-dialog.tsx. */
export function PublishKit({ item, items, schedule, textModelId, bundle, copyTitle, scheduleHint, onDraft, onExported, onExportingChange }: {
    item: PublishItem;
    /** Whose videos the .zip may hold. */
    items: PublishItem[];
    /** What to be reminded of, in order. */
    schedule: { item: PublishItem; label: string }[];
    /** The user's own text model to use, in own-key mode. */
    textModelId?: string;
    bundle: { app: string; idKey: string };
    copyTitle: string;
    scheduleHint: string;
    onDraft: (id: string, fields: Partial<ShortPublishDraft>) => void;
    onExported?: (ids: string[]) => Promise<void>;
    onExportingChange: (exporting: boolean) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const config = useConfigStore((state) => state.config);
    const ownKey = isShortsOwnKey();
    // Posting from here, where the operator has set it up; else the upload page, below.
    const social = useSocial(!ownKey), direct = social?.platforms.find((platform) => platform === item.draft.platform), [posting, setPosting] = useState(false);
    const { hostedText, textModel } = resolveShortTextModel(config, ownKey, textModelId);

    const { draft } = item;
    const preset = PLATFORM_PRESETS[draft.platform];
    const aiNotice = t("cloud.shorts.batch.aiDisclosureText");
    const postText = formatPublishText(draft, aiNotice);
    const currentCaptions = useMemo(() => item.captions(), [item]);
    const currentVideo = item.videos.find((video) => preset.aspects.includes(video.aspectRatio)) ?? item.videos[0];
    const nameOf = ({ name }: PublishItem) => name || t("cloud.shorts.defaultTitle");

    const available = useMemo(() => {
        const list: { key: string; item: PublishItem; video: PublishVideo }[] = [];
        for (const entry of items) {
            const seen = new Set<AspectRatio>();
            for (const video of entry.videos) {
                if (seen.has(video.aspectRatio)) continue;
                seen.add(video.aspectRatio);
                list.push({ key: `${entry.id}:${video.id}`, item: entry, video });
            }
        }
        return list;
    }, [items]);

    const [selectedKeys, setSelectedKeys] = useState<string[]>(() => available.map((entry) => entry.key));
    const [startDate, setStartDate] = useState<string>(tomorrowDateInput);
    const [postTime, setPostTime] = useState("19:00");
    const [cadenceDays, setCadenceDays] = useState<number>(1);
    const [drafting, setDrafting] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);

    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => { onExportingChange(exporting); }, [exporting, onExportingChange]);

    const updateDraft = (fields: Partial<ShortPublishDraft>) => onDraft(item.id, fields);

    async function runDraftCopy() {
        if (!textModel || drafting || exporting) return;
        const task = new AbortController();
        controller.current = task;
        setDrafting(true);
        setError("");
        try {
            const generated = await draftPublishCopy(item, draft.platform, textModel, task.signal);
            if (task.signal.aborted) return;
            if (!generated) {
                setError(t("cloud.shorts.batch.invalidCopy"));
                return;
            }
            updateDraft(generated);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setDrafting(false);
        }
    }

    async function downloadBundle() {
        const chosen = available.filter((entry) => selectedKeys.includes(entry.key));
        if (!chosen.length || exporting) return;
        const task = new AbortController();
        controller.current = task;
        setExporting(true);
        setError("");
        try {
            const zip = await buildPublishBundle(chosen, aiNotice, bundle, task.signal);
            triggerBlobDownload(zip, "fantasmai-publish-bundle.zip");
            await onExported?.([...new Set(chosen.map((entry) => entry.item.id))]);
            toast.success(t("cloud.shorts.batch.bundleReady", { count: chosen.length }), workbenchMessageOptions.success);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("common:status.error")));
        } finally {
            controller.current = null;
            setExporting(false);
        }
    }

    // Closing the share sheet isn't a failure.
    const shareFailed = (cause: unknown) => {
        if (!(cause instanceof DOMException && cause.name === "AbortError")) toast.error(problemMessage(cause, t("common:status.error")), workbenchMessageOptions.error);
    };

    const toggleKey = (key: string) => {
        setSelectedKeys((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
    };
    const chosenCount = available.filter((entry) => selectedKeys.includes(entry.key)).length;
    const scheduleItems = useMemo(() => {
        const [yearStr, monthStr, dayStr] = startDate.split("-");
        const [hourStr, minStr] = postTime.split(":");
        const year = Number(yearStr) || new Date().getFullYear();
        const month = (Number(monthStr) || 1) - 1;
        const day = Number(dayStr) || 1;
        const hour = Number(hourStr) || 19;
        const minute = Number(minStr) || 0;
        return schedule.map((entry, idx) => {
            const startAt = new Date(year, month, day + idx * cadenceDays, hour, minute, 0, 0);
            const copy = formatPublishText(entry.item.draft, aiNotice);
            return {
                id: entry.item.id,
                startAt,
                title: `[${PLATFORM_LABELS[draft.platform]}] ${entry.label}`,
                description: [copy, preset.uploadUrl].filter(Boolean).join("\n\n"),
            };
        });
    }, [schedule, startDate, postTime, cadenceDays, draft.platform, aiNotice, preset.uploadUrl]);

    function downloadSchedule() {
        const ics = buildReleaseScheduleIcs(scheduleItems);
        triggerBlobDownload(new Blob([ics], { type: "text/calendar;charset=utf-8" }), "fantasmai-release-schedule.ics");
        toast.success(t("cloud.shorts.batch.calendarReady"), workbenchMessageOptions.success);
    }

    const chipClass = (selected: boolean) =>
        `inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    return <div className="flex min-w-0 flex-col gap-4">
        {direct && currentVideo ? <PostDialog key={`${item.id} ${direct}`} platform={direct} item={item} video={currentVideo} connected={social?.accounts.find(({ platform }) => platform === direct)?.connectedAt} open={posting} onClose={() => setPosting(false)} /> : null}
        <section className="space-y-3 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">{copyTitle}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                    {PUBLISH_PLATFORMS.map((platform) => (
                        <button key={platform} type="button" disabled={drafting || exporting} aria-pressed={draft.platform === platform}
                            onClick={() => updateDraft({ platform })} className={chipClass(draft.platform === platform)}>
                            {PLATFORM_LABELS[platform]}
                        </button>
                    ))}
                </div>
            </div>
            <p className="text-xs text-muted-foreground">
                {t("cloud.shorts.batch.recommendedAspects", { aspects: preset.aspects.join(" / ") })}
                {" · "}
                {hostedText
                    ? [hostedText.displayName, ...formatModelPrices(hostedText, i18n.language)].join(" · ")
                    : textModel ? modelOptionLabel(config, textModel) : t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")}
            </p>
            <div className="flex flex-wrap gap-2">
                {drafting ? (
                    <Button type="button" size="xs" variant="outline" onClick={() => controller.current?.abort()}>
                        <Loader2 className="animate-spin" aria-hidden />{t("common:actions.cancel")}
                    </Button>
                ) : (
                    <Button type="button" size="xs" variant="secondary" disabled={!textModel || exporting} onClick={() => void runDraftCopy()}>
                        <Sparkles aria-hidden />{t("cloud.shorts.batch.draftCopy")}
                    </Button>
                )}
                <Button type="button" size="xs" variant="outline" disabled={!postText} onClick={() => {
                    void copyText(postText).then((ok) => { if (ok) toast.success(t("workbench:markdown.copied"), workbenchMessageOptions.success); });
                }}>
                    <Copy aria-hidden />{t("cloud.shorts.batch.copyPost")}
                </Button>
                {currentCaptions.length > 0 && (
                    <Button type="button" size="xs" variant="outline"
                        onClick={() => triggerBlobDownload(new Blob([formatSrt(currentCaptions)], { type: "application/x-subrip" }), `${safeSlug(item.name)}.srt`)}>
                        <Subtitles aria-hidden />{t("cloud.shorts.batch.downloadSrt")}
                    </Button>
                )}
                {canNativeShareFiles() && currentVideo && (
                    <Button type="button" size="xs" variant="outline" onClick={() => void shareRenderedVideo(item, currentVideo, postText).catch(shareFailed)}>
                        <Share2 aria-hidden />{t("cloud.shorts.batch.shareVideo")}
                    </Button>
                )}
                {currentVideo && direct && (
                    <Button type="button" size="xs" disabled={exporting} onClick={() => setPosting(true)}>
                        <Send aria-hidden />{t("cloud.social.open", { platform: PLATFORM_LABELS[direct] })}
                    </Button>
                )}
                {currentVideo && (
                    <Button type="button" size="xs" variant="secondary" disabled={exporting} onClick={() => {
                        void sendToPlatformDraft(item, currentVideo, draft.platform, postText).then(
                            (outcome) => {
                                if (outcome === "notCopied") return;
                                toast.success(t(outcome === "shared" ? "cloud.shorts.batch.postSharedToast" : "cloud.shorts.batch.postOpenedToast", { platform: PLATFORM_LABELS[draft.platform] }), workbenchMessageOptions.success);
                            },
                            shareFailed,
                        );
                    }}>
                        <ExternalLink aria-hidden />{direct ? t("cloud.social.yourself") : t("cloud.shorts.batch.postToPlatform", { platform: PLATFORM_LABELS[draft.platform] })}
                    </Button>
                )}
                <a href={preset.uploadUrl} target="_blank" rel="noopener noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-accent">
                    <ExternalLink className="size-3" aria-hidden />
                    {t("cloud.shorts.batch.openPlatform", { platform: PLATFORM_LABELS[draft.platform] })}
                </a>
            </div>
            <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("cloud.shorts.batch.fieldTitle")}</span>
                <Input maxLength={100} disabled={drafting || exporting} value={draft.title}
                    onChange={(event) => updateDraft({ title: event.target.value })} className="h-8 text-xs md:text-xs" />
            </label>
            <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("cloud.shorts.batch.fieldDescription")}</span>
                <Textarea rows={2} maxLength={500} disabled={drafting || exporting} value={draft.description}
                    onChange={(event) => updateDraft({ description: event.target.value })} className="min-h-14 text-xs md:text-xs" />
            </label>
            <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("cloud.shorts.batch.fieldHashtags")}</span>
                <Input maxLength={200} disabled={drafting || exporting} value={draft.hashtags}
                    onChange={(event) => updateDraft({ hashtags: event.target.value })} className="h-8 text-xs md:text-xs" />
            </label>
            <div className="flex items-center justify-between gap-3">
                <Label htmlFor="publish-ai-disclosure" className="text-xs font-normal text-muted-foreground">
                    {t("cloud.shorts.batch.discloseAi")}
                </Label>
                <Switch id="publish-ai-disclosure" checked={draft.discloseAi} disabled={exporting}
                    onCheckedChange={(discloseAi) => updateDraft({ discloseAi })} />
            </div>
        </section>

        <section className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">{t("cloud.shorts.batch.bundleTitle")}</span>
                <div className="flex items-center gap-2">
                    <Button type="button" size="xs" variant="ghost" disabled={exporting || !available.length}
                        onClick={() => setSelectedKeys(available.filter((entry) => preset.aspects.includes(entry.video.aspectRatio)).map((entry) => entry.key))}>
                        {t("cloud.shorts.batch.matchPlatform", { platform: PLATFORM_LABELS[draft.platform] })}
                    </Button>
                    <Button type="button" size="xs" variant="ghost" disabled={exporting || !available.length}
                        onClick={() => setSelectedKeys(available.map((entry) => entry.key))}>
                        {t("cloud.shorts.batch.selectAll")}
                    </Button>
                </div>
            </div>
            {!available.length ? (
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.batch.noRenders")}</p>
            ) : (
                <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {available.map(({ key, item: entry, video }) => {
                        const checked = selectedKeys.includes(key);
                        return <li key={key} className="flex items-center gap-2.5 rounded-md border border-border px-2.5 py-2 text-xs">
                            <input type="checkbox" checked={checked} disabled={exporting}
                                aria-label={`${nameOf(entry)} ${video.aspectRatio}`}
                                onChange={() => toggleKey(key)} className="accent-primary" />
                            <span className="min-w-0 flex-1 truncate font-medium">{nameOf(entry)}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                                {video.aspectRatio} · {video.resolution} · {video.locale ?? entry.locale} · {formatDuration(video.durationSec)}
                            </span>
                        </li>;
                    })}
                </ul>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.batch.bundleHint")}</p>
                <Button type="button" size="sm" disabled={exporting || !chosenCount} onClick={() => void downloadBundle()}>
                    {exporting ? <Loader2 className="animate-spin" aria-hidden /> : <FileArchive aria-hidden />}
                    <Download className="sr-only" aria-hidden />
                    {t("cloud.shorts.batch.downloadBundle", { count: chosenCount })}
                </Button>
            </div>
        </section>

        <section className="space-y-2.5 rounded-lg border border-border p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <p className="font-semibold">{t("cloud.shorts.batch.scheduleTitle")}</p>
                    <p className="text-muted-foreground">{scheduleHint}</p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={!scheduleItems.length} onClick={downloadSchedule}>
                    <Calendar className="size-3.5" aria-hidden />
                    {t("cloud.shorts.batch.downloadCalendar")}
                </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex flex-col gap-1">
                    <span className="text-muted-foreground">{t("cloud.shorts.batch.startDate")}</span>
                    <Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} className="h-8 text-xs md:text-xs" />
                </label>
                <label className="flex flex-col gap-1">
                    <span className="text-muted-foreground">{t("cloud.shorts.batch.postTime")}</span>
                    <Input type="time" value={postTime} onChange={(event) => setPostTime(event.target.value)} className="h-8 text-xs md:text-xs" />
                </label>
                <div className="flex flex-col gap-1">
                    <span className="text-muted-foreground">{t("cloud.shorts.batch.cadenceLabel")}</span>
                    <div className="flex flex-wrap gap-1">
                        {CADENCE_DAYS.map((days) => (
                            <button key={days} type="button" aria-pressed={cadenceDays === days} onClick={() => setCadenceDays(days)}
                                className={chipClass(cadenceDays === days)}>
                                {t(`cloud.shorts.batch.cadence_${days}`)}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
            <ul className="space-y-1 text-muted-foreground">
                {scheduleItems.slice(0, 5).map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2 truncate">
                        <span className="truncate font-medium text-foreground">{entry.title}</span>
                        <span className="shrink-0 tabular-nums">{entry.startAt.toLocaleString(i18n.language, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                    </li>
                ))}
            </ul>
        </section>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>;
}
