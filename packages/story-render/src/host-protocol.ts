import type { RenderRequest, RenderResolution } from "@fantasmai/contracts";

/** What a render is doing; the phone shows it with its progress. */
export type RenderPhase = "preparing" | "audio" | "rendering" | "finalizing";

/**
 * Messages between the phone app and its render page (`apps/mobile/render-host`), which runs `renderMedia` in a
 * hidden WebView. Files go in by `file://` address (the page reads them itself); the MP4 comes out in base64 pieces,
 * each answered with `written` once the app has saved it, in order. Up to `RENDER_HOST_UNSAVED_CHUNKS` may wait to be
 * saved, so the page keeps rendering while the app writes.
 */
export type RenderHostCommand =
    /** Can this engine render at this size? */
    | { type: "check"; width: number; height: number }
    /** Render `request`; `files` maps each of its asset ids to a local file the page may read. */
    | { type: "start"; request: RenderRequest; files: Record<string, RenderHostFile>; chunkSize?: number }
    /** Development only: make a synthetic n-second story's files and send them as `chunk`s (the render check). */
    | { type: "makeTestStory"; seconds: number; resolution: RenderResolution }
    /** The oldest unanswered `chunk` was saved. */
    | { type: "written" }
    | { type: "cancel" };

/** A file the page reads: its `file://` address and content type (`image/png`, `video/mp4`, `audio/wav`…). */
export type RenderHostFile = { uri: string; contentType: string };

/** Why a render page's job failed. */
export type RenderHostErrorCode = "unsupported" | "canceled" | "input" | "failed";

export type RenderHostEvent =
    /** The page has loaded and listens for commands. */
    | { type: "ready"; userAgent: string }
    | { type: "support"; width: number; height: number; supported: boolean; videoCodec: string | null }
    | { type: "progress"; phase: RenderPhase; progress: number }
    /** Bytes for `file` (`"output"` for the render) at `position`. Answer with `written`. */
    | { type: "chunk"; file: string; position: number; base64: string }
    /** The synthetic story is ready: its request and the files sent as `chunk`s (asset id → file name and type). */
    | { type: "testStory"; request: RenderRequest; files: Record<string, { name: string; contentType: string }>; makeSec: number }
    | { type: "done"; width: number; height: number; durationSec: number; soundSec: number; videoSec: number }
    | { type: "error"; code: RenderHostErrorCode; message: string };

/** The name of the function the page puts on `window` for the app to call with a command. */
export const RENDER_HOST_RECEIVE = "__fantasmaiRenderHost";

/** The size of each piece of the MP4 sent to the app (before base64). */
export const RENDER_HOST_CHUNK_SIZE = 2 * 1024 * 1024;

/** How many pieces may wait for the app to save them before the page stops to wait (8 MiB at the usual size). */
export const RENDER_HOST_UNSAVED_CHUNKS = 4;
