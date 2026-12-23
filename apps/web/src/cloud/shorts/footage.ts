import type { ShortProject, ShortProjectShot } from "./store";

/** The user's own video while it is the shot's clip; another take or a generated clip in its place isn't. */
export function ownFootage(shot: ShortProjectShot) {
    return shot.visualKind === "video" && shot.localAssetId && shot.footage?.assetId === shot.localAssetId ? shot.footage : undefined;
}

export function shotSpeaksNatively(shot: ShortProjectShot): boolean {
    return Boolean(shot.speaking && shot.visualKind === "video" && shot.caption.trim());
}

/** The shot's line is heard in the clip itself, so the AI voice must not read it too. */
function clipSpeaks(shot: ShortProjectShot): boolean {
    return ownFootage(shot)?.sound ?? shotSpeaksNatively(shot);
}

/** Whether the AI voice reads this shot's line. */
export function voiceReads(project: Pick<ShortProject, "voiceoverEnabled">, shot: ShortProjectShot): boolean {
    return project.voiceoverEnabled && !shot.voiceMuted && !clipSpeaks(shot);
}

/** Whether the clip's own sound is heard, in the preview and the export. */
export function clipSoundPlays(project: Pick<ShortProject, "voiceoverEnabled">, shot: ShortProjectShot): boolean {
    if (shot.visualKind !== "video") return false;
    return ownFootage(shot)?.sound ?? (!project.voiceoverEnabled || shotSpeaksNatively(shot));
}

/** The user's own video standing on its own: AI rewrites of the script leave it as it is. Under narration it illustrates the script instead. */
export function isOwnScene(shot: ShortProjectShot): boolean {
    const footage = ownFootage(shot);
    return Boolean(footage && (footage.sound || !shot.caption.trim()));
}

/** Puts the user's own video in a shot. Its sound is kept, unless the AI voice already has a line to read over it. */
export function withFootage(project: Pick<ShortProject, "voiceoverEnabled">, shot: ShortProjectShot, clip: { assetId: string; durationSec?: number }): ShortProjectShot {
    const narrated = voiceReads(project, shot) && Boolean(shot.caption.trim());
    return {
        ...shot,
        visualKind: "video",
        localAssetId: clip.assetId,
        serverAssetId: undefined,
        footage: { assetId: clip.assetId, sound: ownFootage(shot)?.sound ?? !narrated },
        ...(clip.durationSec ? { durationSec: Math.max(1, Math.round(clip.durationSec * 10) / 10) } : {}),
        visualStatus: "done",
        visualError: undefined,
    };
}

/** A new script around the user's own scenes: those that opened the short still do, the others follow the script. */
export function keepOwnScenes(shots: readonly ShortProjectShot[], fresh: readonly ShortProjectShot[]): ShortProjectShot[] {
    const first = shots.findIndex((shot) => !isOwnScene(shot));
    const opening = first < 0 ? shots.length : first;
    return [...shots.slice(0, opening), ...fresh, ...shots.slice(opening).filter(isOwnScene)];
}
