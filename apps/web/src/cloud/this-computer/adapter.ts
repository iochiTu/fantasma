import type { LocalJobRequest, LocalModel } from "@fantasmai/contracts";
import { ModelExecutionError, type ModelMediaInput } from "@infinite-canvas/shared/model-http";
import { t } from "@workbench/lib/i18n";
import type { ModelAdapter } from "@workbench/services/api/models/types";
import { cancelOnStop, referenceBlob, stopWatching, uploadableImage } from "../models";
import { LocalAppError, readFile, readJob, removeJob, sendPicture, startJob } from "./client";
import { THIS_COMPUTER_ID, localImageJob, localModelValue, localVideoJob, picturesProblem } from "./models";
import { localModelNamed, lookAtThisComputer } from "./state";

function failure(error: unknown, signal?: AbortSignal): Error {
    signal?.throwIfAborted();
    if (error instanceof ModelExecutionError) return error;
    if (error instanceof LocalAppError) {
        // The settings page then says what is wrong, and a model that isn't ready any more is no longer offered.
        if (error.code === "unreachable" || error.code === "not_ready") void lookAtThisComputer();
        return new ModelExecutionError("MODEL_FAILED", error.message);
    }
    console.error("[this computer] generation failed", error);
    return new ModelExecutionError("MODEL_FAILED", t("workbench:cloud.thisComputer.errors.failed"));
}
const say = (key: "tooManyPictures" | "onlyFrames" | "noMedia", model: LocalModel) => new ModelExecutionError("MODEL_FAILED", t(`workbench:cloud.thisComputer.errors.${key}`, { model: model.name, most: model.references }));

function modelFor(id: string): LocalModel {
    const model = localModelNamed(localModelValue(id));
    if (!model) throw new LocalAppError("not_ready");
    return model;
}

const send = (images: ModelMediaInput[], signal?: AbortSignal) => Promise.all(images.map(async (media) => sendPicture(await uploadableImage(await referenceBlob(media, signal)), signal)));

/** The request isn't stopped halfway: once the local app has it there is a job to remove, which needs its id. */
async function start(request: LocalJobRequest, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const job = await startJob(request);
    if (signal?.aborted) removeJob(job.id);
    signal?.throwIfAborted();
    return job.id;
}

/** The file of a job, once there is one. Undefined while it is still being made. */
async function resultOf(id: string, signal?: AbortSignal): Promise<Blob | undefined> {
    const { status, error } = await readJob(id, signal);
    if (status === "queued" || status === "running") return undefined;
    if (status !== "succeeded") throw status === "canceled" ? new ModelExecutionError("MODEL_FAILED", t("workbench:cloud.models.canceled")) : new LocalAppError("failed", error);
    const file = await readFile(id, signal);
    removeJob(id);
    return file;
}

/** Runs the models of the "This computer" channel in the local app; every other channel goes on as before. */
export function withLocalModels(inner: ModelAdapter): ModelAdapter {
    const isHere = ({ groupId }: { groupId?: string }) => groupId === THIS_COMPUTER_ID;
    return {
        ...inner,
        async generateImages(request, options) {
            if (!isHere(request.call)) return inner.generateImages(request, options);
            const signal = options?.signal;
            try {
                const model = modelFor(request.call.model), problem = picturesProblem(model, request.images.length);
                if (problem) throw say(problem, model);
                // The canvas takes a result only for an item that waits for it.
                await options?.beforeSubmit?.();
                const job = localImageJob(model, request.prompt, await send(request.images, signal), request.options), made: string[] = [];
                while (made.length < Math.max(1, Math.floor(request.options.count) || 1)) {
                    const id = await start(job, signal);
                    let file: Blob | undefined;
                    // Nobody could find it again after the wait, so it doesn't go on without it.
                    try { while (!file) file = await resultOf(id, signal); } catch (error) { removeJob(id); throw error; }
                    made.push(URL.createObjectURL(file));
                }
                return made;
            } catch (error) {
                if (!signal?.aborted) options?.onTerminal?.();
                throw failure(error, signal);
            }
        },
        async createVideoTask(request, options) {
            if (!isHere(request.call)) return inner.createVideoTask(request, options);
            const signal = options?.signal;
            try {
                const model = modelFor(request.call.model), problem = picturesProblem(model, request.images.length, request.options.mode);
                if (request.videos?.length || request.audios?.length) throw say("noMedia", model);
                if (problem) throw say(problem, model);
                const id = await start(localVideoJob(model, request.prompt, await send(request.images, signal), request.options), signal);
                cancelOnStop(id, signal, removeJob);
                return { id };
            } catch (error) { throw failure(error, signal); }
        },
        async queryVideoTask(request, options) {
            if (!isHere(request.call)) return inner.queryVideoTask(request, options);
            const { taskId: id } = request, signal = options?.signal;
            cancelOnStop(id, signal, removeJob);
            try {
                // This waits in the local app: the workbench asks 120 times, and a clip here can take longer than 120 quick questions.
                const blob = await resultOf(id, signal);
                if (!blob) return { status: "pending" };
                stopWatching(id, signal);
                return { status: "completed", result: { blob, mimeType: blob.type } };
            } catch (error) {
                const problem = failure(error, signal);
                // Not there for a moment (closed, asleep) isn't the end of it; anything else is.
                if (error instanceof LocalAppError && error.code === "unreachable") throw problem;
                return { status: "failed", error: problem.message };
            }
        },
    };
}
