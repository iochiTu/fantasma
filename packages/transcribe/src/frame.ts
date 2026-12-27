import type { FacesJob, FacesResult } from "./faces";
import { SpeechError, type FacesEvent, type SoundsEvent, type SpeechEvent, type SpeechJob, type SpeechResult } from "./protocol";
import type { SoundsJob, SoundsResult } from "./sounds";

const START_MS = 30_000;

type Options<Event> = { pageUrl: string; signal: AbortSignal; onEvent(event: Event): void };

/** Writes down what is said in a file. */
export const transcribeFile = (file: Blob, job: SpeechJob, options: Options<SpeechEvent>) => runFrame<SpeechEvent, SpeechResult>(file, job, options);
/** Finds the faces in a part of a video. */
export const findFaces = (file: Blob, job: FacesJob, options: Options<FacesEvent>) => runFrame<FacesEvent, FacesResult>(file, job, options);

/** Listens for how people react, and loud action, in a file. */
export const findSounds = (file: Blob, job: SoundsJob, options: Options<SoundsEvent>) => runFrame<SoundsEvent, SoundsResult>(file, job, options);

/** Does one job in a hidden frame with the speech page (`page/`). The file stays in this browser. Stopping the signal ends the work at once. */
function runFrame<Event extends SpeechEvent | FacesEvent | SoundsEvent, Result>(file: Blob, job: object, { pageUrl, signal, onEvent }: Options<Event>): Promise<Result> {
    return new Promise((resolve, reject) => {
        const frame = document.createElement("iframe");
        const finish = (settle: () => void) => {
            clearTimeout(timer);
            window.removeEventListener("message", listen);
            signal.removeEventListener("abort", abort);
            frame.remove();
            settle();
        };
        const abort = () => finish(() => reject(signal.reason));
        const listen = ({ data, source, origin }: MessageEvent<Event | { type: "ready" }>) => {
            if (source !== frame.contentWindow || origin !== location.origin) return;
            if (data.type === "ready") {
                clearTimeout(timer);
                frame.contentWindow!.postMessage({ file, job }, location.origin);
            } else if (data.type === "done") finish(() => resolve(data.result as Result));
            else if (data.type === "error") finish(() => reject(new SpeechError(data.code, data.message)));
            else onEvent(data);
        };
        const timer = setTimeout(() => finish(() => reject(new SpeechError("failed", "The speech page didn't start"))), START_MS);
        if (signal.aborted) return abort();
        signal.addEventListener("abort", abort, { once: true });
        window.addEventListener("message", listen);
        frame.hidden = true;
        frame.title = "Speech";
        frame.src = pageUrl;
        document.body.append(frame);
    });
}
