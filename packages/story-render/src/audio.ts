import { clipSoundOn, loudnessGainDb, type RenderRequest } from "@fantasmai/contracts";
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from "mediabunny";
import { applyGain, duckingGainPoints, measureLoudness } from "./loudness";
import type { RenderSchedule, ScheduledSegment } from "./schedule";
import { RENDER_AUDIO_SAMPLE_RATE } from "./support";

export type MixedAudio = {
    sampleRate: number;
    channels: [Float32Array, Float32Array];
};

const DUCK_RMS_THRESHOLD = 0.015;
const DUCK_WINDOW_SEC = 0.1;
/** Where a part of a recording was taken out, its room noise jumps, which clicks unless it fades this briefly. */
const JOIN_FADE_SEC = 0.008;
/** Whether one recording goes on from another place in `after` than where `before` stops. */
const isJumpCut = (before?: ScheduledSegment, after?: ScheduledSegment) => Boolean(before && after && before.kind === "video" && before.assetId === after.assetId
    && Math.min(before.durationSec, after.durationSec) > JOIN_FADE_SEC * 4 && Math.abs(before.trimStartSec + before.durationSec - after.trimStartSec) > 0.001);

/** Files above this have only the part a clip plays decoded: a long film's whole sound wouldn't fit in memory. */
const WHOLE_FILE_MAX_BYTES = 64 * 1024 * 1024;

/** Decodes a file's sound, or only `window` of it (the buffer then starts at the window's start). */
async function decodeWithMediabunny(decoderCtx: BaseAudioContext, blob: Blob, signal: AbortSignal, window?: { startSec: number; endSec: number }): Promise<AudioBuffer | null> {
    const from = window?.startSec ?? 0;
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const track = await input.getPrimaryAudioTrack();
        if (!track) return null;
        const sink = new AudioBufferSink(track);
        const buffers: { buffer: AudioBuffer; timestamp: number }[] = [];
        let maxEnd = 0;
        let sampleRate = RENDER_AUDIO_SAMPLE_RATE;
        let numberOfChannels = 2;
        for await (const wrapped of sink.buffers(window?.startSec, window?.endSec)) {
            signal.throwIfAborted();
            buffers.push({ buffer: wrapped.buffer, timestamp: wrapped.timestamp });
            sampleRate = wrapped.buffer.sampleRate;
            numberOfChannels = Math.max(numberOfChannels, wrapped.buffer.numberOfChannels);
            maxEnd = Math.max(maxEnd, wrapped.timestamp + wrapped.duration);
        }
        if (!buffers.length || maxEnd <= 0) return null;
        const out = decoderCtx.createBuffer(numberOfChannels, Math.max(1, Math.ceil((maxEnd - from) * sampleRate)), sampleRate);
        for (const item of buffers) {
            // A window starts inside its first piece: the samples before it are left out.
            const at = Math.round((item.timestamp - from) * sampleRate);
            const offset = Math.max(0, at);
            for (let ch = 0; ch < item.buffer.numberOfChannels; ch++) {
                const src = item.buffer.getChannelData(ch).subarray(at < 0 && window ? -at : 0);
                const dst = out.getChannelData(ch);
                const count = Math.min(src.length, dst.length - offset);
                if (count > 0) dst.set(src.subarray(0, count), offset);
            }
        }
        return out;
    } finally {
        input.dispose();
    }
}

async function decodeAudioBlob(
    decoderCtx: BaseAudioContext,
    blob: Blob,
    { checkPrimaryAudioTrack }: { checkPrimaryAudioTrack: boolean },
    signal: AbortSignal,
): Promise<AudioBuffer | null> {
    signal.throwIfAborted();
    if (checkPrimaryAudioTrack) {
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        try {
            const track = await input.getPrimaryAudioTrack();
            if (!track) return null;
        } catch {
            // Fall through to decodeAudioData if container inspection failed.
        } finally {
            input.dispose();
        }
    }
    try {
        return await decoderCtx.decodeAudioData(await blob.arrayBuffer());
    } catch {
        signal.throwIfAborted();
        return decodeWithMediabunny(decoderCtx, blob, signal).catch(() => null);
    }
}

/** Finds intervals inside [trimStartSec, trimStartSec + durationSec] where a clip's audio crosses the ducking threshold. */
function activeClipAudioIntervals(
    buffer: AudioBuffer,
    timelineStartSec: number,
    trimStartSec: number,
    durationSec: number,
): { startSec: number; endSec: number }[] {
    const sr = buffer.sampleRate;
    const chunkFrames = Math.max(1, Math.round(DUCK_WINDOW_SEC * sr));
    const startFrame = Math.max(0, Math.round(trimStartSec * sr));
    const endFrame = Math.min(buffer.length, Math.round((trimStartSec + durationSec) * sr));
    if (endFrame <= startFrame) return [];

    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
    const intervals: { startSec: number; endSec: number }[] = [];
    for (let pos = startFrame; pos < endFrame; pos += chunkFrames) {
        const limit = Math.min(endFrame, pos + chunkFrames);
        let sumSq = 0;
        for (const data of channels) {
            for (let i = pos; i < limit; i++) {
                const sample = data[i]!;
                sumSq += sample * sample;
            }
        }
        const rms = Math.sqrt(sumSq / ((limit - pos) * channels.length));
        if (rms > DUCK_RMS_THRESHOLD) {
            const offsetStart = (pos - startFrame) / sr;
            const offsetEnd = (limit - startFrame) / sr;
            intervals.push({ startSec: timelineStartSec + offsetStart, endSec: timelineStartSec + offsetEnd });
        }
    }
    return intervals;
}

/**
 * Decodes and mixes clip audio, voice lines, and looped/ducked background music in an OfflineAudioContext, then
 * levels the final stereo mix to -16 LUFS using our BS.1770 meter and `loudnessGainDb`. Files are opened one at a
 * time and let go once decoded; only their decoded sound is kept until the mix is rendered.
 */
export async function mixAudio(
    schedule: RenderSchedule,
    open: (assetId: string) => Promise<Blob | null>,
    request: RenderRequest,
    signal: AbortSignal,
): Promise<MixedAudio> {
    const sampleRate = RENDER_AUDIO_SAMPLE_RATE;
    const totalFrames = Math.max(1, Math.round(schedule.durationSec * sampleRate));
    const ctx = new OfflineAudioContext(2, totalFrames, sampleRate);

    const decoded = new Map<string, AudioBuffer | null>();
    const loadAudio = async (assetId: string, checkPrimaryAudioTrack: boolean): Promise<AudioBuffer | null> => {
        if (decoded.has(assetId)) return decoded.get(assetId)!;
        const blob = await open(assetId);
        const buf = blob ? await decodeAudioBlob(ctx, blob, { checkPrimaryAudioTrack }, signal) : null;
        decoded.set(assetId, buf);
        return buf;
    };

    /** A clip's sound, and where in the clip that sound starts (a large file has only its played part decoded). */
    const loadClipAudio = async (segment: ScheduledSegment): Promise<{ buffer: AudioBuffer; fromSec: number } | null> => {
        if (!decoded.has(segment.assetId)) {
            const blob = await open(segment.assetId);
            if (blob && blob.size > WHOLE_FILE_MAX_BYTES) {
                const window = { startSec: segment.trimStartSec, endSec: segment.trimStartSec + segment.durationSec };
                const buffer = await decodeWithMediabunny(ctx, blob, signal, window).catch(() => null);
                signal.throwIfAborted();
                return buffer && { buffer, fromSec: segment.trimStartSec };
            }
        }
        const buffer = await loadAudio(segment.assetId, true);
        return buffer && { buffer, fromSec: 0 };
    };

    const foregroundIntervals: { startSec: number; endSec: number }[] = [];

    for (const [index, segment] of schedule.segments.entries()) {
        signal.throwIfAborted();
        const segGain = ctx.createGain();
        segGain.connect(ctx.destination);

        if (segment.overlapInSec > 0) {
            segGain.gain.setValueAtTime(0, segment.startSec);
            segGain.gain.linearRampToValueAtTime(1, segment.startSec + segment.overlapInSec);
        } else if (isJumpCut(schedule.segments[index - 1], segment)) {
            segGain.gain.setValueAtTime(0, segment.startSec);
            segGain.gain.linearRampToValueAtTime(1, segment.startSec + JOIN_FADE_SEC);
        } else {
            segGain.gain.setValueAtTime(1, segment.startSec);
        }
        if (segment.overlapOutSec > 0) {
            const fadeOutStart = Math.max(segment.startSec, segment.startSec + segment.durationSec - segment.overlapOutSec);
            segGain.gain.setValueAtTime(1, fadeOutStart);
            segGain.gain.linearRampToValueAtTime(0, segment.startSec + segment.durationSec);
        } else if (isJumpCut(segment, schedule.segments[index + 1])) {
            segGain.gain.setValueAtTime(1, segment.startSec + segment.durationSec - JOIN_FADE_SEC);
            segGain.gain.linearRampToValueAtTime(0, segment.startSec + segment.durationSec);
        }

        if (clipSoundOn(request, request.clips[segment.index]) && segment.kind === "video") {
            const clip = await loadClipAudio(segment);
            const offsetSec = clip ? segment.trimStartSec - clip.fromSec : 0;
            if (clip && offsetSec < clip.buffer.duration) {
                const clipBuf = clip.buffer;
                const playDuration = Math.min(segment.durationSec, clipBuf.duration - offsetSec);
                if (playDuration > 0.005) {
                    const source = ctx.createBufferSource();
                    source.buffer = clipBuf;
                    source.connect(segGain);
                    source.start(segment.startSec, offsetSec, playDuration);
                    if (request.music?.duck) {
                        foregroundIntervals.push(...activeClipAudioIntervals(clipBuf, segment.startSec, offsetSec, playDuration));
                    }
                }
            }
        }

        if (segment.voiceAssetId) {
            const voiceBuf = await loadAudio(segment.voiceAssetId, false);
            if (voiceBuf && voiceBuf.duration > 0.005) {
                const playDuration = Math.min(segment.durationSec, voiceBuf.duration);
                const source = ctx.createBufferSource();
                source.buffer = voiceBuf;
                source.connect(segGain);
                source.start(segment.startSec, 0, playDuration);
                foregroundIntervals.push({ startSec: segment.startSec, endSec: segment.startSec + playDuration });
            }
        }
    }

    for (const cue of request.audioCues ?? []) {
        signal.throwIfAborted();
        if (cue.atSec >= schedule.durationSec || !cue.volume) continue;
        const buffer = await loadAudio(cue.assetId, false);
        if (!buffer) throw new Error("Audio cue unavailable");
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = cue.volume;
        source.connect(gain).connect(ctx.destination);
        source.start(cue.atSec);
        foregroundIntervals.push({ startSec: cue.atSec, endSec: Math.min(schedule.durationSec, cue.atSec + buffer.duration) });
    }

    if (request.music && (request.music.atSec ?? 0) < schedule.durationSec) {
        const musicBuf = await loadAudio(request.music.assetId, false);
        if (musicBuf && musicBuf.duration > 0.01) {
            const musicSrc = ctx.createBufferSource();
            musicSrc.buffer = musicBuf;
            musicSrc.loop = true;
            musicSrc.loopStart = 0;
            musicSrc.loopEnd = musicBuf.duration;

            const volumeGain = ctx.createGain();
            const at = request.music.atSec ?? 0;
            const fade = Math.min(2, (schedule.durationSec - at) / 4);
            const fadeIn = Math.min(0.5, fade);
            const vol = request.music.volume;
            if (fadeIn > 0.005) {
                volumeGain.gain.setValueAtTime(0, at);
                volumeGain.gain.linearRampToValueAtTime(vol, at + fadeIn);
            } else {
                volumeGain.gain.setValueAtTime(vol, 0);
            }
            const fadeOutStart = Math.max(fadeIn, schedule.durationSec - fade);
            volumeGain.gain.setValueAtTime(vol, fadeOutStart);
            volumeGain.gain.linearRampToValueAtTime(0, schedule.durationSec);

            if (request.music.duck) {
                const duckGain = ctx.createGain();
                const points = duckingGainPoints(foregroundIntervals, schedule.durationSec);
                duckGain.gain.setValueAtTime(points[0]!.gain, 0);
                for (let i = 1; i < points.length; i++) {
                    duckGain.gain.linearRampToValueAtTime(points[i]!.gain, points[i]!.timeSec);
                }
                musicSrc.connect(duckGain);
                duckGain.connect(volumeGain);
            } else {
                musicSrc.connect(volumeGain);
            }
            volumeGain.connect(ctx.destination);
            musicSrc.start(at, request.music.startSec % musicBuf.duration, schedule.durationSec - at);
        }
    }

    const rendered = await ctx.startRendering();
    signal.throwIfAborted();

    const left = new Float32Array(rendered.getChannelData(0));
    const right = new Float32Array(rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left);
    const measured = measureLoudness([left, right], sampleRate);
    applyGain([left, right], loudnessGainDb(measured));
    return { sampleRate, channels: [left, right] };
}
