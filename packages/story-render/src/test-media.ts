import { renderSize, type RenderRequest, type RenderResolution } from "@fantasmai/contracts";
import { AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import { pickAvcCodec } from "./support";

/**
 * Synthetic stories for checking a device's renderer (the phone's development render check): 10 s shots of moving
 * shapes with a tone, every fifth a still, each with a voice line and a caption, every third crossfading, over a
 * ducked music bed, in 9:16. Not used by real renders.
 */

const ASPECT = "9:16" as const;
const SHOT_SEC = 10;
const SAMPLE_RATE = 48_000;

/** A 10 s clip at the render size: moving shapes (so the encoder has real work) and a tone. */
async function makeClip(index: number, width: number, height: number): Promise<Blob> {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const fullCodecString = (await pickAvcCodec(width, height)) ?? undefined;
    const video = new CanvasSource(canvas, { codec: "avc", bitrate: width >= 1080 ? 8_000_000 : 4_000_000, ...(fullCodecString ? { fullCodecString } : {}) });
    const audio = new AudioSampleSource({ codec: "aac", bitrate: 128_000 });
    output.addVideoTrack(video, { frameRate: 30 });
    output.addAudioTrack(audio);
    await output.start();
    let seed = index * 7919 + 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const hue = (index * 47) % 360;
    for (let frame = 0; frame < SHOT_SEC * 30; frame++) {
        const t = frame / 30;
        if (frame % 30 === 0) {
            const second = frame / 30;
            const data = new Float32Array(SAMPLE_RATE * 2);
            const freq = 220 + index * 30;
            for (let i = 0; i < SAMPLE_RATE; i++) {
                const v = 0.15 * Math.sin((2 * Math.PI * freq * (second * SAMPLE_RATE + i)) / SAMPLE_RATE);
                data[i] = v;
                data[SAMPLE_RATE + i] = v;
            }
            const sample = new AudioSample({ data, format: "f32-planar", numberOfChannels: 2, sampleRate: SAMPLE_RATE, timestamp: second });
            await audio.add(sample);
            sample.close();
        }
        const gradient = ctx.createLinearGradient(0, 0, width, height);
        gradient.addColorStop(0, `hsl(${(hue + t * 20) % 360} 70% 40%)`);
        gradient.addColorStop(1, `hsl(${(hue + 120 + t * 20) % 360} 70% 20%)`);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
        for (let r = 0; r < 120; r++) {
            ctx.fillStyle = `hsla(${Math.floor(random() * 360)} 80% 60% / 0.6)`;
            const size = 20 + random() * width * 0.15;
            ctx.fillRect(((random() * width + t * 90 * (r % 5)) % width) - size / 2, random() * height, size, size);
        }
        ctx.fillStyle = "white";
        ctx.font = `bold ${Math.round(width / 10)}px sans-serif`;
        ctx.fillText(`Clip ${index + 1} · ${t.toFixed(1)}s`, width * 0.08, height * 0.2);
        await video.add(t, 1 / 30);
    }
    video.close();
    audio.close();
    await output.finalize();
    return new Blob([target.buffer!], { type: "video/mp4" });
}

async function makeStill(index: number, width: number, height: number): Promise<Blob> {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    const gradient = ctx.createRadialGradient(width / 2, height / 2, 10, width / 2, height / 2, height);
    gradient.addColorStop(0, `hsl(${index * 60} 70% 60%)`);
    gradient.addColorStop(1, "black");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "white";
    ctx.font = `bold ${Math.round(width / 9)}px sans-serif`;
    ctx.fillText(`Still ${index + 1}`, width * 0.1, height * 0.5);
    return canvas.convertToBlob({ type: "image/png" });
}

/** A 16-bit WAV of `channels` channels from a sample function. */
function makeWav(seconds: number, channels: 1 | 2, wave: (t: number, channel: number) => number): Blob {
    const frames = Math.round(seconds * SAMPLE_RATE);
    const buffer = new ArrayBuffer(44 + frames * channels * 2);
    const view = new DataView(buffer);
    const text = (offset: number, value: string) => [...value].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
    text(0, "RIFF"); view.setUint32(4, 36 + frames * channels * 2, true); text(8, "WAVE"); text(12, "fmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, SAMPLE_RATE, true); view.setUint32(28, SAMPLE_RATE * channels * 2, true);
    view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, frames * channels * 2, true);
    let offset = 44;
    for (let i = 0; i < frames; i++) {
        for (let c = 0; c < channels; c++) {
            const v = Math.max(-1, Math.min(1, wave(i / SAMPLE_RATE, c)));
            view.setInt16(offset, v * 32767, true);
            offset += 2;
        }
    }
    return new Blob([buffer], { type: "audio/wav" });
}

/** File extensions of the synthetic files, by content type. */
export const TEST_FILE_EXTENSIONS: Record<string, string> = { "video/mp4": "mp4", "image/png": "png", "audio/wav": "wav" };

/**
 * Makes an n-second synthetic story at `resolution`, handing each file to `onFile` as it is made (so the caller can
 * save it and let it go), and returns the render request that uses them.
 */
export async function makeTestStory(
    seconds: number,
    resolution: RenderResolution,
    onFile: (assetId: string, blob: Blob) => Promise<void>,
): Promise<RenderRequest> {
    const { width, height } = renderSize(ASPECT, resolution);
    const shots = Array.from({ length: Math.max(1, Math.round(seconds / SHOT_SEC)) }, (_, i) => ({ i, still: i % 5 === 4 }));
    const voices = new Set<string>();
    for (const { i, still } of shots) {
        await onFile(still ? `still-${i}` : `clip-${i}`, still ? await makeStill(i, width, height) : await makeClip(i, width, height));
        const voiceId = `voice-${i % 6}`;
        if (!voices.has(voiceId)) {
            voices.add(voiceId);
            const freq = 140 + (i % 6) * 25;
            await onFile(voiceId, makeWav(4, 1, (t) => 0.4 * Math.sin(2 * Math.PI * freq * t * (1 + 0.05 * Math.sin(2 * Math.PI * 3 * t))) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 2.5 * t))));
        }
    }
    await onFile("music", makeWav(30, 2, (t, c) => 0.2 * (Math.sin(2 * Math.PI * (c ? 261.6 : 329.6) * t) + Math.sin(2 * Math.PI * 392 * t)) / 2));

    return {
        kind: "render",
        title: `Render check ${seconds}s ${resolution}`,
        aspectRatio: ASPECT,
        resolution,
        clipAudio: true,
        clips: shots.map(({ i, still }) => still
            ? { assetId: `still-${i}`, durationSec: SHOT_SEC, motion: "zoom_in" as const, voiceAssetId: `voice-${i % 6}`, crossfade: i % 3 === 2 }
            : { assetId: `clip-${i}`, voiceAssetId: `voice-${i % 6}`, crossfade: i % 3 === 2 }),
        captions: shots.map(({ i }) => ({ text: `Shot ${i + 1}: a line of dialogue long enough to wrap onto a second line`, startSec: i * SHOT_SEC + 0.5, endSec: i * SHOT_SEC + 4 })),
        music: { assetId: "music", volume: 0.25, startSec: 0, duck: true },
    };
}
