import type { ModelCatalogEntry } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Cloud, Cpu, CreditCard, KeyRound } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { provideChannelSettings } from "@workbench/components/layout/config-channels";
import { t as translate } from "@workbench/lib/i18n";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { openBuyCredits } from "./billing";
import { catalogEntries, workbenchCapability } from "./channels";
import { readStoredCloudSession, switchWebMode } from "./mode";
import { mayHaveCard, openThisComputerSettings } from "./this-computer/features";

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

function ModeNotice({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
    return (
        <div className="flex max-w-2xl flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border border-(--channel-line) p-4">
            <div className="min-w-0 flex-1 basis-64">
                <p className="m-0 text-sm font-medium">{title}</p>
                <p className="m-0 mt-1 text-xs leading-5 text-(--channel-secondary)">{hint}</p>
            </div>
            {children}
        </div>
    );
}

/** In Own-key mode, under a channel that has no models yet: the way to Fantasmai's own models, paid with credits. */
export function FantasmaiModelsNotice() {
    const { t } = useTranslation(["workbench", "common"]);
    const { hasSession } = readStoredCloudSession();
    return (
        <ModeNotice title={t("cloud.ownKey.noKeyTitle")} hint={t("cloud.ownKey.noKeyHint")}>
            <Button type="button" onClick={() => switchWebMode("cloud")}>
                <Cloud aria-hidden className="size-4" />{t(hasSession ? "cloud.ownKey.switchToCloud" : "cloud.ownKey.signInToCloud")}
            </Button>
        </ModeNotice>
    );
}

/**
 * Settings → Channels while signed in: the models Fantasmai runs and what each costs, instead of upstream's
 * channel, key and call-script editing (none of which applies to models that run on the API). Keys of the user's
 * own are added in Own-key mode, one button away.
 */
function CloudModelSettings() {
    const { t } = useTranslation(["workbench", "common"]);
    const id = useId();
    const entries = catalogEntries();
    return (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 lg:px-8">
            <h2 className="m-0 mb-2 text-base font-semibold">{t("cloud.modelsPage.title")}</h2>
            <p className="mb-4 max-w-2xl text-sm leading-[22px] text-(--channel-tertiary)">{t("cloud.modelsPage.intro")}</p>
            <Button type="button" className="mb-6" onClick={() => {
                useConfigStore.getState().setConfigDialogOpen(false);
                openBuyCredits();
            }}>
                <CreditCard aria-hidden className="size-4" />{t("cloud.billing.title")}
            </Button>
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
            {mayHaveCard() ? <ModeNotice title={t("cloud.thisComputer.notice.title")} hint={t("cloud.thisComputer.notice.hint")}>
                <Button type="button" variant="outline" onClick={openThisComputerSettings}><Cpu aria-hidden className="size-4" />{t("cloud.thisComputer.notice.action")}</Button>
            </ModeNotice> : null}
            <ModeNotice title={t("cloud.ownKey.haveKeysTitle")} hint={t("cloud.ownKey.haveKeysHint")}>
                <Button type="button" variant="outline" onClick={() => switchWebMode("own-key")}>
                    <KeyRound aria-hidden className="size-4" />{t("cloud.ownKey.switchToOwnKey")}
                </Button>
            </ModeNotice>
        </div>
    );
}

export function registerModelSettings() {
    provideChannelSettings(CloudModelSettings);
}
