import { Check, Languages } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useSyncExternalStore, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import { localePreference, setLocale, subscribeLocalePreference } from "@workbench/lib/i18n";

/** "Browser language" first (null: follow the browser), then every supported language in its own name. */
function useLanguageOptions() {
    const { t, i18n } = useTranslation();
    const preference = useSyncExternalStore(subscribeLocalePreference, localePreference);
    const options: { value: Locale | null; label: string; lang?: string }[] = [
        { value: null, label: t("language.browser") },
        ...SUPPORTED_LOCALES.map((locale) => ({ value: locale, label: LOCALE_NAMES[locale], lang: locale })),
    ];
    return { t, options, preference, active: i18n.language };
}

/** Compact language menu for the top bar and the sign-in page. */
export function LanguageSwitcher({ className, style }: { className?: string; style?: CSSProperties }) {
    const { t, options, preference } = useLanguageOptions();
    return <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
            <button type="button" className={className} style={style} aria-label={t("language.switch")} title={t("language.switch")}>
                <Languages className="size-4" />
            </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={6} className="workbench-dialog z-[1000] min-w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
                <DropdownMenu.Label className="px-2.5 py-1.5 text-xs text-muted-foreground">{t("language.label")}</DropdownMenu.Label>
                <DropdownMenu.RadioGroup value={preference ?? ""} onValueChange={(value) => setLocale(value ? value as Locale : null)}>
                    {options.map(({ value, label, lang }, index) => <div key={value ?? "browser"}>
                        {index === 1 ? <DropdownMenu.Separator className="my-1 h-px bg-border" /> : null}
                        <DropdownMenu.RadioItem value={value ?? ""} lang={lang}
                            className="flex cursor-pointer items-center justify-between gap-3 rounded px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent">
                            {label}
                            <DropdownMenu.ItemIndicator><Check className="size-3.5" aria-hidden="true" /></DropdownMenu.ItemIndicator>
                        </DropdownMenu.RadioItem>
                    </div>)}
                </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
        </DropdownMenu.Portal>
    </DropdownMenu.Root>;
}

/** Full-width language picker for the Preferences settings page. */
export function LanguageSetting() {
    const { t, options, preference, active } = useLanguageOptions();
    return <div role="radiogroup" aria-label={t("language.label")} className="flex flex-wrap gap-2">
        {options.map(({ value, label, lang }) => {
            const selected = preference === value;
            return <label key={value ?? "browser"} lang={lang}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1 text-sm hover:border-foreground/30 has-checked:border-foreground/50 has-checked:bg-muted has-checked:font-semibold has-focus-visible:ring-2 has-focus-visible:ring-ring">
                <input type="radio" name="interface-language" className="sr-only" checked={selected} onChange={() => setLocale(value)} />
                {selected ? <Check className="size-4 shrink-0" aria-hidden /> : null}
                {value === null && selected ? `${label} · ${LOCALE_NAMES[active as Locale] ?? active}` : label}
            </label>;
        })}
    </div>;
}
