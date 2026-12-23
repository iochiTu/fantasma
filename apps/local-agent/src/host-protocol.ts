import type { RenderRequest } from "@fantasmai/contracts";
import type { MediaProbe } from "@fantasmai/story-render";

/** A job for the render page (host/main.ts), which runs in the computer's own browser. Files are read from `file/<id>`. */
export type HostFile = { id: string; contentType: string };
export type HostJob =
    | { type: "probe"; files: HostFile[] }
    | { type: "frames"; file: HostFile; kind: "video" | "image"; durationSec: number; times: number[]; width: number; height: number }
    | { type: "render"; request: RenderRequest; files: (HostFile & { kind: "video" | "image" | "audio" })[]; comment: string | null };

export type HostEvent =
    | { type: "alive" }
    | { type: "progress"; progress: number }
    | { type: "probe"; id: string; probe: MediaProbe | null }
    | { type: "frame"; atSec: number; base64: string }
    | { type: "done"; width?: number; height?: number; durationSec?: number }
    | { type: "error"; code: "unsupported" | "failed"; message: string };
