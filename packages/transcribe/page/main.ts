/**
 * The speech page. It does one job, writing down what is said or finding the faces, and sends back the result, in either of two homes:
 * - in the web app, inside a hidden frame of the same site (../src/frame.ts), which posts it a file;
 * - in the local agent's own browser, where it asks for `job` and `file/<id>` over 127.0.0.1 and reports to `event`.
 * It is a page of its own because only this one may run WebAssembly and use several cores (its headers say so).
 */
import type { FacesJob } from "../src/faces";
import { SpeechError, type FacesEvent, type SpeechEvent, type SpeechJob } from "../src/protocol";
import { transcribe } from "./engine";
import { findFaces } from "./find-faces";

type Job = SpeechJob | FacesJob;
type Event = SpeechEvent | FacesEvent;

async function run(file: () => Promise<Blob>, job: Job, emit: (event: Event) => void | Promise<void>) {
    // In order: the last event ends the job.
    let sent: Promise<unknown> = Promise.resolve();
    const send = (event: Event) => { sent = sent.then(() => emit(event)); return sent; };
    const tell = (event: Event) => void send(event).catch(() => undefined);
    try {
        await send("find" in job ? { type: "done", result: await findFaces(await file(), job, tell) } : { type: "done", result: await transcribe(await file(), job, tell) });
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
    await run(async () => {
        const response = await fetch(`file/${encodeURIComponent(file)}`);
        if (!response.ok) throw new SpeechError("unreadable", "The file couldn't be read");
        return response.blob();
    }, { ...job, modelUrl: new URL(job.modelUrl, location.href).href }, post);
}
