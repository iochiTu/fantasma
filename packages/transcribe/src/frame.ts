import type { SpeechEvent, SpeechJob, SpeechResult } from "./protocol";
import { SpeechError } from "./protocol";

const START_MS = 30_000;

/**
 * Writes down what is said in a file, in a hidden frame with the speech page (`page/`). The file stays in this browser.
 * Stopping the signal ends the work at once.
 */
export function transcribeFile(file: Blob, job: SpeechJob, { pageUrl, signal, onEvent }: { pageUrl: string; signal: AbortSignal; onEvent(event: SpeechEvent): void }): Promise<SpeechResult> {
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
        const listen = ({ data, source, origin }: MessageEvent<SpeechEvent | { type: "ready" }>) => {
            if (source !== frame.contentWindow || origin !== location.origin) return;
            if (data.type === "ready") {
                clearTimeout(timer);
                frame.contentWindow!.postMessage({ file, job }, location.origin);
            } else if (data.type === "done") finish(() => resolve(data.result));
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
