/** Finds the faces in a part of a video and where its shots change. A worker, so the page stays free. */
import { FaceDetector } from "@mediapipe/tasks-vision";
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from "mediabunny";
import { LOOKS_PER_SEC, MOUTH, findCuts, mayBeCut, mouthChange, type Face, type FaceLook, type FacesResult, type FrameChange } from "../src/faces";
import { FACE_MODEL } from "../src/models";
import { cachedFile } from "./cache";

export type FacesRequest = { file: Blob; startSec: number; endSec: number; modelUrl: string };
export type FacesReply = { type: "ready" } | { type: "progress"; progress: number } | { type: "done"; result: FacesResult } | { type: "error"; unreadable: boolean; message: string };

class UnreadableError extends Error {}

/** Small pictures, in which two frames are compared. */
const SMALL = { width: 32, height: 18 };
/** The picture is looked at at most this high. */
const MOST_HEIGHT = 720;
/** Parts of it are given to the model this large (pixels across); it makes them 128. */
const PART = 256;
/** Small faces are searched for this often; in between, only around the ones found before. */
const SEARCH_SEC = 1;
/** Bottles and hands score up to about 0.65, faces from the side 0.7 and more. */
const SURE = 0.7;
/** The model's keypoint between the lips. */
const LIPS = 3;

const canvasOf = (width: number, height: number, willReadFrequently = false) => new OffscreenCanvas(width, height).getContext("2d", { alpha: false, willReadFrequently })!;

async function loadDetector(modelUrl: string) {
    const model = await cachedFile(modelUrl + FACE_MODEL.files[0]!.path);
    if (!model) throw new Error("The face model isn't here");
    const base = new URL("./", self.location.href).href;
    return FaceDetector.createFromOptions({ wasmLoaderPath: `${base}vision.js`, wasmBinaryPath: `${base}vision.wasm` }, {
        // The processor: graphics differ between computers, and it is fast enough.
        baseOptions: { modelAssetBuffer: new Uint8Array(await model.arrayBuffer()), delegate: "CPU" },
        runningMode: "IMAGE", minDetectionConfidence: SURE,
    });
}

/** A square part of the picture, in its pixels. */
type Square = { left: number; top: number; side: number };
/** A face in the picture's pixels, with the place of its mouth. */
type Found = { x: number; y: number; height: number; lips: { x: number; y: number }; score: number };
type Known = Found & { mouth: Float32Array };

/** Squares of one size that cover the picture, overlapping, so a face on the edge of one is whole in the next. */
function covering(width: number, height: number, side: number): Square[] {
    const places = (length: number) => {
        const count = length <= side ? 1 : Math.ceil((length - side) / (side * 0.7)) + 1;
        return Array.from({ length: count }, (_, index) => (count === 1 ? 0 : Math.round((length - side) * index / (count - 1))));
    };
    return places(height).flatMap((top) => places(width).map((left) => ({ left, top, side })));
}

/** The same person: no further apart than most of a face. */
const same = (a: Found, b: Found) => Math.hypot(a.x - b.x, a.y - b.y) < Math.max(a.height, b.height) * 0.7;

async function findFaces({ file, startSec, endSec, modelUrl }: FacesRequest): Promise<FacesResult> {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
        const track = await input.getPrimaryVideoTrack().catch((error: unknown) => { throw new UnreadableError(error instanceof Error ? error.message : String(error)); });
        if (!track) throw new UnreadableError("The file has no picture");
        if (!await track.canDecode()) throw new UnreadableError(`This browser can't play the file's picture (${track.codec ?? "unknown format"})`);
        const detector = await loadDetector(modelUrl);
        try {
            self.postMessage({ type: "ready" } satisfies FacesReply);
            const [width, height] = [await track.getDisplayWidth(), await track.getDisplayHeight()];
            const scale = Math.min(1, MOST_HEIGHT / height), high = Math.round(height * scale), wide = Math.round(width * scale);
            const small = canvasOf(SMALL.width, SMALL.height, true), whole = canvasOf(wide, high), part = canvasOf(PART, PART), lips = canvasOf(MOUTH.width, MOUTH.height, true);
            // The model makes what it gets small first, so small faces are only found in small parts of the picture.
            const large = covering(wide, high, Math.min(wide, high)), near = covering(wide, high, Math.round(Math.min(wide, high) / 2));

            const search = (squares: Square[], known: Found[] = []) => {
                for (const { left, top, side } of squares) {
                    part.fillRect(0, 0, PART, PART);
                    part.drawImage(whole.canvas, left, top, side, side, 0, 0, PART, PART);
                    for (const { boundingBox: box, keypoints, categories } of detector.detect(part.canvas).detections) {
                        if (!box || !keypoints[LIPS]) continue;
                        const at = side / PART, face: Found = {
                            x: left + (box.originX + box.width / 2) * at, y: top + (box.originY + box.height / 2) * at, height: box.height * at,
                            lips: { x: left + keypoints[LIPS].x * side, y: top + keypoints[LIPS].y * side }, score: categories[0]?.score ?? 0,
                        };
                        const other = known.findIndex((one) => same(face, one));
                        if (other < 0) known.push(face); else if (face.score > known[other]!.score) known[other] = face;
                    }
                }
                return known;
            };
            const mouthOf = (face: Found): Float32Array => {
                const across = face.height * 0.66, down = across * MOUTH.height / MOUTH.width;
                lips.drawImage(whole.canvas, face.lips.x - across / 2, face.lips.y - down / 2, across, down, 0, 0, MOUTH.width, MOUTH.height);
                const { data } = lips.getImageData(0, 0, MOUTH.width, MOUTH.height);
                return Float32Array.from({ length: MOUTH.width * MOUTH.height }, (_, index) => data[index * 4]! * 0.3 + data[index * 4 + 1]! * 0.59 + data[index * 4 + 2]! * 0.11);
            };

            let known: Known[] = [], searchAt = 0;
            const look = (sample: VideoSample, newShot: boolean): Face[] => {
                sample.draw(whole, 0, 0, wide, high);
                if (newShot) { known = []; searchAt = 0; }
                const around = known.map((face) => {
                    const side = Math.round(Math.max(face.height * 3, 48));
                    return { left: Math.round(face.x - side / 2), top: Math.round(face.y - side / 2), side };
                });
                let found = search([...large, ...around]);
                // Everywhere again now and then, for people who come in, and at once when someone was lost.
                if (sample.timestamp >= searchAt || known.some((face) => !found.some((other) => same(face, other)))) {
                    found = search(near, found);
                    searchAt = sample.timestamp + SEARCH_SEC;
                }
                const before = known;
                known = found.map((face) => ({ ...face, mouth: mouthOf(face) }));
                return known.map((face) => {
                    const then = before.find((other) => same(face, other));
                    return { x: face.x / wide, y: face.y / high, height: face.height / high, talk: then ? mouthChange(then.mouth, face.mouth) : 0 };
                });
            };

            const changes: FrameChange[] = [], looks: FaceLook[] = [];
            let before: Uint8ClampedArray | undefined, next = startSec, told = 0;
            for await (const sample of new VideoSampleSink(track).samples(startSec, endSec)) {
                try {
                    const atSec = Math.max(startSec, sample.timestamp);
                    sample.draw(small, 0, 0, SMALL.width, SMALL.height);
                    const { data } = small.getImageData(0, 0, SMALL.width, SMALL.height);
                    let sum = 0;
                    if (before) for (let index = 0; index < data.length; index++) sum += Math.abs(data[index]! - before[index]!);
                    before = data;
                    const change = sum / (SMALL.width * SMALL.height * 3 * 255);
                    changes.push({ atSec, change });
                    // At a steady pace, and at once where a new shot may begin.
                    const newShot = mayBeCut(changes);
                    if (atSec >= next || newShot) {
                        looks.push({ atSec, faces: look(sample, newShot) });
                        next = atSec + 1 / LOOKS_PER_SEC - 0.005;
                    }
                    const progress = (atSec - startSec) / (endSec - startSec);
                    if (progress - told > 0.01) { told = progress; self.postMessage({ type: "progress", progress } satisfies FacesReply); }
                } finally {
                    sample.close();
                }
            }
            return { width, height, cuts: findCuts(changes), looks };
        } finally {
            detector.close();
        }
    } finally {
        input.dispose();
    }
}

self.onmessage = async ({ data }: MessageEvent<FacesRequest>) => {
    try {
        self.postMessage({ type: "done", result: await findFaces(data) } satisfies FacesReply);
    } catch (error) {
        self.postMessage({ type: "error", unreadable: error instanceof UnreadableError, message: error instanceof Error ? error.message : String(error) } satisfies FacesReply);
    }
};
