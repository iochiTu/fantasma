import { formatNumber } from "@fantasmai/i18n";
import { currentLocale } from "@workbench/lib/i18n";

export function formatStorageBytes(bytes: number | null) {
    if (bytes === null) return "—";
    const number = (value: number, digits: number) => formatNumber(currentLocale(), value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    if (bytes < 1024) return `${number(bytes, 0)} B`;
    if (bytes < 1024 * 1024) return `${number(bytes / 1024, 1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${number(bytes / 1024 / 1024, 1)} MB`;
    return `${number(bytes / 1024 / 1024 / 1024, 2)} GB`;
}
