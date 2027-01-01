import { formatNumber } from "@fantasmai/i18n";
import { Coins } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { provideGenerationCost, type GenerationCostProps } from "@workbench/components/generation-cost";
import { clampVideoSeconds, parseVideoResolution } from "@workbench/lib/media-size";
import { decodeGroupModel } from "@workbench/stores/use-config-store";
import { openBuyCredits } from "./billing";
import { CLOUD_GROUP_ID, catalogEntry } from "./channels";
import { useCredits } from "./credits";
import { generationCredits } from "./generation-options";
import { LocalGenerationCost } from "./this-computer/features";
import { isLocalModel } from "./this-computer/models";

/** The credits a Fantasmai model would use, next to the generate button; clickable red CTA when the balance is short. */
function CloudGenerationCost(props: GenerationCostProps) {
    const { capability, model, count, prompt, config } = props;
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const balance = useCredits();
    const selected = decodeGroupModel(model);
    const entry = selected?.groupId === CLOUD_GROUP_ID ? catalogEntry(selected.model) : undefined;
    if (isLocalModel(model)) return <LocalGenerationCost {...props} />;
    if (!entry) return null;
    const credits = capability === "image" ? generationCredits(entry, { kind: "image", count })
        : capability === "video" ? generationCredits(entry, { kind: "video", seconds: clampVideoSeconds(config.videoSeconds), resolution: `${parseVideoResolution(config.vquality)}p` })
            : capability === "audio" ? generationCredits(entry, { kind: "audio", text: prompt ?? "" })
                : null;
    if (credits === null) return null;
    const amount = formatNumber(i18n.language, credits);
    const short = balance !== undefined && balance.available < credits;
    const description = short
        ? t("cloud.cost.short", { credits: amount, available: formatNumber(i18n.language, balance.available) })
        : t("cloud.cost.estimate", { count: credits, credits: amount });
    const label = props.showLabel ? description : amount;
    if (short) {
        return (
            <button
                type="button"
                title={description}
                aria-label={`${description} ${t("common:credits.buyAction")}`}
                onClick={() => openBuyCredits("buy")}
                className="flex max-w-full cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left text-xs font-medium text-destructive tabular-nums underline-offset-2 hover:underline"
            >
                <Coins className="size-3.5" aria-hidden />
                <span aria-hidden>{label}</span>
            </button>
        );
    }
    return (
        <span title={description} className={cn("flex items-center gap-1 text-muted-foreground tabular-nums", props.showLabel ? "text-sm" : "shrink-0 text-xs")}>
            <Coins className="size-3.5" aria-hidden />
            <span aria-hidden>{label}</span>
            <span className="sr-only">{description}</span>
        </span>
    );
}

export function registerGenerationCost() {
    provideGenerationCost(CloudGenerationCost);
}
