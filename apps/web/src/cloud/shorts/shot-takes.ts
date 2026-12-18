import type { ShortProjectShot, ShotTake } from "./store";

/** Only changes of media create takes. Edits, failed jobs and switching back to a take do not duplicate files. */
export function recordShotMedia(before: ShortProjectShot, after: ShortProjectShot, prompt?: string): ShortProjectShot {
    const audio = before.voiceLocalAssetId !== after.voiceLocalAssetId;
    if (!audio && before.localAssetId === after.localAssetId) return after;
    const takes = [...(before.takes ?? [])];
    if (before.localAssetId !== after.localAssetId) {
        const next = takes.find((take) => take.assetId === after.localAssetId);
        after = { ...after, clipTrim: next?.kind === "video" ? next.clipTrim : undefined };
    }
    const createdAt = new Date().toISOString();
    for (const shot of [before, after]) {
        const assetId = audio ? shot.voiceLocalAssetId : shot.localAssetId;
        if (!assetId) continue;
        const index = takes.findIndex((take) => take.assetId === assetId);
        if (index >= 0) {
            // Remember the final shot timing when leaving an existing take.
            const take = takes[index]!;
            if (shot === before && take.kind !== "audio") {
                takes[index] = { ...take, durationSec: shot.durationSec, motion: shot.motion, clipTrim: shot.clipTrim, approvedFrame: shot.approvedFrame };
            }
            continue;
        }
        takes.unshift(audio ? {
            assetId, createdAt, kind: "audio", text: shot.voiceText ?? shot.caption,
            voiceUsed: shot.voiceUsed,
            serverAssetId: shot.voiceServerAssetId, durationSec: shot.voiceDurationSec,
        } : {
            assetId, createdAt, kind: shot.visualKind, text: shot === after ? prompt ?? "" : "",
            serverAssetId: shot.serverAssetId, durationSec: shot.durationSec, motion: shot.motion, clipTrim: shot.clipTrim, approvedFrame: shot.approvedFrame,
        });
    }
    return { ...after, takes };
}

export function canSelectTake(shot: ShortProjectShot, take: ShotTake) {
    return take.kind === "audio" || !shot.approvedFrame || take.assetId === shot.approvedFrame.assetId
        || take.approvedFrame?.assetId === shot.approvedFrame.assetId;
}

export function selectTake(shot: ShortProjectShot, take: ShotTake): ShortProjectShot {
    if (!canSelectTake(shot, take)) return shot;
    if (take.kind === "audio") return {
        ...shot, voiceLocalAssetId: take.assetId, voiceServerAssetId: take.serverAssetId,
        voiceUsed: take.voiceUsed, voiceProfile: take.voiceUsed, speakerId: undefined,
        voiceText: take.text, caption: shot.caption.trim() === take.text ? shot.caption : take.text, voiceDurationSec: take.durationSec,
        voiceStatus: "done", voiceError: undefined, voiceJobId: undefined,
    };
    return {
        ...shot, visualKind: take.kind, localAssetId: take.assetId, serverAssetId: take.serverAssetId,
        approvedFrame: take.kind === "video" ? take.approvedFrame : shot.approvedFrame,
        durationSec: take.durationSec, motion: take.motion,
        visualStatus: "done", visualError: undefined, visualJobId: undefined,
    };
}
