import { CAPTION_LOOKS, captionWordSpans } from "@fantasmai/contracts";
import { useMemo, useSyncExternalStore } from "react";

/** Pictures made for the landing page (packages/workbench/public/landing). */
export type LandingImage =
    | "reel-ad"
    | "reel-drama"
    | "reel-story"
    | "reel-character"
    | "reel-tips"
    | "series-ep1"
    | "series-ep2"
    | "clip-source";

const WORD_MS = 380;
/** Beats the whole line stays up before it starts again. */
const HOLD_BEATS = 5;

/** One clock for everything that moves on the page, so a beat redraws only the captions and waves that show it. */
let beat = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)");
const tell = () => listeners.forEach((listener) => listener());

function setPace() {
    clearInterval(timer);
    if (reducedMotion().matches) {
        beat = 0;
        tell();
    } else timer = setInterval(() => { if (!document.hidden) { beat += 1; tell(); } }, WORD_MS);
}

function onBeat(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) {
        reducedMotion().addEventListener("change", setPace);
        setPace();
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        reducedMotion().removeEventListener("change", setPace);
        clearInterval(timer);
    };
}

/** Counts up while the page is visible; stays at 0 for people who asked for less motion. */
export function useBeat(): number {
    return useSyncExternalStore(onBeat, () => beat);
}

/** Where a line is in its loop: which word is lit, and how much of it has been said (0–1). */
function useSpokenLine(text: string, offset: number) {
    const words = useMemo(() => captionWordSpans({ text, startSec: 0, endSec: 4 }), [text]);
    const active = (useBeat() + offset) % (words.length + HOLD_BEATS);
    return { words, active, said: Math.min(1, (active + 1) / words.length) };
}

function CaptionWords({ words, active, className = "" }: { words: ReturnType<typeof captionWordSpans>; active: number; className?: string }) {
    return <span className={`landing-caption ${className}`}>
        {words.map((word, index) => <span key={index}>
            {word.leadingSpace ? " " : ""}
            <span className="landing-word" style={index === active ? { color: CAPTION_LOOKS.viral.highlightColor, scale: "1.08" } : undefined}>{word.text}</span>
        </span>)}
    </span>;
}

/** A line in the app's "viral" caption look, one word lit at a time as in a finished video. */
export function LiveCaption({ text, offset = 0, className }: { text: string; offset?: number; className?: string }) {
    return <CaptionWords {...useSpokenLine(text, offset)} className={className} />;
}

/** A vertical video: a slowly moving picture with its line captioned word by word. `offset` keeps several from moving in step. */
export function Phone({ image, label, line, lang, offset = 0, className = "", captionClassName = "text-lg sm:text-xl", objectPosition = "center", lazy = false }: {
    image: LandingImage; label?: string; line: string; lang?: string; offset?: number; className?: string; captionClassName?: string; objectPosition?: string; lazy?: boolean;
}) {
    const { words, active, said } = useSpokenLine(line, offset);
    return <figure className={`relative isolate m-0 aspect-9/16 overflow-hidden rounded-[1.5rem] bg-[var(--ink)] ring-1 ring-white/18 ${className}`}>
        <img src={`/landing/${image}.webp`} alt="" loading={lazy ? "lazy" : "eager"} style={{ objectPosition }}
            className="landing-drift absolute inset-0 -z-10 size-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-linear-to-t from-black/80 via-black/10 to-black/35" />
        {label ? <figcaption className="absolute top-3 left-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">{label}</figcaption> : null}
        <p lang={lang} className={`absolute inset-x-[6%] bottom-[14%] text-center leading-[1.12] font-extrabold text-balance text-white ${captionClassName}`}>
            <CaptionWords words={words} active={active} />
        </p>
        <div aria-hidden className="absolute inset-x-[8%] bottom-[4%] h-1 overflow-hidden rounded-full bg-white/20">
            {/* Slides forward word by word, and jumps back when the line starts again. */}
            <span className={`block h-full rounded-full bg-[var(--sun)] ${active ? "transition-transform duration-300" : ""}`} style={{ transform: `translateX(${(said - 1) * 100}%)` }} />
        </div>
    </figure>;
}
