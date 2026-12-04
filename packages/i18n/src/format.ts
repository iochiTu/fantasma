/**
 * Locale-aware formatting built on Intl. Pass the active locale explicitly so the helpers
 * work the same in the browser, React Native (Hermes) and Node.
 */

export function formatNumber(locale: string, value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(locale, options).format(value);
}

export function formatDate(locale: string, value: Date | number | string, options: Intl.DateTimeFormatOptions = { dateStyle: "medium" }): string {
    return new Intl.DateTimeFormat(locale, options).format(new Date(value));
}

/** Clip and timeline durations: 5 → "0:05", 65 → "1:05", 3723 → "1:02:03". */
export function formatDuration(totalSeconds: number): string {
    const seconds = Math.max(0, Math.round(totalSeconds));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 365 * 24 * 3600],
    ["month", 30 * 24 * 3600],
    ["week", 7 * 24 * 3600],
    ["day", 24 * 3600],
    ["hour", 3600],
    ["minute", 60],
    ["second", 1],
];

/** "3 minutes ago" / "3 分钟前". Falls back to a plain date where Intl.RelativeTimeFormat is missing. */
export function formatRelativeTime(locale: string, value: Date | number | string, now: number = Date.now()): string {
    const time = new Date(value).getTime();
    if (typeof Intl.RelativeTimeFormat !== "function") return formatDate(locale, time);
    const diffSeconds = (time - now) / 1000;
    const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    for (const [unit, size] of RELATIVE_UNITS) {
        if (Math.abs(diffSeconds) >= size || unit === "second") return formatter.format(Math.round(diffSeconds / size), unit);
    }
    return formatter.format(0, "second");
}
