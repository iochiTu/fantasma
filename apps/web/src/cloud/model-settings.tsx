import type { ModelCatalogEntry } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { provideChannelSettings } from "@workbench/components/layout/config-channels";
import { t as translate } from "@workbench/lib/i18n";
import { catalogEntries, workbenchCapability } from "./channels";

const SECTIONS = ["image", "video", "audio", "text"] as const;

/** Formatted unit price lines for a model, usable inside or outside React. */
export function formatModelPrices(entry: ModelCatalogEntry, language: string): string[] {
    const n = (value: number) => formatNumber(language, value);
    const { pricing } = entry;
    switch (pricing.unit) {
        case "image": return [translate("workbench:cloud.modelsPage.price.image", { count: pricing.credits, credits: n(pricing.credits) })];
        case "megapixel": return [translate("workbench:cloud.modelsPage.price.megapixel", { count: pricing.credits, credits: n(pricing.credits) })];
        case "character": return [translate("workbench:cloud.modelsPage.price.character", { count: pricing.creditsPer1k, credits: n(pricing.creditsPer1k) })];
        case "token": return [translate("workbench:cloud.modelsPage.price.token", { input: n(pricing.inputPer1M), output: n(pricing.outputPer1M) })];
        case "second": return Object.entries(pricing.creditsByResolution).map(([resolution, credits]) =>
            translate("workbench:cloud.modelsPage.price.second", { count: credits, credits: n(credits), resolution }));
    }
}

function ModelRow({ entry }: { entry: ModelCatalogEntry }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const prices = formatModelPrices(entry, i18n.language);
    return (
        <li className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-(--channel-line) py-3 last:border-b-0">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{entry.displayName}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-(--channel-secondary)">{t(`cloud.modelsPage.tiers.${entry.tier}`)}</span>
                {entry.displayName !== entry.id ? <span className="font-mono text-xs text-(--channel-tertiary)">{entry.id}</span> : null}
            </span>
            <span className="text-right text-xs leading-5 text-(--channel-secondary) tabular-nums">
                {entry.enabled ? prices.map((price) => <span key={price} className="block">{price}</span>) : t("cloud.modelsPage.unavailable")}
            </span>
        </li>
    );
}

/**
 * Settings → Channels while signed in: the models Fantasmai runs and what each costs, instead of upstream's
 * channel, key and call-script editing (none of which applies to models that run on the API).
 */
function CloudModelSettings() {
    const { t } = useTranslation(["workbench", "common"]);
    const id = useId();
    const entries = catalogEntries();
    return (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 lg:px-8">
            <h2 className="m-0 mb-2 text-base font-semibold">{t("cloud.modelsPage.title")}</h2>
            <p className="mb-6 max-w-2xl text-sm leading-[22px] text-(--channel-tertiary)">{t("cloud.modelsPage.intro")}</p>
            {SECTIONS.map((section) => {
                const models = entries.filter((entry) => workbenchCapability(entry) === section);
                if (!models.length) return null;
                return (
                    <section key={section} aria-labelledby={`${id}-${section}`} className="mb-6 max-w-2xl">
                        <h3 id={`${id}-${section}`} className="mb-1 text-sm font-semibold">{t(`cloud.modelsPage.sections.${section}`)}</h3>
                        <ul className="m-0 list-none p-0">{models.map((entry) => <ModelRow key={entry.id} entry={entry} />)}</ul>
                    </section>
                );
            })}
        </div>
    );
}

export function registerModelSettings() {
    provideChannelSettings(CloudModelSettings);
}
