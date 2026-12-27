import type { FacesJob, FacesResult } from "../src/faces";
import { FACE_MODEL } from "../src/models";
import { SpeechError, type FacesEvent } from "../src/protocol";
import { fetchModel } from "./cache";
import type { FacesReply, FacesRequest } from "./faces";

/** Has the worker look for the faces in a part of a video. */
export async function findFaces(file: Blob, { startSec, endSec, modelUrl }: FacesJob, emit: (event: FacesEvent) => void): Promise<FacesResult> {
    await fetchModel(FACE_MODEL, modelUrl, (loaded, total) => emit({ type: "download", loaded, total }));
    emit({ type: "prepare" });
    // Not a module: the library loads its runtime with importScripts.
    const worker = new Worker(new URL("./faces.js", location.href));
    try {
        return await new Promise((resolve, reject) => {
            worker.onerror = (event) => reject(new Error(event.message || "The face model couldn't start"));
            worker.onmessage = ({ data }: MessageEvent<FacesReply>) => {
                if (data.type === "ready") emit({ type: "progress", progress: 0 });
                else if (data.type === "progress") emit(data);
                else if (data.type === "done") resolve(data.result);
                else reject(data.unreadable ? new SpeechError("unreadable", data.message) : new Error(data.message));
            };
            worker.postMessage({ file, startSec, endSec, modelUrl } satisfies FacesRequest);
        });
    } finally {
        worker.terminate();
    }
}
