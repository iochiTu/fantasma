import type { ModelCapability } from "@infinite-canvas/shared/models";
import { Cpu } from "lucide-react";
import { useTranslation } from "react-i18next";
import { t } from "@workbench/lib/i18n";
import type { GenerationCostProps } from "@workbench/components/generation-cost";
import type { HostFeatures, HostModelConstraints, HostModelOptionMeta } from "@workbench/services/host-features";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { THIS_COMPUTER_ID, isLocalModel } from "./models";
import { ThisComputerSettings } from "./settings";
import { localEntryNamed } from "./state";

export const THIS_COMPUTER_TAB = "fantasmai:this-computer";
export const openThisComputerSettings = () => useConfigStore.getState().openConfigDialog(false, THIS_COMPUTER_TAB);

/** The name and "Free" beside a model of this computer, wherever one is chosen. */
export function describeLocalModel(value: string): HostModelOptionMeta | undefined {
    const entry = localEntryNamed(value);
    return entry && { label: entry.displayName, badge: t("workbench:cloud.thisComputer.title"), subtitle: t("workbench:cloud.thisComputer.free") };
}

export function localConstraints(capability: ModelCapability, value: string): HostModelConstraints | undefined {
    const entry = localEntryNamed(value);
    if (!entry) return undefined;
    if (capability === "image") return { aspectRatios: entry.aspectRatios, maxImageCount: 4, hideImageExtras: true };
    if (capability === "video") return { aspectRatios: entry.aspectRatios, durationsSec: entry.durationsSec, resolutions: entry.resolutions, hideVideoCustomDimensions: true };
}

/** What stands where a price would. Nothing for any other model. */
export function LocalGenerationCost({ model }: GenerationCostProps) {
    const { t } = useTranslation(["workbench"]);
    if (!isLocalModel(model)) return null;
    return <span title={t("cloud.thisComputer.freeHint")} className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <Cpu className="size-3.5" aria-hidden />{t("cloud.thisComputer.free")}
    </span>;
}

/** A phone or tablet has no graphics card to use. */
export const mayHaveCard = () => !/Android|iPhone|iPad|Mobile/.test(navigator.userAgent);

export const thisComputerFeatures = (): Pick<HostFeatures, "settingsTabs" | "hiddenChannels"> => ({
    settingsTabs: mayHaveCard() ? [{ id: THIS_COMPUTER_TAB, title: () => t("workbench:cloud.thisComputer.title"), icon: <Cpu className="size-[18px]" />, Content: ThisComputerSettings }] : [],
    hiddenChannels: [THIS_COMPUTER_ID],
});
