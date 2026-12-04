import { Check, Languages } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { LOCALE_NAMES, SUPPORTED_LOCALES } from "@fantasmai/i18n";
import { currentLocale, setLocale } from "@workbench/lib/i18n";

/** Compact language menu for the top bar. */
export function LanguageSwitcher({ className, style }: { className?: string; style?: CSSProperties }) {
    const { t } = useTranslation();
    const active = currentLocale();
    return <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
            <button type="button" className={className} style={style} aria-label={t("language.switch")} title={t("language.switch")}>
                <Languages className="size-4" />
            </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={6} className="workbench-dialog z-[1000] min-w-36 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
                <DropdownMenu.Label className="px-2.5 py-1.5 text-xs text-muted-foreground">{t("language.label")}</DropdownMenu.Label>
                {SUPPORTED_LOCALES.map((locale) => <DropdownMenu.Item key={locale} lang={locale} onSelect={() => setLocale(locale)}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent">
                    {LOCALE_NAMES[locale]}
                    {locale === active ? <Check className="size-3.5" aria-hidden="true" /> : null}
                </DropdownMenu.Item>)}
            </DropdownMenu.Content>
        </DropdownMenu.Portal>
    </DropdownMenu.Root>;
}

/** Full-width language picker for the Preferences settings page. */
export function LanguageSetting() {
    const { t } = useTranslation();
    const active = currentLocale();
    return <div role="radiogroup" aria-label={t("language.label")} className="flex flex-wrap gap-2">
        {SUPPORTED_LOCALES.map((locale) => <button key={locale} type="button" role="radio" aria-checked={locale === active} lang={locale} onClick={() => setLocale(locale)}
            className={locale === active ? "inline-flex h-8 items-center gap-1.5 rounded-full border border-foreground/25 bg-muted px-3 text-sm font-medium" : "inline-flex h-8 items-center rounded-full border border-dashed px-3 text-sm text-muted-foreground hover:border-foreground/30 hover:text-foreground"}>
            {locale === active ? <Check className="size-3.5" aria-hidden="true" /> : null}
            {LOCALE_NAMES[locale]}
        </button>)}
    </div>;
}
