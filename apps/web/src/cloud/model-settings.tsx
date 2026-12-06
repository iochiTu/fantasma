import type { ModelCatalogEntry } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { provideChannelSettings } from "@workbench/components/layout/config-channels";
import { catalogEntries, workbenchCapability } from "./channels";

const SECTIONS = ["image", "video", "text"] as const;

/** What a model costs, in the user's language: one line per price (video has one per resolution). */
function usePrices(entry: ModelCatalogEntry): string[] {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const n = (value: number) => formatNumber(i18n.language, value);
    const { pricing } = entry;
    switch (pricing.unit) {
        case "image": return [t("cloud.modelsPage.price.image", { count: pricing.credits, credits: n(pricing.credits) })];
        case "megapixel": return [t("cloud.modelsPage.price.megapixel", { count: pricing.credits, credits: n(pricing.credits) })];
        case "character": return [t("cloud.modelsPage.price.character", { count: pricing.creditsPer1k, credits: n(pricing.creditsPer1k) })];
        case "token": return [t("cloud.modelsPage.price.token", { input: n(pricing.inputPer1M), output: n(pricing.outputPer1M) })];
        case "second": return Object.entries(pricing.creditsByResolution).map(([resolution, credits]) =>
            t("cloud.modelsPage.price.second", { count: credits, credits: n(credits), resolution }));
    }
}

function ModelRow({ entry }: { entry: ModelCatalogEntry }) {
    const { t } = useTranslation(["workbench", "common"]);
    const prices = usePrices(entry);
    return (
        <li className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-(--channel-line) py-3 last:border-b-0">
            <span className="min-w-0">
                <span className="text-sm font-medium">{entry.id}</span>
                <span className="ml-2 text-xs text-(--channel-tertiary)">{t(`cloud.modelsPage.tiers.${entry.tier}`)}</span>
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
