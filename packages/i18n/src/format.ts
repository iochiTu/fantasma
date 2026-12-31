/**
 * Locale-aware formatting built on Intl. Pass the active locale explicitly so the helpers
 * work the same in the browser, React Native (Hermes) and Node.
 */

/** Chinese tags without a script, and the same tag with it. */
const CHINESE_SCRIPTS: Readonly<Record<string, string>> = {
    "zh-CN": "zh-Hans-CN", "zh-SG": "zh-Hans-SG", "zh-TW": "zh-Hant-TW", "zh-HK": "zh-Hant-HK", "zh-MO": "zh-Hant-MO",
};
const intlLocales = new Map<string, string>();

/**
 * The tag to hand to Intl for a locale. Hermes on Android knows Chinese only with its script ("zh-Hans-CN") and
 * silently formats "zh-CN" in English, so a Chinese tag the runtime doesn't support gets its script added.
 */
export function intlLocale(locale: string): string {
    let tag = intlLocales.get(locale);
    if (tag === undefined) {
        const withScript = CHINESE_SCRIPTS[locale];
        tag = withScript && Intl.DateTimeFormat.supportedLocalesOf(locale).length === 0 ? withScript : locale;
        intlLocales.set(locale, tag);
    }
    return tag;
}

export function formatNumber(locale: string, value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(intlLocale(locale), options).format(value);
}

/** Digits after the decimal point in a currency's smallest unit: 2 for USD (cents), 0 for JPY. */
export function currencyDigits(currency: string): number {
    return new Intl.NumberFormat("en", { style: "currency", currency: currency.toUpperCase() }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Money counted in the currency's smallest unit, as payment providers do: (499, "usd") → "$4.99", whole amounts without decimals ("$5"). */
export function formatMoney(locale: string, amount: number, currency: string, currencyDisplay: Intl.NumberFormatOptions["currencyDisplay"] = "symbol"): string {
    const scale = 10 ** currencyDigits(currency);
    const whole = amount % scale === 0;
    return formatNumber(locale, amount / scale, {
        style: "currency", currency: currency.toUpperCase(), currencyDisplay,
        ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    });
}

export function formatDate(locale: string, value: Date | number | string, options: Intl.DateTimeFormatOptions = { dateStyle: "medium" }): string {
    return new Intl.DateTimeFormat(intlLocale(locale), options).format(new Date(value));
}

/** "a, b and c" in the locale's own style; falls back to commas where Intl.ListFormat is missing (older Hermes). */
export function formatList(locale: string, items: readonly string[], options: Intl.ListFormatOptions = { type: "conjunction" }): string {
    if (typeof Intl.ListFormat !== "function") return items.join(", ");
    return new Intl.ListFormat(intlLocale(locale), options).format(items);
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
    const formatter = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: "auto" });
    for (const [unit, size] of RELATIVE_UNITS) {
        if (Math.abs(diffSeconds) >= size || unit === "second") return formatter.format(Math.round(diffSeconds / size), unit);
    }
    return formatter.format(0, "second");
}
