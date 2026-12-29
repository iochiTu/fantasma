import {
    THIS_COMPUTER_ADDRESS, THIS_COMPUTER_LIMITS, THIS_COMPUTER_VERSION, localErrorSchema, localJobStateSchema, localStatusSchema, localUploadSchema,
    type LocalError, type LocalJobRequest, type LocalJobState, type LocalStatus,
} from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";

/** The local app didn't do it. `unreachable`: it isn't running, or the browser didn't let us ask. `version`: too old or too new for this page. */
export class LocalAppError extends Error {
    constructor(readonly code: LocalError | "unreachable" | "version", detail?: string) {
        super([t(`workbench:cloud.thisComputer.errors.${code}`), detail].filter(Boolean).join(" "));
        this.name = "LocalAppError";
    }
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try { response = await fetch(`${THIS_COMPUTER_ADDRESS}${path}`, { ...init, cache: "no-store" }); }
    catch {
        init.signal?.throwIfAborted();
        throw new LocalAppError("unreachable");
    }
    if (response.ok) return response;
    const body = localErrorSchema.safeParse(await response.json().catch(() => null));
    throw body.success ? new LocalAppError(body.data.error, body.data.message) : new LocalAppError("failed");
}

const json = async (path: string, init?: RequestInit): Promise<unknown> => (await call(path, init)).json();
const jobPath = (id: string) => `/v1/jobs/${encodeURIComponent(id)}`;

async function status(path: string, init?: RequestInit): Promise<LocalStatus> {
    const body = await json(path, init) as { app?: unknown; version?: unknown } | null;
    if (body?.app !== "fantasmai-local") throw new LocalAppError("unreachable");
    if (body.version !== THIS_COMPUTER_VERSION) throw new LocalAppError("version");
    return localStatusSchema.parse(body);
}

/** Without a limit: the browser may be asking the user first, and the first look at the graphics card takes a few seconds. */
export const readStatus = (signal?: AbortSignal) => status("/v1/status", { signal });
export const acceptLicence = (model: string) => status(`/v1/licences/${encodeURIComponent(model)}`, { method: "POST" });

export const sendPicture = async (picture: Blob, signal?: AbortSignal) => localUploadSchema.parse(await json("/v1/pictures", { method: "POST", body: picture, signal })).id;

export const startJob = async (request: LocalJobRequest): Promise<LocalJobState> => localJobStateSchema.parse(await json("/v1/jobs", {
    method: "POST", body: JSON.stringify(request), headers: { "Content-Type": "application/json" },
}));

/** Answers when the job has ended, or after a while with how far it is. */
export const readJob = async (id: string, signal?: AbortSignal): Promise<LocalJobState> => localJobStateSchema.parse(await json(`${jobPath(id)}?wait=${THIS_COMPUTER_LIMITS.waitSec}`, { signal }));

export const readFile = async (id: string, signal?: AbortSignal): Promise<Blob> => (await call(`${jobPath(id)}/file`, { signal })).blob();

/** Stops a job, or deletes the file of a finished one. The local app cleans up by itself too, so nobody has to know when this fails. */
export function removeJob(id: string) {
    void call(jobPath(id), { method: "DELETE" }).catch((error) => console.warn("[this computer] couldn't remove a job", error));
}
