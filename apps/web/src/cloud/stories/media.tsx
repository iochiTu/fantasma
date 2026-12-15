import { takeIsRunning, type AspectRatio, type Take } from "@fantasmai/contracts";
import { Check, ImageIcon, Loader2, Play, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAsset } from "./api";

export const ASPECT_CLASS: Record<AspectRatio, string> = { "16:9": "aspect-video", "9:16": "aspect-[9/16]", "1:1": "aspect-square" };

/** A frame of the story's shape holding an image, a spinner while one is made, or an empty mark. */
export function Frame({ aspect, className = "", children }: { aspect: AspectRatio; className?: string; children: ReactNode }) {
    return <div className={`relative flex items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground ${ASPECT_CLASS[aspect]} ${className}`}>{children}</div>;
}

export function AssetImage({ assetId, aspect, running = false, alt, className, thumb = false }: { assetId?: string; aspect: AspectRatio; running?: boolean; alt: string; className?: string; thumb?: boolean }) {
    const asset = useAsset(assetId);
    return <Frame aspect={aspect} className={className}>
        {asset ? <img src={thumb ? (asset.thumbnailUrl ?? asset.url) : asset.url} alt={alt} className="size-full object-cover" draggable={false} />
            : running || assetId ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ImageIcon className="size-5" aria-hidden />}
    </Frame>;
}

export function AssetVideo({ assetId, aspect, label, className = "" }: { assetId: string; aspect: AspectRatio; label: string; className?: string }) {
    const asset = useAsset(assetId);
    if (!asset) return <Frame aspect={aspect} className={className}><Loader2 className="size-5 animate-spin" aria-hidden /></Frame>;
    return <video key={asset.id} src={asset.url} controls playsInline preload="metadata" aria-label={label} className={`w-full rounded-md bg-black ${className}`} />;
}

export function AssetAudio({ assetId, label }: { assetId: string; label: string }) {
    const asset = useAsset(assetId);
    return asset ? <audio key={asset.id} src={asset.url} controls preload="none" aria-label={label} className="h-8 w-full max-w-sm" /> : null;
}

/** A take in a strip of takes: click to use it. The one in use is marked; running and failed ones can't be picked. */
export function TakeTile({ take, kind, aspect, disabled, onPick }: { take: Take; kind: "keyframe" | "clip"; aspect: AspectRatio; disabled: boolean; onPick: () => void }) {
    const { t } = useTranslation(["workbench", "story"]);
    const running = takeIsRunning(take);
    const ready = take.status === "succeeded" && Boolean(take.assetId);
    const label = ready ? t(take.selected ? "cloud.stories.inUse" : "cloud.stories.useTake") : t(`story:status.${take.status}`);
    return <button type="button" title={label} aria-label={label} aria-pressed={take.selected} disabled={disabled || !ready || take.selected} onClick={onPick}
        className={`relative w-28 shrink-0 rounded-md outline-offset-2 disabled:cursor-default ${take.selected ? "outline-2 outline-primary" : "hover:opacity-85"}`}>
        {ready ? <AssetImage assetId={kind === "keyframe" ? take.assetId : undefined} aspect={aspect} alt="" thumb />
            : <Frame aspect={aspect}>{running ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <TriangleAlert className="size-4" aria-hidden />}</Frame>}
        {kind === "clip" && ready ? <ClipThumb assetId={take.assetId!} /> : null}
        {take.selected ? <span className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="size-3" aria-hidden /></span> : null}
    </button>;
}

/** A clip take shows its server-generated poster frame (falling back to the video's first frame). */
function ClipThumb({ assetId }: { assetId: string }) {
    const asset = useAsset(assetId);
    return <span className="absolute inset-0 overflow-hidden rounded-md">
        {asset?.thumbnailUrl
            ? <img src={asset.thumbnailUrl} alt="" draggable={false} className="size-full object-cover" />
            : asset ? <video src={`${asset.url}#t=0.1`} muted playsInline preload="metadata" className="size-full object-cover" /> : null}
        <span className="absolute bottom-1 left-1 flex size-5 items-center justify-center rounded-full bg-black/60 text-white"><Play className="size-3" aria-hidden /></span>
    </span>;
}
