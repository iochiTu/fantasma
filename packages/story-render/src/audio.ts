import { clipSoundOn, type RenderRequest } from "@fantasmai/contracts";
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input, type InputAudioTrack } from "mediabunny";
import { LoudnessMeter, applyGain, applyLimiter, duckingGainPoints, gainAt, levelling, type GainPoint } from "./loudness";
import type { RenderSchedule, ScheduledSegment } from "./schedule";
import { RENDER_AUDIO_SAMPLE_RATE } from "./support";

type Stereo = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

/** The video's whole sound, given out in chapters. */
export type RenderSound = {
    sampleRate: number;
    /** Samples in all. */
    frameCount: number;
    /** Samples in each chapter but the last. */
    chapterFrames: number;
    /** A chapter's sound, levelled. Asked for in order, each once. */
    chapter(index: number): Promise<Stereo>;
};

/**
 * The sound is mixed in chapters of this length, so that what it takes doesn't grow with the video: twenty minutes in one go
 * would be 460 MB, several times over.
 */
const CHAPTER_SEC = 30;
/** Up to this length the chapters mixed to measure the loudness are kept (115 MB at most); a longer video's are mixed again. */
const KEEP_MIX_SEC = 300;
/** Files longer than this, or larger, have only the part a chapter plays decoded. */
const WHOLE_FILE_MAX_SEC = 300;
const WHOLE_FILE_MAX_BYTES = 64 * 1024 * 1024;
/** A decoder needs a little of what comes before a moment to get that moment right. */
const DECODER_LEAD_SEC = 0.25;

const DUCK_RMS_THRESHOLD = 0.015;
const DUCK_WINDOW_SEC = 0.1;
/** Speech this far outside a chapter still changes the music's volume inside it (`duckingGainPoints`). */
const DUCK_REACH_SEC = 1;
/** Where a part of a recording was taken out, its room noise jumps, which clicks unless it fades this briefly. */
const JOIN_FADE_SEC = 0.008;
/** Whether one recording goes on from another place in `after` than where `before` stops. */
const isJumpCut = (before?: ScheduledSegment, after?: ScheduledSegment) => Boolean(before && after && before.kind === "video" && before.assetId === after.assetId
    && Math.min(before.durationSec, after.durationSec) > JOIN_FADE_SEC * 4 && Math.abs(before.trimStartSec + before.durationSec - after.trimStartSec) > 0.001);

/** Decoded sound: all of a file, or the part from `fromSec` on. */
type Decoded = { buffer: AudioBuffer; fromSec: number };
type Span = { startSec: number; endSec: number };

/** Decodes a part of a track. The part starts on one of its samples, so that two parts of a file fit together exactly. */
async function decodePart(ctx: BaseAudioContext, track: InputAudioTrack, span: Span | undefined, signal: AbortSignal): Promise<Decoded | null> {
    const pieces: { buffer: AudioBuffer; timestamp: number }[] = [];
    let endSec = 0;
    for await (const { buffer, timestamp, duration } of new AudioBufferSink(track).buffers(span && Math.max(0, span.startSec - DECODER_LEAD_SEC), span?.endSec)) {
        signal.throwIfAborted();
        pieces.push({ buffer, timestamp });
        endSec = Math.max(endSec, timestamp + duration);
    }
    if (!pieces.length) return null;
    const { sampleRate } = pieces[0]!.buffer;
    const from = Math.floor((span?.startSec ?? 0) * sampleRate), end = Math.ceil(Math.min(endSec, span?.endSec ?? Infinity) * sampleRate);
    if (end <= from) return null;
    const out = ctx.createBuffer(Math.max(...pieces.map(({ buffer }) => buffer.numberOfChannels)), end - from, sampleRate);
    for (const { buffer, timestamp } of pieces) {
        const at = Math.round(timestamp * sampleRate) - from;
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const source = buffer.getChannelData(channel).subarray(Math.max(0, -at)), target = out.getChannelData(channel), offset = Math.max(0, at);
            if (offset < target.length) target.set(source.subarray(0, target.length - offset), offset);
        }
    }
    return { buffer: out, fromSec: from / sampleRate };
}

/** Reads the sound of the render's files, and keeps only what the chapter being mixed uses. */
class SoundFiles {
    private readonly whole = new Map<string, Promise<Decoded | null>>();
    private readonly lengths = new Map<string, number>();
    private used = new Set<string>();
    /** Only makes and decodes buffers. */
    private readonly ctx = new OfflineAudioContext(2, 1, RENDER_AUDIO_SAMPLE_RATE);

    constructor(private readonly open: (assetId: string) => Promise<Blob | null>, private readonly signal: AbortSignal) {}

    /** A file's sound for `span` of its time at least, and how long all of it is. Null: it has none. */
    async read(assetId: string, span: Span): Promise<(Decoded & { durationSec: number }) | null> {
        this.used.add(assetId);
        let decoded = await this.whole.get(assetId);
        if (decoded === undefined) {
            this.signal.throwIfAborted();
            const blob = await this.open(assetId);
            const input = blob && new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
            try {
                const track = await input?.getPrimaryAudioTrack().catch(() => undefined);
                if (blob && track) {
                    if (!this.lengths.has(assetId)) this.lengths.set(assetId, await track.computeDuration().catch(() => 0));
                    const isLong = blob.size > WHOLE_FILE_MAX_BYTES || this.lengths.get(assetId)! > WHOLE_FILE_MAX_SEC;
                    if (isLong && await track.canDecode().catch(() => false)) {
                        const part = await decodePart(this.ctx, track, span, this.signal).catch(() => null);
                        this.signal.throwIfAborted();
                        return part && { ...part, durationSec: this.lengths.get(assetId)! };
                    }
                }
                // Null: the file was read and has no sound. Undefined: it couldn't be looked into, so the browser may try.
                decoded = !blob || track === null ? null : await this.ctx.decodeAudioData(await blob.arrayBuffer()).then(
                    (buffer) => ({ buffer, fromSec: 0 }),
                    () => track ? decodePart(this.ctx, track, undefined, this.signal).catch(() => null) : null,
                );
                this.signal.throwIfAborted();
            } finally { input?.dispose(); }
            this.whole.set(assetId, Promise.resolve(decoded));
        }
        return decoded && { ...decoded, durationSec: decoded.buffer.duration };
    }

    /** Lets go of the files the last chapter didn't use. */
    chapterDone() {
        for (const [assetId, decoded] of this.whole) {
            // A file without sound takes no memory, and needn't be opened again to know.
            if (!this.used.has(assetId)) void decoded.then((sound) => { if (sound) this.whole.delete(assetId); });
        }
        this.used = new Set();
    }
}

/** When in the video a file's sound is heard, from what moment of the file, and how loud over the video's time. */
type Playing = { buffer: AudioBuffer; fromSec: number; startSec: number; offsetSec: number; endSec: number; gains: GainPoint[][] };

/** The moments of a clip's played sound in which something is heard, in the video's time, as far as `span` of it goes. */
function heardIn({ buffer, fromSec, startSec, offsetSec, endSec }: Omit<Playing, "gains">, span: Span): Span[] {
    const { sampleRate } = buffer, block = Math.max(1, Math.round(DUCK_WINDOW_SEC * sampleRate));
    const first = Math.round((offsetSec - fromSec) * sampleRate), last = Math.min(buffer.length, first + Math.round((endSec - startSec) * sampleRate));
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
    const heard: Span[] = [];
    // The blocks count from the clip's start, so two chapters see the same ones.
    for (let at = first + block * Math.max(0, Math.floor((span.startSec - startSec) * sampleRate / block)); at < last; at += block) {
        const from = startSec + (at - first) / sampleRate, end = Math.min(last, at + block);
        if (from >= span.endSec) break;
        if (at < 0) continue;
        let energy = 0;
        for (const data of channels) for (let i = at; i < end; i++) energy += data[i]! * data[i]!;
        if (Math.sqrt(energy / ((end - at) * channels.length)) > DUCK_RMS_THRESHOLD) heard.push({ startSec: from, endSec: startSec + (end - first) / sampleRate });
    }
    return heard;
}

/** How loud a clip and its voice line are over the video's time: crossfades, and the short fades where a recording jumps. */
function segmentGain(segments: readonly ScheduledSegment[], index: number): GainPoint[] {
    const segment = segments[index]!, { startSec } = segment, endSec = startSec + segment.durationSec;
    const fadeIn = segment.overlapInSec || (isJumpCut(segments[index - 1], segment) ? JOIN_FADE_SEC : 0);
    const fadeOut = segment.overlapOutSec || (isJumpCut(segment, segments[index + 1]) ? JOIN_FADE_SEC : 0);
    return [
        ...(fadeIn > 0 ? [{ timeSec: startSec, gain: 0 }] : []), { timeSec: startSec + fadeIn, gain: 1 },
        ...(fadeOut > 0 ? [{ timeSec: Math.max(startSec + fadeIn, endSec - fadeOut), gain: 1 }, { timeSec: endSec, gain: 0 }] : []),
    ];
}

/**
 * Mixes the clips' sound, voice lines, sound effects and looped, ducked music chapter by chapter in an OfflineAudioContext, and
 * levels it to -16 LUFS with our BS.1770 meter, turning down for a moment the peaks that then pass the limit
 * (`levelling`). Loudness and peaks are those of the whole video, measured before the first chapter is given out, so all of them
 * get the same gain. A chapter holds exactly the samples the whole mix would have there:
 * everything is placed on whole samples counted from the video's start, and volumes go on from where the chapter before left them.
 */
export async function mixSound(
    schedule: RenderSchedule,
    open: (assetId: string) => Promise<Blob | null>,
    request: RenderRequest,
    signal: AbortSignal,
    { chapterSec = CHAPTER_SEC, keepSec = KEEP_MIX_SEC, onProgress }: { chapterSec?: number; keepSec?: number; onProgress?: (progress: number) => void } = {},
): Promise<RenderSound> {
    const sampleRate = RENDER_AUDIO_SAMPLE_RATE, { segments, durationSec } = schedule;
    const frameCount = Math.max(1, Math.round(durationSec * sampleRate)), chapterFrames = Math.round(chapterSec * sampleRate), chapters = Math.ceil(frameCount / chapterFrames);
    const files = new SoundFiles(open, signal);

    const mix = async (index: number): Promise<Stereo> => {
        const firstFrame = index * chapterFrames, length = Math.min(chapterFrames, frameCount - firstFrame);
        const chapter: Span = { startSec: firstFrame / sampleRate, endSec: (firstFrame + length) / sampleRate };
        const near: Span = request.music?.duck ? { startSec: chapter.startSec - DUCK_REACH_SEC, endSec: chapter.endSec + DUCK_REACH_SEC } : chapter;
        const ctx = new OfflineAudioContext(2, length, sampleRate);

        /** Plays what of a sound falls into this chapter. */
        const play = ({ buffer, fromSec, startSec, offsetSec, endSec, gains }: Playing) => {
            const start = Math.round(startSec * sampleRate), from = Math.max(firstFrame, start), end = Math.round(endSec * sampleRate);
            if (from >= Math.min(end, firstFrame + length)) return;
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            let node: AudioNode = source;
            for (const points of gains) {
                const { gain } = node = node.connect(ctx.createGain()) as GainNode;
                gain.setValueAtTime(gainAt(points, chapter.startSec), 0);
                for (const point of points) if (point.timeSec > chapter.startSec && point.timeSec < chapter.endSec) gain.linearRampToValueAtTime(point.gain, point.timeSec - chapter.startSec);
                gain.linearRampToValueAtTime(gainAt(points, chapter.endSec), length / sampleRate);
            }
            node.connect(ctx.destination);
            const at = (from - firstFrame) / sampleRate, inFile = Math.max(0, offsetSec - fromSec + (from - start) / sampleRate);
            // One that goes on in the next chapter isn't stopped at the border, where rounding could lose its last sample.
            if (end >= firstFrame + length) source.start(at, inFile);
            else source.start(at, inFile, (end - from) / sampleRate);
        };
        /** A file's sound as it is heard from `startSec` to `endSec` of the video, from `offsetSec` of the file on. */
        const load = async (assetId: string, startSec: number, endSec: number, offsetSec: number): Promise<Omit<Playing, "gains"> | null> => {
            if (startSec >= near.endSec || endSec <= near.startSec) return null;
            // A little more than is heard: rounding to samples may reach past it.
            const sound = await files.read(assetId, {
                startSec: Math.max(0, offsetSec + Math.max(0, near.startSec - startSec) - 0.2), endSec: offsetSec + Math.min(endSec, near.endSec) - startSec + 0.2,
            });
            const heardSec = sound ? Math.min(endSec - startSec, sound.durationSec - offsetSec) : 0;
            return sound && heardSec > 0.005 ? { buffer: sound.buffer, fromSec: sound.fromSec, startSec, offsetSec, endSec: startSec + heardSec } : null;
        };

        const speech: Span[] = [];
        for (const [at, segment] of segments.entries()) {
            const { startSec } = segment, endSec = startSec + segment.durationSec;
            if (startSec >= near.endSec || endSec <= near.startSec) continue;
            const gains = [segmentGain(segments, at)];
            if (clipSoundOn(request, request.clips[segment.index]) && segment.kind === "video") {
                const sound = await load(segment.assetId, startSec, endSec, segment.trimStartSec);
                if (sound) {
                    play({ ...sound, gains });
                    if (request.music?.duck) speech.push(...heardIn(sound, near));
                }
            }
            const voice = segment.voiceAssetId ? await load(segment.voiceAssetId, startSec, endSec, 0) : null;
            if (voice) {
                play({ ...voice, gains });
                speech.push(voice);
            }
        }

        for (const { assetId, atSec, volume } of request.audioCues ?? []) {
            if (atSec >= durationSec || !volume || atSec >= near.endSec) continue;
            const span = { startSec: Math.max(0, near.startSec - atSec), endSec: near.endSec - atSec };
            const sound = await files.read(assetId, span);
            if (!sound) throw new Error("Audio cue unavailable");
            const cue = { buffer: sound.buffer, fromSec: sound.fromSec, startSec: atSec, offsetSec: 0, endSec: Math.min(durationSec, atSec + sound.durationSec) };
            if (cue.endSec <= near.startSec) continue;
            play({ ...cue, gains: [[{ timeSec: 0, gain: volume }]] });
            speech.push(cue);
        }

        const { music } = request, at = music?.atSec ?? 0;
        if (music && at < durationSec && at < chapter.endSec) {
            const fade = Math.min(2, (durationSec - at) / 4), fadeIn = Math.min(0.5, fade);
            const gains = [
                [{ timeSec: at, gain: 0 }, { timeSec: at + fadeIn, gain: music.volume }, { timeSec: Math.max(at + fadeIn, durationSec - fade), gain: music.volume }, { timeSec: durationSec, gain: 0 }],
                ...(music.duck ? [duckingGainPoints(speech, durationSec)] : []),
            ];
            // The track goes round: each time through is a sound of its own.
            const trackSec = (await files.read(music.assetId, { startSec: 0, endSec: 1 }))?.durationSec ?? 0;
            if (trackSec > 0.01) {
                const origin = at - music.startSec % trackSec;
                for (let round = Math.max(0, Math.floor((chapter.startSec - origin) / trackSec)); origin + round * trackSec < Math.min(chapter.endSec, durationSec); round++) {
                    const started = origin + round * trackSec, startSec = Math.max(at, started);
                    const sound = await load(music.assetId, startSec, Math.min(durationSec, started + trackSec), startSec - started);
                    if (sound) play({ ...sound, gains });
                }
            }
        }

        const rendered = await ctx.startRendering();
        signal.throwIfAborted();
        files.chapterDone();
        return [new Float32Array(rendered.getChannelData(0)), new Float32Array(rendered.getChannelData(1))];
    };

    const meter = new LoudnessMeter(sampleRate), kept: (Stereo | undefined)[] = [];
    for (let index = 0; index < chapters; index++) {
        const channels = await mix(index);
        meter.add(channels);
        if (durationSec <= keepSec) kept[index] = channels;
        onProgress?.((index + 1) / chapters);
    }
    const { gainDb, curve } = levelling(meter, sampleRate);
    return {
        sampleRate, frameCount, chapterFrames,
        chapter: async (index) => {
            const channels = kept[index] ?? await mix(index);
            kept[index] = undefined;
            // Before the gain, which cuts off what is past full volume.
            if (curve) applyLimiter(channels, curve, meter.blockSamples, index * chapterFrames);
            applyGain(channels, gainDb);
            return channels;
        },
    };
}
