import { feedFilters, matchesFeedFilter, type FeedFilter, type FeedItem } from "@fantasmai/contracts";
import { formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import {
    ArrowUpRight, Clapperboard, Coffee, Gamepad2, Laugh, Lightbulb, Loader2, Megaphone, Music2, Newspaper, Palette, PanelRightClose, PawPrint, Plane, RefreshCw, Shirt, Sparkles, TrendingUp, Trophy,
    UtensilsCrossed, WandSparkles, type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { useFeed } from "../feed";

/** Each type's and genre's icon and colors. The gradients are dark enough for white text on them in either theme. */
const LOOKS: Record<FeedFilter, { icon: LucideIcon; gradient: string }> = {
    news: { icon: Newspaper, gradient: "from-sky-700 to-blue-800" },
    trend: { icon: TrendingUp, gradient: "from-orange-700 to-rose-700" },
    idea: { icon: Lightbulb, gradient: "from-violet-700 to-indigo-800" },
    update: { icon: Megaphone, gradient: "from-emerald-700 to-teal-800" },
    ai: { icon: Sparkles, gradient: "from-blue-700 to-indigo-800" },
    funny: { icon: Laugh, gradient: "from-amber-700 to-orange-800" },
    beauty: { icon: Palette, gradient: "from-pink-700 to-rose-800" },
    fashion: { icon: Shirt, gradient: "from-fuchsia-700 to-purple-800" },
    food: { icon: UtensilsCrossed, gradient: "from-red-700 to-orange-800" },
    travel: { icon: Plane, gradient: "from-cyan-700 to-sky-800" },
    music: { icon: Music2, gradient: "from-purple-700 to-fuchsia-800" },
    gaming: { icon: Gamepad2, gradient: "from-indigo-700 to-violet-800" },
    animals: { icon: PawPrint, gradient: "from-green-700 to-emerald-800" },
    sports: { icon: Trophy, gradient: "from-lime-800 to-green-800" },
    drama: { icon: Clapperboard, gradient: "from-slate-700 to-rose-900" },
    lifestyle: { icon: Coffee, gradient: "from-teal-700 to-cyan-800" },
};
/** How many filters show before "more". */
const FILTERS_SHOWN = 7;

function useFilterName() {
    const { t } = useTranslation(["workbench", "common"]);
    return (value: FeedFilter) => value === "news" || value === "trend" || value === "idea" || value === "update" ? t(`cloud.shorts.feed.kinds.${value}`) : t(`common:feed.genres.${value}`);
}

/** Topics, news and ideas published by Fantasmai. A click on one that suggests a topic puts it in the studio. */
export function FeedPanel({ feed, busy, filter, onFilter, onPick, onHide }: {
    feed: ReturnType<typeof useFeed>;
    busy: boolean;
    filter: FeedFilter | undefined;
    onFilter: (filter: FeedFilter | undefined) => void;
    onPick: (topic: string) => void;
    /** Left out in the drawer, which has its own close button. */
    onHide?: () => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const items = feed.items ?? [];
    const filters = feedFilters(items);
    // A filter whose last item ended shows everything rather than nothing.
    const active = filters.some(({ value }) => value === filter) ? filter : undefined;
    const [first, ...rest] = active ? items.filter((item) => matchesFeedFilter(item, active)) : items;
    const loading = feed.status === "loading";

    // "isolate": the sticky header stays under the close button of the drawer around it.
    return <div className="isolate flex flex-col">
        <div className="sticky top-0 z-10 flex flex-col gap-3 border-b border-border bg-card/95 px-4 pt-4 pb-3 backdrop-blur-sm">
            <div className={`flex items-center gap-2.5 ${onHide ? "" : "pr-9"}`}>
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-linear-to-br from-amber-500 via-orange-500 to-rose-500 text-white shadow-sm">
                    <WandSparkles className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-semibold">{t("cloud.shorts.feed.title")}</h2>
                    {feed.unseen.size ? <p className="text-xs font-medium text-orange-700 dark:text-orange-300">{t("cloud.shorts.feed.newCount", { count: feed.unseen.size })}</p> : null}
                </div>
                <Button type="button" variant="ghost" size="icon-sm" disabled={loading} aria-label={t("cloud.shorts.feed.refresh")} title={t("cloud.shorts.feed.refresh")} onClick={() => void feed.reload()}>
                    <RefreshCw className={loading && feed.items ? "animate-spin" : undefined} aria-hidden />
                </Button>
                {onHide ? <Button type="button" variant="ghost" size="icon-sm" aria-label={t("cloud.shorts.feed.hide")} title={t("cloud.shorts.feed.hide")} onClick={onHide}>
                    <PanelRightClose aria-hidden />
                </Button> : null}
            </div>
            {filters.length > 1 ? <FilterBar filters={filters} total={items.length} active={active} onFilter={onFilter} /> : null}
        </div>

        <div className="flex flex-col gap-3 p-4">
            {feed.status === "failed" ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-xs">
                {t("cloud.shorts.feed.failed")}
                <Button type="button" variant="outline" size="sm" onClick={() => void feed.reload()}>{t("common:actions.retry")}</Button>
            </div> : null}
            {loading && !feed.items ? <p className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {t("common:status.loading")}
            </p> : null}
            {feed.items && !items.length ? <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                <Newspaper className="size-6" aria-hidden />
                {t("cloud.shorts.feed.empty")}
            </div> : null}
            {first ? <>
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.feed.hint")}</p>
                <ul className="flex flex-col gap-3">
                    <FeatureCard key={first.id} item={first} fresh={feed.unseen.has(first.id)} busy={busy} onPick={onPick} />
                    {rest.map((item) => <FeedCard key={item.id} item={item} fresh={feed.unseen.has(item.id)} busy={busy} onPick={onPick} />)}
                </ul>
            </> : null}
        </div>
    </div>;
}

function FilterBar({ filters, total, active, onFilter }: { filters: ReturnType<typeof feedFilters>; total: number; active: FeedFilter | undefined; onFilter: (filter: FeedFilter | undefined) => void }) {
    const { t } = useTranslation("workbench");
    const name = useFilterName();
    const [expanded, setExpanded] = useState(false);
    // The chosen one stays in sight, and a single hidden one isn't worth a button.
    const folds = filters.length > FILTERS_SHOWN + 1;
    const shown = !folds || expanded ? filters : filters.filter(({ value }, index) => index < FILTERS_SHOWN || value === active);
    const chip = "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";
    const off = "border-border bg-background/60 hover:bg-accent";
    return <div role="group" aria-label={t("cloud.shorts.feed.filter")} className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={!active} onClick={() => onFilter(undefined)} className={`${chip} ${active ? off : "border-transparent bg-foreground font-medium text-background"}`}>
            {t("cloud.shorts.feed.all")} <span className="tabular-nums opacity-70">{total}</span>
        </button>
        {shown.map(({ value, count }) => {
            const { icon: Icon, gradient } = LOOKS[value];
            return <button key={value} type="button" aria-pressed={value === active} onClick={() => onFilter(value === active ? undefined : value)}
                className={`${chip} ${value === active ? `border-transparent bg-linear-to-r ${gradient} font-medium text-white` : off}`}>
                <Icon className="size-3.5" aria-hidden />
                {name(value)} <span className="tabular-nums opacity-70">{count}</span>
            </button>;
        })}
        {folds ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className={`${chip} border-dashed border-border text-muted-foreground hover:bg-accent hover:text-foreground`}>
            {expanded ? t("cloud.shorts.feed.fewerFilters") : t("cloud.shorts.feed.moreFilters", { count: filters.length - shown.length })}
        </button> : null}
    </div>;
}

type CardProps = { item: FeedItem; fresh: boolean; busy: boolean; onPick: (topic: string) => void };

/** The title; for an item with a topic it is a button that covers the whole card, below the card's link. */
function CardTitle({ item, busy, onPick, className }: Omit<CardProps, "fresh"> & { className: string }) {
    const { t } = useTranslation("workbench");
    if (!item.topic) return <h3 className={className}>{item.title}</h3>;
    return <h3 className={className}>
        <button type="button" disabled={busy} onClick={() => onPick(item.topic)} aria-label={t("cloud.shorts.feed.useTitle", { title: item.title })} title={item.topic}
            className="text-left outline-none not-disabled:cursor-pointer after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
            {item.title}
        </button>
    </h3>;
}

function Meta({ item }: { item: FeedItem }) {
    const { i18n } = useTranslation();
    const name = useFilterName();
    return <>
        <span className="font-medium">{name(item.genre ?? item.kind)}</span>
        <span aria-hidden>·</span>
        {item.genre ? <><span>{name(item.kind)}</span><span aria-hidden>·</span></> : null}
        <time dateTime={item.publishedAt} className="truncate">{formatRelativeTime(i18n.language, item.publishedAt)}</time>
    </>;
}

function SourceLink({ url, className }: { url: string; className: string }) {
    const { t } = useTranslation("workbench");
    const site = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "";
    return <a href={url} target="_blank" rel="noreferrer noopener" title={site} className={`relative ml-auto inline-flex items-center gap-0.5 rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring ${className}`}>
        {t("cloud.shorts.feed.readMore")}
        <ArrowUpRight className="size-3.5" aria-hidden />
    </a>;
}

/** The newest item, as a poster in its genre's colors. */
function FeatureCard({ item, fresh, busy, onPick }: CardProps) {
    const { t } = useTranslation("workbench");
    const { icon: Icon, gradient } = LOOKS[item.genre ?? item.kind];
    return <li className={`group relative isolate flex min-h-44 flex-col justify-end gap-2 overflow-hidden rounded-xl bg-linear-to-br p-4 text-white shadow-sm transition ${gradient} ${item.topic && !busy ? "hover:shadow-md hover:brightness-110" : ""}`}>
        <Icon className="absolute -top-5 -right-5 -z-10 size-32 rotate-12 text-white/15 transition-transform duration-500 motion-safe:group-hover:scale-110" aria-hidden />
        <div className="mb-auto flex items-center gap-1.5 pb-4 text-xs text-white/90">
            <Meta item={item} />
            {fresh ? <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-[10px] leading-none font-semibold text-neutral-900">{t("cloud.shorts.feed.new")}</span> : null}
        </div>
        <CardTitle item={item} busy={busy} onPick={onPick} className="text-base leading-snug font-semibold break-words" />
        {item.summary ? <p className="line-clamp-3 text-xs leading-relaxed whitespace-pre-line break-words text-white/90">{item.summary}</p> : null}
        {item.topic || item.url ? <div className="flex items-center gap-2 pt-1 text-xs">
            {item.topic ? <span aria-hidden className={`inline-flex h-7 items-center gap-1 rounded-full bg-white px-3 font-semibold text-neutral-900 ${busy ? "opacity-60" : ""}`}>
                <WandSparkles className="size-3.5" />{t("cloud.shorts.feed.use")}
            </span> : null}
            {item.url ? <SourceLink url={item.url} className="text-white/90 hover:text-white" /> : null}
        </div> : null}
    </li>;
}

function FeedCard({ item, fresh, busy, onPick }: CardProps) {
    const { t } = useTranslation("workbench");
    const { icon: Icon, gradient } = LOOKS[item.genre ?? item.kind];
    return <li className={`group relative flex gap-3 rounded-xl border border-border bg-background/60 p-3 transition ${item.topic && !busy ? "hover:border-primary/40 hover:bg-accent/50 hover:shadow-sm" : ""}`}>
        <span className={`grid size-10 shrink-0 place-items-center rounded-lg bg-linear-to-br text-white shadow-xs transition-transform motion-safe:group-hover:scale-105 ${gradient}`}>
            <Icon className="size-5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Meta item={item} />
                {fresh ? <span className="ml-auto size-2 shrink-0 rounded-full bg-orange-500" role="img" aria-label={t("cloud.shorts.feed.new")} title={t("cloud.shorts.feed.new")} /> : null}
            </div>
            <CardTitle item={item} busy={busy} onPick={onPick} className="text-sm leading-snug font-medium break-words" />
            {item.summary ? <p className="line-clamp-2 text-xs leading-relaxed whitespace-pre-line break-words text-muted-foreground" title={item.summary}>{item.summary}</p> : null}
            {item.topic || item.url ? <div className="flex items-center gap-2 pt-0.5 text-xs">
                {item.topic ? <span aria-hidden className={busy ? "text-muted-foreground" : "font-medium text-primary"}>{t("cloud.shorts.feed.use")}</span> : null}
                {item.url ? <SourceLink url={item.url} className="text-muted-foreground hover:text-foreground" /> : null}
            </div> : null}
        </div>
    </li>;
}
