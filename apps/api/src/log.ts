/** Store only allowlisted operational fields. Upstream errors can include credentials or prompts. */
let capture: ((error: Error) => void) | undefined;
export function reportErrors(send: (error: Error) => void) { capture = send; }

const fields = new Set(["requestId", "method", "route", "status", "durationMs", "code", "provider", "toProvider", "modelId", "purpose", "taskId", "jobId", "batchId", "purchaseId", "assetId", "credits", "costMicrousd"]);
function write(level: string, message: string, context?: unknown) {
    const data = context && typeof context === "object" ? Object.entries(context) : [];
    const safe = Object.fromEntries(data.filter(([key, value]) => fields.has(key) && ["number", "string", "boolean"].includes(typeof value)));
    const error = context instanceof Error ? context : data.find(([key]) => key === "error")?.[1];
    if (level === "error" && capture) capture(error instanceof Error ? error : new Error(message));
    process.stdout.write(JSON.stringify({ time: new Date().toISOString(), level, message, ...safe, errorType: error instanceof Error ? error.name : undefined }) + "\n");
}

export const logger = {
    info: (message: string, context?: unknown) => write("info", message, context),
    error: (message: string, context?: unknown) => write("error", message, context),
};
