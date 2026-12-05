import { formatNumber } from "@fantasmai/i18n";
import { Coins } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { provideGenerationCost, type GenerationCostProps } from "@workbench/components/generation-cost";
import { clampVideoSeconds, parseVideoResolution } from "@workbench/lib/media-size";
import { decodeGroupModel } from "@workbench/stores/use-config-store";
import { CLOUD_GROUP_ID, catalogEntry } from "./channels";
import { useCredits } from "./credits";
import { generationCredits } from "./generation-options";

/** The credits a Fantasmai model would use, next to the generate button; red when the balance is short. */
function CloudGenerationCost({ capability, model, count, config }: GenerationCostProps) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const balance = useCredits();
    const selected = decodeGroupModel(model);
    const entry = selected?.groupId === CLOUD_GROUP_ID ? catalogEntry(selected.model) : undefined;
    if (!entry) return null;
    const credits = capability === "image" ? generationCredits(entry, { kind: "image", count })
        : capability === "video" ? generationCredits(entry, { kind: "video", seconds: clampVideoSeconds(config.videoSeconds), resolution: `${parseVideoResolution(config.vquality)}p` })
            : null;
    if (credits === null) return null;
    const amount = formatNumber(i18n.language, credits);
    const short = balance !== undefined && balance.available < credits;
    const description = short
        ? t("cloud.cost.short", { credits: amount, available: formatNumber(i18n.language, balance.available) })
        : t("cloud.cost.estimate", { count: credits, credits: amount });
    return (
        <span title={description} className={cn("flex shrink-0 items-center gap-1 text-xs tabular-nums", short ? "text-destructive" : "text-muted-foreground")}>
            <Coins className="size-3.5" aria-hidden />
            <span aria-hidden>{amount}</span>
            <span className="sr-only">{description}</span>
        </span>
    );
}

export function registerGenerationCost() {
    provideGenerationCost(CloudGenerationCost);
}
