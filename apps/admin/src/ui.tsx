import { formatDate, formatMoney, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, download } from "./api";
import { i18n } from "./i18n";

// ── Formatting ───────────────────────────────────────────────────────────────

/** Numbers, dates and money in the portal's language (Intl, through @fantasmai/i18n). */
export function useFormat() {
    const { i18n } = useTranslation();
    const locale = i18n.language;
    return useMemo(() => ({
        n: (value: number) => formatNumber(locale, value),
        compact: (value: number) => formatNumber(locale, value, value >= 10_000 ? { notation: "compact", maximumFractionDigits: 1 } : {}),
        pct: (value: number) => formatNumber(locale, value, { style: "percent", maximumFractionDigits: 1 }),
        date: (value: string | number) => formatDate(locale, value),
        day: (value: string) => formatDate(locale, `${value}T12:00:00Z`, { month: "short", day: "numeric", timeZone: "UTC" }),
        /** An hour bucket ("2026-12-14T09"), already in the dashboard's time zone. */
        hour: (value: string) => formatDate(locale, `${value}:00:00Z`, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }),
        dateTime: (value: string | number) => formatDate(locale, value, { dateStyle: "medium", timeStyle: "short" }),
        relative: (value: string | number) => formatRelativeTime(locale, value),
        money: (amount: number, currency: string) => formatMoney(locale, amount, currency),
        /** Millionths of a US dollar (provider costs): cents once it's a dollar or more, finer below. */
        usd: (microusd: number) => formatNumber(locale, microusd / 1_000_000, {
            style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: Math.abs(microusd) >= 1_000_000 || microusd === 0 ? 2 : 4,
        }),
        seconds: (ms: number) => formatNumber(locale, ms / 1000, { maximumFractionDigits: ms < 10_000 ? 1 : 0 }),
    }), [locale]);
}

// ── Data loading ─────────────────────────────────────────────────────────────

/** Loads on mount and when deps change. While reloading, the last data stays on screen. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
    const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
    const [tick, setTick] = useState(0);
    useEffect(() => {
        let live = true;
        setState((previous) => ({ ...previous, loading: true }));
        load().then((data) => live && setState({ data, loading: false }), (error) => live && setState((previous) => ({ data: previous.data, error, loading: false })));
        return () => { live = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [...deps, tick]);
    const reload = useCallback(() => setTick((value) => value + 1), []);
    return { ...state, reload };
}

export type Page<T> = { items: T[]; nextCursor: string | null };

/** A newest-first log read a page at a time; "Show more" appends the next page. */
export function usePaged<T>(load: (cursor?: string) => Promise<Page<T>>, deps: unknown[]) {
    const [items, setItems] = useState<T[]>([]);
    const [cursor, setCursor] = useState<string | null>(null);
    const [error, setError] = useState<unknown>();
    const [loading, setLoading] = useState(true);
    const [tick, setTick] = useState(0);
    const generation = useRef(0);
    useEffect(() => {
        const mine = ++generation.current;
        setItems([]);
        setCursor(null);
        setError(undefined);
        setLoading(true);
        load().then((page) => {
            if (mine !== generation.current) return;
            setItems(page.items);
            setCursor(page.nextCursor);
            setError(undefined);
            setLoading(false);
        }, (failure) => {
            if (mine !== generation.current) return;
            setError(failure);
            setLoading(false);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [...deps, tick]);
    const more = useCallback(async () => {
        if (!cursor) return;
        const mine = generation.current;
        setLoading(true);
        try {
            const page = await load(cursor);
            if (mine !== generation.current) return;
            setError(undefined);
            setItems((previous) => [...previous, ...page.items]);
            setCursor(page.nextCursor);
        } catch (failure) {
            setError(failure);
        } finally {
            if (mine === generation.current) setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cursor, ...deps]);
    const reload = useCallback(() => setTick((value) => value + 1), []);
    return { items, error, loading, hasMore: Boolean(cursor), more, reload };
}

/** A filter kept in the address bar, so a filtered view can be shared and survives reloads. */
export function useParam(name: string, fallback = ""): [string, (value: string) => void] {
    const [params, setParams] = useSearchParams();
    const value = params.get(name) ?? fallback;
    const set = useCallback((next: string) => {
        setParams((current) => {
            const copy = new URLSearchParams(current);
            if (next && next !== fallback) copy.set(name, next);
            else copy.delete(name);
            return copy;
        }, { replace: true });
    }, [name, fallback, setParams]);
    return [value, set];
}

export const RANGE_DAYS = [1, 7, 30, 90] as const;

/** The browser's time zone: dashboards bucket days in it, and log date filters mean its days. */
export function useTimeZone() {
    return useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
}

/** The dashboard range (?days=) and the browser's time zone, which the API buckets days in. */
export function useRange() {
    const [raw, setRaw] = useParam("days", "30");
    const days = (RANGE_DAYS as readonly number[]).includes(Number(raw)) ? Number(raw) : 30;
    const timeZone = useTimeZone();
    return { days, timeZone, setDays: (value: number) => setRaw(String(value)) };
}

/** A log's date filter (?from= and ?to=, whole days in the browser's time zone), as query parameters for the API. */
export function usePeriod() {
    const [from, setFrom] = useParam("from");
    const [to, setTo] = useParam("to");
    const timeZone = useTimeZone();
    return { from, to, setFrom, setTo, params: from || to ? { from, to, tz: timeZone } : {} };
}

// ── Pieces ───────────────────────────────────────────────────────────────────

export function PageHead({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
    useEffect(() => {
        document.title = title;
    }, [title]);
    return (
        <header className="page-head">
            <div>
                <h1>{title}</h1>
                {subtitle && <p>{subtitle}</p>}
            </div>
            {children && <div className="toolbar">{children}</div>}
        </header>
    );
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
    return (
        <div className="segmented" role="group" aria-label={label}>
            {options.map((option) => (
                <button key={String(option.value)} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
            ))}
        </div>
    );
}

export function RangePicker({ days, onChange }: { days: number; onChange: (days: number) => void }) {
    const { t } = useTranslation("admin");
    const labels: Record<number, string> = { 1: t("range.today"), 7: t("range.days7"), 30: t("range.days30"), 90: t("range.days90") };
    return <Segmented label={t("range.label")} value={days} options={RANGE_DAYS.map((value) => ({ value, label: labels[value] }))} onChange={onChange} />;
}

/** From and to dates for a log; either may be left empty. */
export function DateRange({ from, to, setFrom, setTo }: Pick<ReturnType<typeof usePeriod>, "from" | "to" | "setFrom" | "setTo">) {
    const { t } = useTranslation("admin");
    return (
        <div className="toolbar" role="group" aria-label={t("filters.dates")}>
            <label className="inline-field"><span>{t("filters.from")}</span>
                <input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className="inline-field"><span>{t("filters.to")}</span>
                <input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
            </label>
        </div>
    );
}

/** Downloads the current view's rows as CSV (the API's ?format=csv, up to its row limit). */
export function ExportButton({ path, name }: { path: string; name: string }) {
    const { t } = useTranslation("admin");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const run = async () => {
        setBusy(true);
        setProblem(undefined);
        try {
            await download(`${path}${path.includes("?") ? "&" : "?"}format=csv`, `${name}-${new Date().toISOString().slice(0, 10)}.csv`);
        } catch (error) {
            setProblem(apiProblem(error));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <button type="button" onClick={() => void run()} disabled={busy} title={t("filters.exportHint")}>{busy ? t("filters.exporting") : t("filters.export")}</button>
            {problem && <span role="alert" className="note error small">{problem}</span>}
        </>
    );
}

export function Stat({ label, value, hint, title, delta }: { label: string; value: ReactNode; hint?: ReactNode; title?: string; delta?: ReactNode }) {
    return (
        <div className="card" title={title}>
            <div className="stat-label">{label}</div>
            <div className="stat-value">{value}</div>
            {delta}
            {hint && <div className="stat-hint">{hint}</div>}
        </div>
    );
}

/** The change from the period before, in words with an arrow beside them; nothing when both are zero. */
export function Delta({ current, previous }: { current: number; previous: number }) {
    const { t } = useTranslation("admin");
    const format = useFormat();
    if (!current && !previous) return null;
    const change = previous ? (current - previous) / previous : undefined;
    const text = change === undefined ? t("overview.delta.new")
        : change === 0 ? t("overview.delta.same")
            : t(change > 0 ? "overview.delta.up" : "overview.delta.down", { pct: format.pct(Math.abs(change)) });
    return (
        <div className="stat-delta">
            {change ? <span aria-hidden="true">{change > 0 ? "▲" : "▼"} </span> : null}
            {text} <span className="faint">{t("overview.delta.vs")}</span>
        </div>
    );
}

export type Tone = "good" | "warning" | "critical" | "info" | "neutral";

/** A state: always a word next to a shape, never color alone. */
export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
    return <span className={`badge ${tone}`} title={title}>{children}</span>;
}

export const STATUS_TONE: Record<string, Tone> = {
    succeeded: "good", paid: "good", active: "good", resolved: "good", live: "good",
    running: "info", scheduled: "info", queued: "neutral", pending: "neutral", open: "warning",
    failed: "critical", suspended: "critical", refunded: "warning",
    canceled: "neutral", expired: "neutral", dismissed: "neutral", deleted: "neutral",
};

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
    const { t } = useTranslation(["admin", "common"]);
    const message = error instanceof Error ? error.message : String(error);
    return (
        <div className="note error" role="alert">
            {t("common.loadFailed", { message })}{" "}
            {onRetry && <button type="button" className="link" onClick={onRetry}>{t("common:actions.retry")}</button>}
        </div>
    );
}

/** A form error from the API: field codes become sentences where the portal knows them. */
export function apiProblem(error: unknown): string {
    if (error instanceof ApiError && error.fields) {
        const code = Object.values(error.fields).flat()[0];
        if (code === "exceeds_balance" || code === "self" || code === "built_in_admin") return i18n.t(`admin:validation.${code}`);
        if (code === "END_BEFORE_START") return i18n.t("admin:validation.END_BEFORE_START");
        if (code === "unknown_provider" || code === "wrong_kind") return i18n.t(`admin:validation.${code}`);
        if ("url" in error.fields) return i18n.t("admin:validation.url");
        if (code === "too_small" || code === "invalid_type") return i18n.t("admin:validation.required");
    }
    return error instanceof Error ? error.message : String(error);
}

export function Empty({ children }: { children?: ReactNode }) {
    const { t } = useTranslation("common");
    return <div className="empty">{children ?? t("status.empty")}</div>;
}

export function ShowMore({ hasMore, loading, onMore }: { hasMore: boolean; loading: boolean; onMore: () => void }) {
    const { t } = useTranslation(["admin", "common"]);
    if (!hasMore) return null;
    return (
        <div className="table-foot">
            <button type="button" onClick={onMore} disabled={loading}>{loading ? t("common:status.loading") : t("common.showMore")}</button>
        </div>
    );
}

export function UserLink({ id, email }: { id: string; email?: string }) {
    return <Link to={`/users/${encodeURIComponent(id)}`} title={id}>{email || <code>{id.slice(0, 14)}…</code>}</Link>;
}

export function When({ value }: { value?: string }) {
    const format = useFormat();
    if (!value) return <span className="faint">—</span>;
    return <time dateTime={value} title={format.dateTime(value)} className="nowrap">{format.relative(value)}</time>;
}

export function CopyId({ value }: { value: string }) {
    const { t } = useTranslation("admin");
    const [copied, setCopied] = useState(false);
    return (
        <span className="nowrap">
            <code>{value}</code>{" "}
            <button type="button" className="link small" onClick={() => void navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
                {copied ? t("common.copied") : t("common.copyId")}
            </button>
        </span>
    );
}

/** A modal form on the native <dialog>: Escape and the Cancel button close it. */
export function Dialog({ open, title, onClose, onSubmit, submitLabel, busy, danger, wide, children }: {
    open: boolean; title: string; onClose: () => void; onSubmit: () => void | Promise<void>; submitLabel: string; busy?: boolean; danger?: boolean;
    /** For rows of several fields. */
    wide?: boolean;
    children?: ReactNode;
}) {
    const { t } = useTranslation("common");
    const titleId = useId();
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;
        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
    }, [open]);
    const submit = (event: FormEvent) => {
        event.preventDefault();
        void onSubmit();
    };
    return (
        <dialog ref={ref} onClose={onClose} aria-labelledby={titleId} className={wide ? "wide" : undefined}>
            {open && (
                <form className="dialog-body" onSubmit={submit}>
                    <h2 id={titleId}>{title}</h2>
                    {children}
                    <div className="dialog-actions">
                        <button type="button" onClick={onClose}>{t("actions.cancel")}</button>
                        <button type="submit" className={danger ? "primary danger" : "primary"} disabled={busy}>{submitLabel}</button>
                    </div>
                </form>
            )}
        </dialog>
    );
}


export function ConfirmAction({ label, detail, run, onDone, danger = true }: {
    label: string; detail: string; run: () => Promise<unknown>; onDone: () => void; danger?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    return <>
        <button type="button" className={danger ? "small danger" : "small"} disabled={busy} onClick={() => { setProblem(undefined); setOpen(true); }}>{label}</button>
        {open && <Dialog open title={label} submitLabel={label} busy={busy} danger={danger} onClose={() => setOpen(false)}
            onSubmit={async () => {
                if (busy) return;
                setBusy(true);
                try { await run(); setOpen(false); onDone(); }
                catch (error) { setProblem(apiProblem(error)); }
                finally { setBusy(false); }
            }}>
            <p>{detail}</p>
            {problem && <div role="alert" className="note error">{problem}</div>}
        </Dialog>}
    </>;
}
