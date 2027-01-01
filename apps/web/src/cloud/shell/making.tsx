import type { GenerationJob, VideoSummary } from "@fantasmai/contracts";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { refreshActiveJobs, stopJob, useActiveJobs } from "../active-jobs";
import { useActiveAgentRender } from "../agent-renders/state";
import { lookAtVideos, useVideos, videosApi } from "../video/api";
import { makingPart } from "../video/state";
import "../video/fm.css";
import "./shell.css";
import { today } from "./state";

/** How far a video is, in a few words. */
export function useProgressText() {
    const { t } = useTranslation(["workbench"]);
    return ({ status, step, made }: VideoSummary) => {
        if (status === "writing" || !made) return t("cloud.today.part.writing");
        const { part, done, all } = makingPart({ step, made });
        return t(`cloud.today.part.${part}`, { done, all });
    };
}

/** "2 being made": there only while it is true. Opens a list with Stop. A video's own pictures and clips count as that one video. `style`: on an open canvas. */
export function Making({ style }: { style?: React.CSSProperties }) {
    const { t } = useTranslation(["workbench", "common", "story", "errors"]);
    const videos = today(useVideos(true).data?.videos ?? [], Date.now()).making, jobs = useActiveJobs().filter(({ videoId }) => !videoId);
    const here = useActiveAgentRender(), progress = useProgressText(), [open, setOpen] = useState(false), [stopping, setStopping] = useState<string>();
    const count = videos.length + jobs.length;
    if (!count) return null;
    const stop = async (id: string, work: () => Promise<unknown>) => {
        setStopping(id);
        try { await work(); } catch (error) {
            toast.error(error instanceof Error && error.message ? error.message : t("errors:INTERNAL"), workbenchMessageOptions.error);
        } finally { setStopping(undefined); }
    };
    const stopButton = (id: string, work: () => Promise<unknown>) => <button type="button" className="fm-link" disabled={stopping === id} onClick={() => void stop(id, work)}>{t(stopping === id ? "common:jobs.stopping" : "common:jobs.stop")}</button>;
    const state = (job: GenerationJob) => here?.jobId === job.id ? t("cloud.agents.render.progress", { percent: Math.round(here.progress * 100) }) : t(`story:status.${job.status}`);
    return <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { void refreshActiveJobs(); lookAtVideos(); } }}>
        <PopoverTrigger asChild><button type="button" className={`${style ? "fm " : ""}fm-bar-b`} style={style && { ...style, background: "none" }}>{t("cloud.shell.making", { count })}</button></PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="fm fm-menu fm-making">
            <h2>{t("cloud.today.making")}</h2>
            <ul>
                {videos.map((video) => <li key={video.id}>
                    <Link to={`/made/${encodeURIComponent(video.storyId)}`} onClick={() => setOpen(false)}><strong className="line-clamp-2">{video.title}</strong><span className="fm-quiet fm-small block">{progress(video)}</span></Link>
                    {stopButton(video.id, async () => { await videosApi.stop(video.id); lookAtVideos(); })}
                </li>)}
                {jobs.map((job) => <li key={job.id}>
                    <div><strong>{t(`common:jobs.kinds.${job.kind}`)}</strong><span className="fm-quiet fm-small line-clamp-2">{[state(job), ...(job.prompt ? [job.prompt] : [])].join(" · ")}</span></div>
                    {stopButton(job.id, () => stopJob(job.id))}
                </li>)}
            </ul>
        </PopoverContent>
    </Popover>;
}
