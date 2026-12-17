import { formatDate, formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { History, ImageIcon, Mic, Video } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { VOICE_KEYS } from "./voice-profiles";
import { useAsset } from "../../stories/api";
import { canSelectTake } from "../shot-takes";
import type { ShortProjectShot, ShotTake } from "../store";
import type { Question } from "./ask-dialog";

function TakePreview({ take, label }: { take: ShotTake; label: string }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const asset = useAsset(take.assetId);
    const known = useAssetStore((state) => state.assets.some((item) => item.id === take.assetId));
    return <div className="min-w-0 space-y-2">
        <p className="text-sm font-semibold">{label}</p>
        <div className="flex min-h-20 items-center justify-center rounded-md bg-muted">
            {!asset ? <span className="p-3 text-xs">{t(known ? "common:status.loading" : "cloud.shorts.errors.assetUnavailable")}</span>
                : take.kind === "audio" ? <audio controls preload="metadata" aria-label={label} src={asset.url} className="w-full" />
                : take.kind === "video" ? <video controls playsInline preload="metadata" aria-label={label} src={asset.url} className="h-[36dvh] w-full object-contain" />
                : <img src={asset.url} alt={label} className="h-[36dvh] w-full object-contain" />}
        </div>
        <p className="text-xs tabular-nums text-muted-foreground">
            {formatDate(i18n.language, take.createdAt, { dateStyle: "short", timeStyle: "medium" })}
            {take.durationSec ? ` · ${formatNumber(i18n.language, take.durationSec, { style: "unit", unit: "second", unitDisplay: "short" })}` : null}
        </p>
        {take.kind === "audio" && take.voiceUsed && <p className="text-xs font-medium">
            {[take.voiceUsed.name, t(VOICE_KEYS[take.voiceUsed.voice]), take.voiceUsed.language].filter(Boolean).join(" · ")}
        </p>}
        {take.text && <p className="max-h-28 overflow-auto whitespace-pre-wrap break-words text-xs">{take.text}</p>}
    </div>;
}

export function ShotHistory({ shot, voiceId, busy, onSelect, onAsk }: {
    shot: ShortProjectShot;
    voiceId?: string;
    busy: boolean;
    onSelect: (take: ShotTake) => void;
    onAsk: (question: Question) => void;
}) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState<string>();
    const takes = shot.takes ?? [];
    const currentId = (take: ShotTake) => take.kind === "audio" ? voiceId : shot.localAssetId;
    const alternatives = takes.filter((take) => take.assetId !== currentId(take));
    const candidate = alternatives.find((take) => take.assetId === selected) ?? alternatives[0];
    const current = candidate && takes.find((take) => take.assetId === currentId(candidate));
    const available = useAsset(open ? candidate?.assetId : undefined);
    if (!candidate) return null;
    const locked = !canSelectTake(shot, candidate);
    const restore = () => {
        const apply = () => {
            onSelect(candidate);
            setOpen(false);
        };
        if (candidate.kind === "audio" && candidate.text !== shot.caption.trim()) {
            onAsk({
                title: t("cloud.shorts.takes.replaceCaption"),
                body: candidate.text,
                actions: [{ label: t("cloud.stories.useTake"), run: apply }],
            });
        } else apply();
    };
    return <Dialog open={open} onOpenChange={(show) => { setOpen(show); setSelected(undefined); }}>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={busy}>
                <History aria-hidden />{t("cloud.shorts.takes.title")} · {alternatives.length}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.takes.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.takes.hint")}</DialogDescription>
            </DialogHeader>
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto p-1">
                {takes.map((take, index) => {
                    if (take.assetId === currentId(take)) return null;
                    const Icon = take.kind === "audio" ? Mic : take.kind === "video" ? Video : ImageIcon;
                    return <Button key={take.assetId} type="button" size="sm"
                        variant={candidate === take ? "secondary" : "outline"} aria-pressed={candidate === take}
                        onClick={() => setSelected(take.assetId)}>
                        <Icon aria-hidden />{t("cloud.shorts.takes.version", { number: takes.length - index })}
                    </Button>;
                })}
            </div>
            <div className={current ? "grid min-w-0 gap-4 sm:grid-cols-2" : "min-w-0"}>
                {current && <TakePreview key={current.assetId} label={t("cloud.stories.inUse")} take={current} />}
                <TakePreview key={candidate.assetId} label={t("cloud.shorts.takes.version", { number: takes.length - takes.indexOf(candidate) })} take={candidate} />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
                {locked && <p className="text-xs text-muted-foreground">{t("cloud.shorts.takes.locked")}</p>}
                <Button type="button" disabled={busy || !available || locked} onClick={restore}>
                    {t("cloud.stories.useTake")}
                </Button>
            </div>
        </DialogContent>
    </Dialog>;
}
