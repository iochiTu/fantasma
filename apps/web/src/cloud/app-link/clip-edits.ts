import type { AppCommandInput } from "@fantasmai/contracts";
import { viewClip as viewProjectClip } from "@fantasmai/transcribe";
import type { Look } from "../clipping/look";
import type { Clip, Transcript } from "../transcripts/store";

/** What an assistant sees of a long video and its clips here, apart from the page; the changes themselves are shared with the server (packages/transcribe/src/project.ts). */

export { clipCredits, editClips, readLines, readReactions, undoneClips } from "@fantasmai/transcribe";

const FRAMES = { follow: "follow", fill: "fill", blur: "whole", fit: "fit" } as const;
const FRAME_NAMES = { follow: "follow", fill: "fill", whole: "blur", fit: "fit" } as const;
/** An assistant's look in the page's own words. */
export function lookChange({ frame, captions, title, ...rest }: NonNullable<AppCommandInput<"edit_clips">["look"]>): Partial<Look> {
    const change = { ...rest, ...(frame ? { framing: FRAMES[frame] } : {}), ...(captions ? { preset: captions } : {}), ...(title ? { hookTitle: title } : {}) };
    return Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
}
export const viewLook = ({ framing, preset, hookTitle, ...rest }: Look) => ({ ...rest, frame: FRAME_NAMES[framing], captions: preset, title: hookTitle });

export const viewClip = (video: Transcript, clip: Clip, { removePauses }: Pick<Look, "removePauses">, isThere: (assetId: string) => boolean) =>
    viewProjectClip(video, clip, { removePauses, ...(clip.assetId && isThere(clip.assetId) ? { made: `file/${clip.assetId}` } : {}) });

/** Assets holds AI videos as well as footage. What the app made notes what it was made for or from; what the user added has no such notes. */
export function madeWithAi(metadata: Record<string, unknown> | undefined): boolean {
    if (typeof metadata?.hasAiMedia === "boolean") return metadata.hasAiMedia;
    return Object.keys(metadata ?? {}).some((note) => !["durationSec", "source", "nodeId"].includes(note));
}
