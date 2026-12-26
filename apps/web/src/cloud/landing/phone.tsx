import { CAPTION_LOOKS, captionWordSpans } from "@fantasmai/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

/** The app's example pictures (packages/workbench/public/studio). */
export type StudioImage = "citrus" | "coast" | "orbit" | "plush" | "rush" | "silk";

const WORD_MS = 380;
/** Beats the whole line stays up before it starts again. */
const HOLD_BEATS = 5;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)");
function onReducedMotionChange(changed: () => void) {
    const query = reducedMotion();
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
}

/** Counts up while the page is visible; stays at 0 for people who asked for less motion. */
export function useBeat(ms = WORD_MS): number {
    const reduced = useSyncExternalStore(onReducedMotionChange, () => reducedMotion().matches);
    const [beat, setBeat] = useState(0);
    useEffect(() => {
        if (reduced) return setBeat(0);
        const timer = setInterval(() => { if (!document.hidden) setBeat((value) => value + 1); }, ms);
        return () => clearInterval(timer);
    }, [reduced, ms]);
    return beat;
}

/** A line in the app's "viral" caption look, one word lit at a time as in a finished video. */
export function LiveCaption({ text, beat, className = "" }: { text: string; beat: number; className?: string }) {
    const words = useMemo(() => captionWordSpans({ text, startSec: 0, endSec: 4 }), [text]);
    const active = beat % (words.length + HOLD_BEATS);
    return <span className={`landing-caption ${className}`}>
        {words.map((word, index) => <span key={index}>
            {word.leadingSpace ? " " : ""}
            <span className="landing-word" style={index === active ? { color: CAPTION_LOOKS.viral.highlightColor, scale: "1.08" } : undefined}>{word.text}</span>
        </span>)}
    </span>;
}

/** A vertical video as it looks when it's done: a slowly moving picture with its caption. An illustration, not a player. */
export function Phone({ image, label, line, beat, className = "", captionClassName = "text-xl", lazy = false }: {
    image: StudioImage; label?: string; line: string; beat: number; className?: string; captionClassName?: string; lazy?: boolean;
}) {
    return <figure className={`relative isolate m-0 aspect-9/16 overflow-hidden rounded-[1.4rem] bg-[#0b1020] ring-1 ring-white/20 ${className}`}>
        <img src={`/studio/${image}.webp`} alt="" loading={lazy ? "lazy" : "eager"} className="landing-drift absolute inset-0 -z-10 size-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-linear-to-t from-black/70 via-black/5 to-black/25" />
        {label ? <figcaption className="absolute top-3 left-3 rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium text-white">{label}</figcaption> : null}
        <p className={`absolute inset-x-3 bottom-[16%] text-center leading-[1.12] font-extrabold text-balance text-white ${captionClassName}`}>
            <LiveCaption text={line} beat={beat} />
        </p>
    </figure>;
}
