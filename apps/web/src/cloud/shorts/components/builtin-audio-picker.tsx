import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { Check, Loader2, Music, Play, Plus, Square } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { BUILTIN_BGM_IDS, BUILTIN_SFX_IDS, type BuiltinAudioId, type BuiltinBgmId, type BuiltinSfxId } from "@fantasmai/contracts";
import { ensureBuiltinAudioAsset, useAudioPreview } from "../audio-library";

type BGMKey = `cloud.shorts.audioLibrary.bgm_${BuiltinBgmId}`;
type SFXKey = `cloud.shorts.audioLibrary.sfx_${BuiltinSfxId}`;

export function bgmLabelKey(id: BuiltinBgmId): BGMKey {
    return `cloud.shorts.audioLibrary.bgm_${id}`;
}

export function sfxLabelKey(id: BuiltinSfxId): SFXKey {
    return `cloud.shorts.audioLibrary.sfx_${id}`;
}

export function BuiltinBgmPicker({
    activeId,
    hasBgm,
    disabled,
    compact = false,
    onPick,
    onClear,
}: {
    activeId: BuiltinAudioId | undefined;
    hasBgm: boolean;
    disabled?: boolean;
    compact?: boolean;
    onPick: (picked: { id: BuiltinBgmId; assetId: string; title: string; volume: number }) => void;
    onClear?: () => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const { playingId, toggle, stop } = useAudioPreview();
    const [loadingId, setLoadingId] = useState<BuiltinBgmId | null>(null);

    const pick = async (id: BuiltinBgmId) => {
        if (disabled || loadingId) return;
        const title = t(bgmLabelKey(id));
        setLoadingId(id);
        try {
            const { assetId } = await ensureBuiltinAudioAsset(id, title);
            stop();
            onPick({ id, assetId, title, volume: 0.22 });
        } catch {
            toast.error(t("common:status.error"), workbenchMessageOptions.error);
        } finally {
            setLoadingId(null);
        }
    };

    return <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.audioLibrary.bgmTitle")}</span>
            <span className="text-[11px] text-muted-foreground">{t("cloud.shorts.audioLibrary.bgmAutoHint")}</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
            {onClear ? <button
                type="button"
                disabled={disabled || Boolean(loadingId)}
                aria-pressed={!hasBgm}
                onClick={() => {
                    stop();
                    onClear();
                }}
                className={`inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-60 ${!hasBgm ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}
            >
                {t("cloud.shorts.audioLibrary.bgmNone")}
            </button> : null}

            {BUILTIN_BGM_IDS.map((id) => {
                const selected = activeId === id;
                const playing = playingId === id;
                const busyItem = loadingId === id;
                const label = t(bgmLabelKey(id));
                return <div key={id}
                    className={`inline-flex h-8 items-center overflow-hidden rounded-full border text-xs transition-colors ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-accent/50"}`}>
                    <button
                        type="button"
                        disabled={disabled}
                        aria-label={t(playing ? "cloud.shorts.audioLibrary.previewStop" : "cloud.shorts.audioLibrary.previewPlay", { name: label })}
                        onClick={() => toggle(id)}
                        className={`inline-flex h-full items-center justify-center pl-2.5 pr-1.5 transition-colors disabled:opacity-60 ${selected ? "hover:bg-primary-foreground/15" : "text-muted-foreground hover:text-foreground"}`}
                    >
                        {playing ? <Square className="size-3" aria-hidden /> : <Play className="size-3" aria-hidden />}
                    </button>
                    <button
                        type="button"
                        disabled={disabled || Boolean(loadingId)}
                        aria-pressed={selected}
                        onClick={() => void pick(id)}
                        className={`inline-flex h-full items-center gap-1 pr-3 font-medium disabled:opacity-60 ${compact ? "text-xs" : ""}`}
                    >
                        {busyItem ? <Loader2 className="size-3 animate-spin" aria-hidden />
                            : selected ? <Check className="size-3" aria-hidden />
                                : <Music className="size-3 opacity-70" aria-hidden />}
                        <span>{label}</span>
                    </button>
                </div>;
            })}
        </div>
    </div>;
}

export function BuiltinSfxStrip({
    disabled,
    onInsert,
}: {
    disabled?: boolean;
    onInsert: (cue: { assetId: string; title: string; durationSec: number; volume: number }) => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const { playingId, toggle, stop } = useAudioPreview();
    const [loadingId, setLoadingId] = useState<BuiltinSfxId | null>(null);

    const insert = async (id: BuiltinSfxId) => {
        if (disabled || loadingId) return;
        const title = t(sfxLabelKey(id));
        setLoadingId(id);
        try {
            const { assetId, durationSec } = await ensureBuiltinAudioAsset(id, title);
            stop();
            onInsert({ assetId, title, durationSec, volume: 0.85 });
        } catch {
            toast.error(t("common:status.error"), workbenchMessageOptions.error);
        } finally {
            setLoadingId(null);
        }
    };

    return <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.audioLibrary.sfxTitle")}</span>
        <div className="flex flex-wrap gap-1.5">
            {BUILTIN_SFX_IDS.map((id) => {
                const playing = playingId === id;
                const busyItem = loadingId === id;
                const label = t(sfxLabelKey(id));
                return <div key={id}
                    className="inline-flex h-7 items-center overflow-hidden rounded-full border border-border bg-background text-xs transition-colors hover:bg-accent/50">
                    <button
                        type="button"
                        disabled={disabled}
                        aria-label={t(playing ? "cloud.shorts.audioLibrary.previewStop" : "cloud.shorts.audioLibrary.previewPlay", { name: label })}
                        onClick={() => toggle(id)}
                        className="inline-flex h-full items-center justify-center pl-2 pr-1 text-muted-foreground hover:text-foreground disabled:opacity-60"
                    >
                        {playing ? <Square className="size-3" aria-hidden /> : <Play className="size-3" aria-hidden />}
                    </button>
                    <button
                        type="button"
                        disabled={disabled || Boolean(loadingId)}
                        aria-label={t("cloud.shorts.audioLibrary.insertSfx", { name: label })}
                        onClick={() => void insert(id)}
                        className="inline-flex h-full items-center gap-1 pr-2.5 font-medium disabled:opacity-60"
                    >
                        {busyItem ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Plus className="size-3 text-muted-foreground" aria-hidden />}
                        <span>{label}</span>
                    </button>
                </div>;
            })}
        </div>
    </div>;
}
