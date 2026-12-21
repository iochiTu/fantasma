import { generationJobListSchema, type GenerationJob } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { formatNumber } from "@fantasmai/i18n";
import { LoaderCircle, Square } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useActiveAgentRender } from "./agent-renders/state";
import { cloudFetch, cloudJson } from "./api";
import { refreshCredits } from "./credits";

let activeJobs: GenerationJob[] = [];
const listeners = new Set<() => void>();
let pollingTimer: ReturnType<typeof setTimeout> | undefined;
let mountedCount = 0;

function notify() {
    listeners.forEach((listener) => listener());
}

export async function refreshActiveJobs(): Promise<void> {
    try {
        const { jobs } = await cloudJson("/v1/generations?status=active&limit=20", generationJobListSchema);
        activeJobs = jobs;
        notify();
    } catch {
        // Ignore transient offline errors; next poll retries.
    } finally {
        scheduleNext();
    }
}

function scheduleNext() {
    clearTimeout(pollingTimer);
    if (mountedCount <= 0) return;
    const delay = activeJobs.length > 0 ? 4_000 : 25_000;
    pollingTimer = setTimeout(() => {
        if (document.visibilityState === "visible") void refreshActiveJobs();
        else scheduleNext();
    }, delay);
}

function useActiveJobs(): GenerationJob[] {
    useEffect(() => {
        mountedCount++;
        if (mountedCount === 1) void refreshActiveJobs();
        const onVisible = () => { if (document.visibilityState === "visible") void refreshActiveJobs(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            mountedCount--;
            document.removeEventListener("visibilitychange", onVisible);
            if (mountedCount <= 0) clearTimeout(pollingTimer);
        };
    }, []);
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => activeJobs,
    );
}

/** Compact top-bar indicator visible only while cloud jobs are queued/running, with one-click Stop/Cancel. */
export function ActiveJobsIndicator({ style }: { style?: CSSProperties }) {
    const { t, i18n } = useTranslation(["common", "story", "workbench"]);
    const jobs = useActiveJobs();
    const here = useActiveAgentRender();
    const [stopping, setStopping] = useState<string>();
    if (!jobs.length) return null;

    const stop = async (id: string) => {
        setStopping(id);
        try {
            await cloudFetch(`/v1/generations/${encodeURIComponent(id)}/cancel`, { method: "POST" });
            await Promise.all([refreshActiveJobs(), refreshCredits()]);
        } finally {
            setStopping(undefined);
        }
    };

    return (
        <Popover onOpenChange={(open) => { if (open) void refreshActiveJobs(); }}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    style={style}
                    aria-label={t("jobs.title")}
                    title={t("jobs.active", { count: jobs.length })}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-background/60 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                >
                    <LoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden />
                    <span className="hidden tabular-nums sm:inline">{t("jobs.active", { count: jobs.length })}</span>
                    <span className="tabular-nums sm:hidden">{formatNumber(i18n.language, jobs.length)}</span>
                </button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="workbench-dialog z-[1000] w-80 p-3">
                <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-sm font-semibold">{t("jobs.title")}</h3>
                    <span className="text-xs text-muted-foreground tabular-nums">{jobs.length}</span>
                </div>
                <ul className="max-h-64 divide-y divide-border overflow-y-auto">
                    {jobs.map((job) => (
                        <li key={job.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                            <div className="min-w-0 flex-1">
                                <p className="font-medium text-foreground">
                                    {t(`jobs.kinds.${job.kind}`)} · {here?.jobId === job.id
                                        ? t("workbench:cloud.agents.render.progress", { percent: Math.round(here.progress * 100) })
                                        : t(`story:status.${job.status}`)}
                                </p>
                                {job.prompt ? <p className="truncate text-muted-foreground">{job.prompt}</p> : null}
                            </div>
                            <Button type="button" size="xs" variant="ghost" className="shrink-0 text-destructive hover:text-destructive" disabled={stopping === job.id} onClick={() => void stop(job.id)}>
                                <Square className="size-3 fill-current" aria-hidden />
                                {stopping === job.id ? t("jobs.stopping") : t("jobs.stop")}
                            </Button>
                        </li>
                    ))}
                </ul>
            </PopoverContent>
        </Popover>
    );
}
