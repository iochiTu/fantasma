import { FEED_KINDS, type FeedItem, type FeedKind } from "@fantasmai/contracts";
import { formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { ArrowUpRight, Lightbulb, Loader2, Megaphone, Newspaper, PanelRightClose, RefreshCw, TrendingUp, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { useFeed } from "../feed";

const KIND_ICONS: Record<FeedKind, LucideIcon> = { trend: TrendingUp, news: Newspaper, idea: Lightbulb, update: Megaphone };

/** Topics, news and ideas published by Fantasmai. A click on one that suggests a topic puts it in the studio. */
export function FeedPanel({ feed, busy, onPick, onHide }: {
    feed: ReturnType<typeof useFeed>;
    busy: boolean;
    onPick: (topic: string) => void;
    /** Left out in the drawer, which has its own close button. */
    onHide?: () => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const [kind, setKind] = useState<FeedKind>();
    const items = feed.items ?? [];
    const kinds = FEED_KINDS.filter((value) => items.some((item) => item.kind === value));
    const shown = kind && kinds.includes(kind) ? items.filter((item) => item.kind === kind) : items;
    const loading = feed.status === "loading";

    return <div className="flex flex-col gap-3 p-4">
        <div className={`flex items-center gap-2 ${onHide ? "" : "pr-9"}`}>
            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Newspaper className="size-3.5" aria-hidden />
            </span>
            <h2 className="flex-1 text-sm font-semibold">{t("cloud.shorts.feed.title")}</h2>
            <Button type="button" variant="ghost" size="icon-sm" disabled={loading} aria-label={t("cloud.shorts.feed.refresh")} title={t("cloud.shorts.feed.refresh")} onClick={() => void feed.reload()}>
                <RefreshCw className={loading && feed.items ? "animate-spin" : undefined} aria-hidden />
            </Button>
            {onHide ? <Button type="button" variant="ghost" size="icon-sm" aria-label={t("cloud.shorts.feed.hide")} title={t("cloud.shorts.feed.hide")} onClick={onHide}>
                <PanelRightClose aria-hidden />
            </Button> : null}
        </div>
        <p className="text-xs text-muted-foreground">{t("cloud.shorts.feed.hint")}</p>

        {feed.status === "failed" ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs">
            {t("cloud.shorts.feed.failed")}
            <Button type="button" variant="outline" size="sm" onClick={() => void feed.reload()}>{t("common:actions.retry")}</Button>
        </div> : null}
        {loading && !feed.items ? <p className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("common:status.loading")}
        </p> : null}
        {feed.items && !items.length ? <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">{t("cloud.shorts.feed.empty")}</p> : null}

        {kinds.length > 1 ? <div role="group" aria-label={t("cloud.shorts.feed.filter")} className="flex flex-wrap gap-1.5">
            {[undefined, ...kinds].map((value) => <button key={value ?? "all"} type="button" aria-pressed={value === kind} onClick={() => setKind(value)}
                className={`inline-flex h-7 items-center rounded-full border px-2.5 text-xs transition-colors ${value === kind ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
                {t(value ? `cloud.shorts.feed.kinds.${value}` : "common:actions.viewAll")}
            </button>)}
        </div> : null}

        {shown.length ? <ul className="flex flex-col gap-2">
            {shown.map((item) => <FeedCard key={item.id} item={item} fresh={feed.unseen.has(item.id)} busy={busy} onPick={onPick} />)}
        </ul> : null}
    </div>;
}

function FeedCard({ item, fresh, busy, onPick }: { item: FeedItem; fresh: boolean; busy: boolean; onPick: (topic: string) => void }) {
    const { t, i18n } = useTranslation("workbench");
    const Icon = KIND_ICONS[item.kind];
    return <li className={`relative flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3 transition-colors ${item.topic && !busy ? "hover:border-primary/50 hover:bg-accent/40" : ""}`}>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Icon className="size-3.5 shrink-0" aria-hidden />
            <span>{t(`cloud.shorts.feed.kinds.${item.kind}`)}</span>
            <span aria-hidden>·</span>
            <time dateTime={item.publishedAt}>{formatRelativeTime(i18n.language, item.publishedAt)}</time>
            {fresh ? <span className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[10px] leading-none font-medium text-primary-foreground">{t("cloud.shorts.feed.new")}</span> : null}
        </div>
        {/* The button covers the whole card; the link below stays above it. */}
        {item.topic ? <button type="button" disabled={busy} onClick={() => onPick(item.topic)} aria-label={t("cloud.shorts.feed.useTitle", { title: item.title })}
            className="text-left text-sm font-medium break-words outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring">
            {item.title}
        </button> : <h3 className="text-sm font-medium break-words">{item.title}</h3>}
        {item.summary ? <p className="text-xs whitespace-pre-line break-words text-muted-foreground">{item.summary}</p> : null}
        {item.topic || item.url ? <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {item.topic ? <span aria-hidden className={busy ? "text-muted-foreground" : "font-medium text-primary"}>{t("cloud.shorts.feed.use")}</span> : null}
            {item.url ? <a href={item.url} target="_blank" rel="noreferrer noopener" className="relative inline-flex items-center gap-0.5 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                {t("cloud.shorts.feed.readMore")}
                <ArrowUpRight className="size-3.5" aria-hidden />
            </a> : null}
        </div> : null}
    </li>;
}
