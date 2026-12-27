import type { RenderRequest } from "@fantasmai/contracts";
import type { FramingPart, HookTitle, MediaProbe, RenderOverlay } from "@fantasmai/story-render";

/** A job for the render page (host/main.ts), which runs in the computer's own browser. Files are read from `file/<id>`. */
export type HostFile = { id: string; contentType: string };
export type HostJob =
    | { type: "probe"; files: HostFile[] }
    | { type: "frames"; file: HostFile; kind: "video" | "image"; durationSec: number; times: number[]; width: number; height: number; /** Pictures to keep, not only to look at. */ jpeg?: boolean }
    | { type: "render"; request: RenderRequest; files: (HostFile & { kind: "video" | "image" | "audio" })[]; overlays?: RenderOverlay[]; cropX?: number; framing?: readonly FramingPart[]; captionBottom?: number; hookTitle?: HookTitle; comment: string | null }
    /** Pictures (`picture/<index>`) into a clip: an MP4, or with `transparent` a WebM that keeps what is see-through. Left out, the size is the first picture's. */
    | { type: "encode"; frames: number; fps: number; transparent: boolean; width?: number; height?: number };

export type HostEvent =
    | { type: "alive" }
    | { type: "progress"; progress: number }
    | { type: "probe"; id: string; probe: MediaProbe | null }
    | { type: "frame"; atSec: number; base64: string }
    | { type: "done"; width?: number; height?: number; durationSec?: number }
    | { type: "error"; code: "unsupported" | "failed"; message: string };
