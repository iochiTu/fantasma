import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Bookmark, Disc3, Heart, MessageCircle, Share2, Smartphone } from "lucide-react";
import { useTranslation } from "react-i18next";

export function SafeZoneOverlay({ className = "" }: { className?: string }) {
    const { t } = useTranslation("workbench");
    return <div aria-hidden className={`pointer-events-none absolute inset-0 z-20 select-none overflow-hidden ${className}`}>
        <div className="absolute inset-x-0 top-0 flex h-[11%] items-end justify-center border-b border-dashed border-rose-400/75 bg-rose-500/15 pb-1">
            <span className="rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-rose-100">
                {t("cloud.shorts.safeZone.topBar")}
            </span>
        </div>

        <div className="absolute inset-x-[4%] bottom-[22%] top-[11%] rounded-sm border border-dashed border-emerald-400/75">
            <span className="absolute left-1.5 top-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
                {t("cloud.shorts.safeZone.safeArea")}
            </span>
        </div>

        <div className="absolute bottom-[22%] right-0 top-[42%] flex w-[16%] flex-col items-center justify-evenly border-l border-dashed border-rose-400/75 bg-rose-500/15 text-white/80">
            <Heart className="size-3.5 drop-shadow" />
            <MessageCircle className="size-3.5 drop-shadow" />
            <Bookmark className="size-3.5 drop-shadow" />
            <Share2 className="size-3.5 drop-shadow" />
            <Disc3 className="size-3.5 drop-shadow" />
        </div>

        <div className="absolute inset-x-0 bottom-0 flex h-[22%] items-start justify-between border-t border-dashed border-rose-400/75 bg-rose-500/15 px-[6%] pt-2">
            <div className="flex flex-col gap-1">
                <div className="h-2 w-16 rounded-full bg-white/45" />
                <div className="h-1.5 w-24 rounded-full bg-white/30" />
            </div>
            <span className="rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-rose-100">
                {t("cloud.shorts.safeZone.bottomBar")}
            </span>
        </div>
    </div>;
}

export function SafeZoneToggleButton({
    active,
    onToggle,
    size = "xs",
}: {
    active: boolean;
    onToggle: () => void;
    size?: "xs" | "sm";
}) {
    const { t } = useTranslation("workbench");
    return <Button type="button" size={size} variant={active ? "secondary" : "outline"} aria-pressed={active} onClick={onToggle}>
        <Smartphone className="size-3.5" aria-hidden />
        {t("cloud.shorts.safeZone.toggle")}
    </Button>;
}
