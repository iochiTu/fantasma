import { CanvasSource, Mp4OutputFormat, Output, Quality, StreamTarget, WebMOutputFormat, canEncodeVideo, type StreamTargetChunk } from "mediabunny";
import { BrowserRenderUnsupportedError, pickAvcCodec } from "./support";

export type EncodeFramesOptions = {
    count: number;
    fps: number;
    /** Keep what is see-through: a WebM (VP9 with alpha), to lay over other clips. Otherwise an MP4 (H.264) on black. */
    transparent: boolean;
    /** Default: the first picture's size, made even. */
    width?: number;
    height?: number;
    /** The picture of frame `index`, asked for once each, in order. */
    frame(index: number): Promise<Blob>;
    write(position: number, data: Uint8Array<ArrayBuffer>): Promise<void>;
    onProgress?(progress: number): void;
};

/** Encoders want even sizes. */
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** Joins pictures into a silent clip: a page captured frame by frame, or the numbered frames a 3D program rendered. */
export async function encodeFrames({ count, fps, transparent, frame, write, onProgress, ...size }: EncodeFramesOptions): Promise<{ width: number; height: number; durationSec: number }> {
    const first = await createImageBitmap(await frame(0));
    const width = even(size.width ?? first.width), height = even(size.height ?? first.height);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: transparent })!;
    const videoCodec = transparent ? undefined : await pickAvcCodec(width, height) ?? undefined;
    if (transparent ? !(await canEncodeVideo("vp9", { width, height })) : !videoCodec) throw new BrowserRenderUnsupportedError();
    const output = new Output({
        format: transparent ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: false }),
        target: new StreamTarget(new WritableStream<StreamTargetChunk>({ write: ({ position, data }) => write(position, data.slice()) }), { chunked: true, chunkSize: 4 * 1024 * 1024 }),
    });
    const source = new CanvasSource(canvas, transparent
        ? { codec: "vp9", quality: new Quality("high"), alpha: "keep" }
        : { codec: "avc", quality: new Quality("very-high"), fullCodecString: videoCodec });
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();
    try {
        for (let index = 0; index < count; index++) {
            const picture = index ? await createImageBitmap(await frame(index)) : first;
            if (transparent) context.clearRect(0, 0, width, height);
            else { context.fillStyle = "#000000"; context.fillRect(0, 0, width, height); }
            context.drawImage(picture, 0, 0, width, height);
            picture.close();
            await source.add(index / fps, 1 / fps);
            onProgress?.((index + 1) / count);
        }
        source.close();
        await output.finalize();
    } catch (error) {
        await output.cancel().catch(() => undefined);
        throw error;
    }
    return { width, height, durationSec: Math.round((count / fps) * 1000) / 1000 };
}
