import type { CreateLog } from "@workbench/services/create/logs";
import type { ShortProject, ShortProjectShot, ShotTake } from "./shorts/store";
import type { Transcript } from "./transcripts/store";

/** What a backup's records look like when they come back (backup-all.ts). Pure, tested in tests/backup.test.ts. */

/** Every file key a conversation names, wherever it stands in it. */
export function storageKeys(value: unknown, found = new Set<string>()): Set<string> {
    if (Array.isArray(value)) for (const item of value) storageKeys(item, found);
    else if (value && typeof value === "object") for (const [name, inner] of Object.entries(value)) {
        if (name === "storageKey" && typeof inner === "string" && inner) found.add(inner);
        else storageKeys(inner, found);
    }
    return found;
}
export const collectionOf = (key: string): "images" | "media" => (key.startsWith("image:") ? "images" : "media");

/**
 * A Short as it is restored: what was being made belonged to the browser that asked for it, and the server's copies of its files may be gone
 * or another account's, so they are uploaded again when they are needed.
 */
export function restoredShort(short: ShortProject): ShortProject {
    const frame = (one: ShortProjectShot["approvedFrame"]) => (one ? { assetId: one.assetId, durationSec: one.durationSec } : undefined);
    const take = ({ serverAssetId: _server, ...one }: ShotTake): ShotTake => (one.kind !== "audio" && one.approvedFrame ? { ...one, approvedFrame: frame(one.approvedFrame) } : one);
    return {
        ...short,
        shots: short.shots.map(({ serverAssetId: _picture, voiceServerAssetId: _voice, visualJobId: _visualJob, voiceJobId: _voiceJob, ...shot }) => ({
            ...shot,
            ...(shot.approvedFrame ? { approvedFrame: frame(shot.approvedFrame) } : {}), ...(shot.takes ? { takes: shot.takes.map(take) } : {}),
            ...(shot.visualStatus === "running" ? { visualStatus: shot.localAssetId ? "done" as const : "idle" as const } : {}),
            ...(shot.voiceStatus === "running" ? { voiceStatus: shot.voiceLocalAssetId ? "done" as const : "idle" as const } : {}),
        })),
    };
}

/** A generation of a conversation: one that was still being made can't be followed any more. */
export function restoredLog(log: CreateLog): CreateLog {
    if (log.status !== "pending") return log;
    const { taskId: _task, task: _video, tasks: _tasks, ...rest } = log as CreateLog & { taskId?: unknown; task?: unknown; tasks?: unknown };
    return { ...rest, status: "interrupted" } as CreateLog;
}

/** The account's copy of a long video's words came to this browser before the backup did: only its files are missing, and those come from the backup. */
export function withFiles(here: Transcript, saved: Transcript): Transcript {
    const missing = new Set(here.account?.elsewhere), found = new Map((saved.clips ?? []).flatMap(({ id, assetId }) => (assetId && missing.has(id) ? [[id, assetId] as const] : [])));
    const assetId = here.assetId ?? saved.assetId;
    if (assetId === here.assetId && !found.size) return here;
    return {
        ...here, ...(assetId ? { assetId } : {}),
        ...(here.clips ? { clips: here.clips.map((clip) => (found.has(clip.id) && !clip.assetId ? { ...clip, assetId: found.get(clip.id) } : clip)) } : {}),
        ...(here.account ? { account: { ...here.account, elsewhere: [...missing].filter((id) => !found.has(id)) } } : {}),
    };
}
