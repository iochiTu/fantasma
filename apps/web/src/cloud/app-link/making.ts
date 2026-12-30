import { payFor } from "./commands";
import { setActivity } from "./state";

/** What is being made for assistants in this tab, for the bar, Stop and read_app_project: canvases count theirs, the rest are runs. */

const counts = new Map<string, number>();
export function showMaking(what: string, count: number) {
    if (count) counts.set(what, count);
    else counts.delete(what);
    setActivity({ making: [...counts.values()].reduce((sum, value) => sum + value, 0) });
}

type Run = { left: number; controller: AbortController };
const runs = new Map<string, Run>();

const warn = (event: BeforeUnloadEvent) => event.preventDefault();

/** How many things are still to be made in this project for an assistant. */
export const makingIn = (projectId: string) => runs.get(projectId)?.left ?? 0;
export const isMakingAny = () => runs.size > 0;

/**
 * Makes `count` things of a project for a command, whose assistant pays for what is done with `signal`. `done` counts one off. Runs on
 * by itself: what goes wrong is noted where it happened (the shot, the take), so an assistant sees it when it reads the project.
 */
export function startMaking(projectId: string, commandId: string, count: number, work: (signal: AbortSignal, done: () => void) => Promise<void>) {
    const run: Run = { left: count, controller: new AbortController() };
    const show = () => showMaking(projectId, run.left);
    runs.set(projectId, run);
    show();
    if (runs.size === 1) window.addEventListener("beforeunload", warn);
    void work(payFor(run.controller.signal, commandId), () => { run.left = Math.max(1, run.left - 1); show(); })
        .catch((error: unknown) => { if (!run.controller.signal.aborted) console.warn("[assistants] not everything was made", projectId, error); })
        .finally(() => {
            runs.delete(projectId);
            showMaking(projectId, 0);
            if (!runs.size) window.removeEventListener("beforeunload", warn);
        });
}

export function stopRuns() {
    for (const { controller } of runs.values()) controller.abort(new DOMException("Stopped by the user", "AbortError"));
}

export const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
});

const LOOK_MS = 500;
/** Waits until nothing is being made, or for this long. */
export async function whileBusy(busy: () => boolean | Promise<boolean>, seconds: number | undefined, signal: AbortSignal) {
    for (const until = Date.now() + (seconds ?? 0) * 1000; Date.now() < until && await busy();) await pause(LOOK_MS, signal);
}

const AT_ONCE = 3;
/** Does the jobs a few at a time, each after the one it needs, or (`anyway`) would rather follow. One that fails doesn't stop the others; answers whether all worked. */
export async function inTurns<T extends { id: string; after?: string; anyway?: boolean }>(jobs: readonly T[], work: (job: T) => Promise<void>, signal: AbortSignal): Promise<boolean> {
    const waiting = [...jobs], results = new Map<string, boolean>(), named = new Set(jobs.map(({ id }) => id));
    let failed = false;
    const worker = async () => {
        while (waiting.length && !signal.aborted) {
            const index = waiting.findIndex(({ after }) => !after || !named.has(after) || results.has(after));
            if (index < 0) { await pause(LOOK_MS, signal); continue; }
            const [job] = waiting.splice(index, 1);
            // It starts from what the one before it ends with, which isn't there.
            if (job!.after && !job!.anyway && results.get(job!.after) === false) { results.set(job!.id, false); failed = true; continue; }
            try {
                await work(job!);
                results.set(job!.id, true);
            } catch (error) {
                signal.throwIfAborted();
                console.warn("[assistants] this wasn't made", job!.id, error);
                results.set(job!.id, false);
                failed = true;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, jobs.length) }, worker));
    signal.throwIfAborted();
    return !failed;
}

const RATE_WAIT_MS = 10_000;
/** The account makes a few things at a time; what comes too early waits for its turn. */
export async function whenThereIsRoom<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
    for (;;) {
        try { return await start(); } catch (error) {
            if ((error as { code?: unknown } | undefined)?.code !== "RATE_LIMITED") throw error;
            await pause(RATE_WAIT_MS, signal);
        }
    }
}
