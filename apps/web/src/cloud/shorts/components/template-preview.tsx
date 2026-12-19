import { ArrowRight, Loader2, Music, Square, Volume2, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { recommendedBgmForTemplate, useAudioPreview } from "../audio-library";
import { QUICK_TEMPLATE_IDS, type TemplateText } from "../templates";
import { bgmLabelKey } from "./builtin-audio-picker";

export type QuickTemplateId = (typeof QUICK_TEMPLATE_IDS)[number];

type BeatKey = `cloud.shorts.templates.${TemplateText}`;

const BEAT_LINE_KEYS: Record<QuickTemplateId, readonly [BeatKey, BeatKey, BeatKey]> = {
    drama: ["cloud.shorts.templates.arrivalLine", "cloud.shorts.templates.replyLine", "cloud.shorts.templates.twistLine"],
    faceless: ["cloud.shorts.templates.hookLine", "cloud.shorts.templates.clearLine", "cloud.shorts.templates.resultLine"],
    ad: ["cloud.shorts.templates.revealLine", "cloud.shorts.templates.detailLine", "cloud.shorts.templates.offerLine"],
    animation: ["cloud.shorts.templates.sparkLine", "cloud.shorts.templates.rescueLine", "cloud.shorts.templates.glowLine"],
    presenter: ["cloud.shorts.templates.welcomeLine", "cloud.shorts.templates.tipLine", "cloud.shorts.templates.signoffLine"],
};

const STAGE_GRADIENTS: Record<QuickTemplateId, readonly [string, string, string]> = {
    drama: [
        "from-rose-950 via-slate-900 to-zinc-950",
        "from-indigo-950 via-slate-900 to-rose-950",
        "from-zinc-950 via-red-950 to-amber-950",
    ],
    faceless: [
        "from-slate-900 via-stone-900 to-zinc-950",
        "from-amber-950 via-stone-900 to-slate-950",
        "from-emerald-950 via-slate-900 to-zinc-950",
    ],
    ad: [
        "from-amber-900 via-orange-950 to-zinc-950",
        "from-emerald-950 via-teal-950 to-slate-950",
        "from-rose-950 via-amber-950 to-zinc-950",
    ],
    animation: [
        "from-violet-950 via-indigo-950 to-slate-950",
        "from-cyan-950 via-blue-950 to-violet-950",
        "from-fuchsia-950 via-purple-950 to-slate-950",
    ],
    presenter: [
        "from-sky-950 via-slate-900 to-zinc-950",
        "from-slate-900 via-cyan-950 to-zinc-950",
        "from-indigo-950 via-slate-900 to-slate-950",
    ],
};

const BEAT_MOTION = [
    "scale-100 translate-x-0 translate-y-0",
    "scale-110 -translate-x-1 -translate-y-1",
    "scale-105 translate-x-1 translate-y-0.5",
] as const;

function StageArtwork({ templateId, beat }: { templateId: QuickTemplateId; beat: number }) {
    if (templateId === "drama") {
        return <svg viewBox="0 0 90 130" aria-hidden className="absolute inset-0 size-full opacity-55">
            <circle cx={beat === 1 ? "62" : "28"} cy="34" r="18" fill="rgba(251,113,133,0.22)" />
            <circle cx="30" cy="54" r="11" fill="rgba(255,255,255,0.22)" />
            <path d="M12 95 C14 73, 46 73, 48 95 Z" fill="rgba(255,255,255,0.18)" />
            <circle cx="62" cy="52" r="11" fill="rgba(255,255,255,0.3)" />
            <path d="M44 95 C46 71, 78 71, 80 95 Z" fill="rgba(255,255,255,0.24)" />
        </svg>;
    }
    if (templateId === "ad") {
        return <svg viewBox="0 0 90 130" aria-hidden className="absolute inset-0 size-full opacity-60">
            <circle cx="45" cy="54" r="24" fill="rgba(251,191,36,0.2)" />
            <rect x="31" y="34" width="28" height="38" rx="7" fill="rgba(255,255,255,0.22)" stroke="rgba(255,255,255,0.35)" />
            <ellipse cx="45" cy="78" rx="22" ry="5" fill="rgba(255,255,255,0.18)" />
        </svg>;
    }
    if (templateId === "animation") {
        return <svg viewBox="0 0 90 130" aria-hidden className="absolute inset-0 size-full opacity-60">
            <path d="M-5 25 L95 5 M-5 60 L95 35 M-5 95 L95 70" stroke="rgba(167,243,208,0.2)" strokeWidth="1.5" />
            <circle cx="45" cy="50" r="16" fill="rgba(192,132,252,0.28)" />
            <path d="M45 30 L50 45 L66 47 L53 56 L57 71 L45 62 L33 71 L37 56 L24 47 L40 45 Z" fill="rgba(255,255,255,0.24)" />
        </svg>;
    }
    if (templateId === "presenter") {
        return <svg viewBox="0 0 90 130" aria-hidden className="absolute inset-0 size-full opacity-55">
            <circle cx="45" cy="44" r="12" fill="rgba(186,230,253,0.3)" />
            <path d="M23 92 C25 65, 65 65, 67 92 Z" fill="rgba(186,230,253,0.22)" />
            <rect x="14" y="18" width="62" height="68" rx="6" fill="none" stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
        </svg>;
    }
    return <svg viewBox="0 0 90 130" aria-hidden className="absolute inset-0 size-full opacity-55">
        <polygon points="45,10 80,100 10,100" fill="rgba(255,255,255,0.09)" />
        <rect x="20" y="42" width="50" height="30" rx="5" fill="rgba(255,255,255,0.16)" />
        <circle cx="32" cy="53" r="4" fill="rgba(251,191,36,0.45)" />
    </svg>;
}

export function TemplatePreviewCard({
    templateId,
    icon: Icon,
    title,
    description,
    durationLabel,
    disabled,
    saving,
    onSelect,
}: {
    templateId: QuickTemplateId;
    icon: LucideIcon;
    title: string;
    description: string;
    durationLabel: string;
    disabled?: boolean;
    saving?: boolean;
    onSelect: () => void;
}) {
    const { t } = useTranslation("workbench");
    const { playingId, toggle: toggleAudio } = useAudioPreview();
    const bgmId = recommendedBgmForTemplate(templateId);
    const bgmLabel = t(bgmLabelKey(bgmId));
    const playing = playingId === bgmId;

    const [beatIndex, setBeatIndex] = useState(0);
    const [reducedMotion, setReducedMotion] = useState(
        () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    );

    useEffect(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
        const query = window.matchMedia("(prefers-reduced-motion: reduce)");
        const sync = () => setReducedMotion(query.matches);
        sync();
        query.addEventListener("change", sync);
        return () => query.removeEventListener("change", sync);
    }, []);

    useEffect(() => {
        if (reducedMotion) return;
        const timer = setInterval(() => {
            setBeatIndex((prev) => (prev + 1) % 3);
        }, 2200);
        return () => clearInterval(timer);
    }, [reducedMotion]);

    const gradient = STAGE_GRADIENTS[templateId][beatIndex]!;
    const motionClass = reducedMotion ? "scale-100" : BEAT_MOTION[beatIndex]!;
    const lineText = t(BEAT_LINE_KEYS[templateId][beatIndex]!);
    const viralCaption = templateId === "ad" || templateId === "animation";

    return <div className="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/50 hover:shadow-sm">
        <button
            type="button"
            disabled={disabled}
            onClick={onSelect}
            className="flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
            <div className="relative aspect-[9/13] w-full overflow-hidden bg-zinc-950 text-white">
                <div className={`absolute inset-0 bg-gradient-to-br transition-all duration-700 ${gradient} ${motionClass}`} />
                <div className={`absolute inset-0 transition-transform duration-[2200ms] ease-out ${motionClass}`}>
                    <StageArtwork templateId={templateId} beat={beatIndex} />
                </div>

                <div className="absolute inset-x-2 top-2 flex gap-1">
                    {[0, 1, 2].map((seg) => (
                        <span key={seg} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30">
                            <span className={`block h-full rounded-full bg-white transition-all duration-500 ${seg <= beatIndex ? "w-full" : "w-0"}`} />
                        </span>
                    ))}
                </div>

                <span className="absolute left-2 top-4 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white/90 backdrop-blur-xs">
                    9:16 · {durationLabel}
                </span>

                <div className={`pointer-events-none absolute inset-x-2 flex justify-center ${viralCaption ? "top-1/2 -translate-y-1/2" : "bottom-2.5"}`}>
                    <span className={viralCaption
                        ? "line-clamp-2 text-center text-xs font-extrabold leading-tight text-yellow-300 drop-shadow-[0_1.5px_0_rgba(0,0,0,0.95)]"
                        : "line-clamp-2 rounded bg-black/65 px-2 py-0.5 text-center text-[11px] font-semibold leading-snug text-white backdrop-blur-xs"}>
                        {lineText}
                    </span>
                </div>
            </div>

            <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                <div className="flex items-center gap-1.5">
                    <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                        {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Icon className="size-3.5" aria-hidden />}
                    </span>
                    <span className="truncate text-xs font-semibold text-foreground">{title}</span>
                </div>
                <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">{description}</p>
                <div className="mt-auto flex items-center justify-between gap-1 pt-1 text-[10px]">
                    <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-muted px-1.5 py-0.5 text-muted-foreground">
                        <Music className="size-2.5 shrink-0" aria-hidden />
                        <span className="truncate">{bgmLabel}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary">
                        <span>{t("cloud.shorts.home.remixTemplate")}</span>
                        <ArrowRight className="size-2.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </span>
                </div>
            </div>
        </button>

        <button
            type="button"
            disabled={disabled}
            aria-label={t(playing ? "cloud.shorts.audioLibrary.previewStop" : "cloud.shorts.audioLibrary.previewPlay", { name: bgmLabel })}
            onClick={() => toggleAudio(bgmId)}
            className="absolute right-2 top-3.5 z-10 inline-flex size-7 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-xs transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
            {playing ? <Square className="size-3" aria-hidden /> : <Volume2 className="size-3.5" aria-hidden />}
        </button>
    </div>;
}
