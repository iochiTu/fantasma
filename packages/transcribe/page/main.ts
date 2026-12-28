/**
 * The speech page. It does one job, writing down what is said, finding the faces or the cuts, or listening for sounds, and sends back the result, in either of two homes:
 * - in the web app, inside a hidden frame of the same site (../src/frame.ts), which posts it a file;
 * - in the local agent's own browser, where it asks for `job` and its file over 127.0.0.1 and reports to `event`.
 * It is a page of its own because only this one may run WebAssembly and use several cores (its headers say so).
 */
import type { CutsJob } from "../src/cuts";
import type { FacesJob } from "../src/faces";
import { localFiles } from "../src/local-files";
import { SpeechError, type CutsEvent, type FacesEvent, type SoundsEvent, type SpeechEvent, type SpeechJob } from "../src/protocol";
import type { SoundsJob } from "../src/sounds";
import { transcribe } from "./engine";
import { findCuts } from "./find-cuts";
import { findFaces } from "./find-faces";
import { findSounds } from "./find-sounds";

type Job = SpeechJob | FacesJob | SoundsJob | CutsJob;
type Event = SpeechEvent | FacesEvent | SoundsEvent | CutsEvent;

async function run(file: () => Promise<Blob>, job: Job, emit: (event: Event) => void | Promise<void>) {
    // In order: the last event ends the job.
    let sent: Promise<unknown> = Promise.resolve();
    const send = (event: Event) => { sent = sent.then(() => emit(event)); return sent; };
    const tell = (event: Event) => void send(event).catch(() => undefined);
    try {
        const media = await file();
        if (!("find" in job)) await send({ type: "done", result: await transcribe(media, job, tell) });
        else if (job.find === "faces") await send({ type: "done", result: await findFaces(media, job, tell) });
        else if (job.find === "cuts") await send({ type: "done", result: await findCuts(media, job, tell) });
        else await send({ type: "done", result: await findSounds(media, job, tell) });
    } catch (error) {
        await send({ type: "error", code: error instanceof SpeechError ? error.code : "failed", message: error instanceof Error ? error.message : String(error) });
    }
}

if (window.parent !== window) {
    window.addEventListener("message", ({ data, origin, source }: MessageEvent<{ file: Blob; job: Job }>) => {
        if (origin !== location.origin || source !== window.parent) return;
        void run(async () => data.file, data.job, (event) => window.parent.postMessage(event, location.origin));
    }, { once: true });
    window.parent.postMessage({ type: "ready" }, location.origin);
} else {
    const post = async (event: Event | { type: "alive" }) => {
        const response = await fetch("event", { method: "POST", body: JSON.stringify(event) });
        if (!response.ok) throw new Error("The agent has stopped");
    };
    setInterval(() => void post({ type: "alive" }).catch(() => undefined), 5_000);
    const { file, ...job } = await (await fetch("job")).json() as Job & { file: string };
    await run(() => localFiles()(file).catch(() => { throw new SpeechError("unreadable", "The file couldn't be read"); }), "modelUrl" in job ? { ...job, modelUrl: new URL(job.modelUrl, location.href).href } : job, post);
}
