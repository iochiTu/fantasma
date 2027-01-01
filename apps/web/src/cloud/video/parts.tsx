import type { Video } from "@fantasmai/contracts";
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PackPrice, openBuyCredits } from "../billing";
import { refreshCredits } from "../credits";

/** What the parts of a video's page share (page.tsx, change.tsx). */

/** Does something the user asked for, and shows the video as it is then. Answers whether it worked. */
export type Act = (work: () => Promise<Video | void>) => Promise<boolean>;
export type Credits = (count: number) => string;
export type Part = { video: Video; busy: boolean; act: Act };

const stages = ["idea", "plan", "video"] as const;

/** A progress indicator, not links that would discard work. */
export function VideoSteps({ current }: { current: typeof stages[number] }) {
    const { t } = useTranslation("workbench");
    return <ol className="fm-stages">
        {stages.map((stage, index) => <li key={stage} aria-current={stage === current ? "step" : undefined}>
            <span aria-hidden>{index < stages.indexOf(current) ? <Check className="size-4" /> : index + 1}</span>
            {t(`cloud.video.stages.${stage}`)}
        </li>)}
    </ol>;
}

/** Two presses for what can't be taken back: the first one says what happens. */
export function Ask({ label, question, yes, no, disabled, onYes }: { label: string; question: string; yes: string; no: string; disabled?: boolean; onYes: () => void }) {
    const [asking, setAsking] = useState<boolean>(), first = useRef<HTMLButtonElement>(null);
    useEffect(() => { if (asking !== undefined) first.current?.focus(); }, [asking]);
    if (!asking) return <button ref={first} type="button" className="fm-b" data-plain disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
    return <div className="fm-stack" role="group" aria-label={label} onKeyDown={(event) => { if (event.key === "Escape") setAsking(false); }}>
        <p>{question}</p>
        <div className="fm-row">
            <button ref={first} type="button" className="fm-b" onClick={() => setAsking(false)}>{no}</button>
            <button type="button" className="fm-b" disabled={disabled} onClick={() => { setAsking(false); onYes(); }}>{yes}</button>
        </div>
    </div>;
}

/** Offers credits with what the smallest pack costs in money. */
export function AddCredits({ missing, credits }: { missing?: number; credits: Credits }) {
    const { t } = useTranslation(["workbench"]);
    useEffect(() => {
        // The user comes back from paying, in this tab or another.
        const back = () => { if (!document.hidden) void refreshCredits(); };
        document.addEventListener("visibilitychange", back);
        return () => document.removeEventListener("visibilitychange", back);
    }, []);
    return <>
        {missing ? <span>{t("cloud.video.tooDear", { credits: credits(missing) })}</span> : null}
        <button type="button" className="fm-b" data-main onClick={() => openBuyCredits()}>{t("cloud.video.addCredits")}</button>
        <PackPrice />
    </>;
}
