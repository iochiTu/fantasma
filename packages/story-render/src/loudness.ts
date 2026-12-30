import { LIMIT_RELEASE_SEC, MAX_LIMIT_DB, TRUE_PEAK_DB, loudnessGainDb } from "@fantasmai/contracts";

/**
 * ITU-R BS.1770-4 integrated loudness (LUFS) and 4x oversampled true peak (dBTP) meter, plus gain leveling, peak limiting and
 * music ducking envelope generation. Pure TypeScript so it runs identically in browser and Node unit tests.
 */

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

const BS1770_STAGE1_48K: Biquad = {
    b0: 1.53512485958697,
    b1: -2.69169618940638,
    b2: 1.19839281085285,
    a1: -1.69065929318241,
    a2: 0.73248077421585,
};

const BS1770_STAGE2_48K: Biquad = {
    b0: 1.0,
    b1: -2.0,
    b2: 1.0,
    a1: -1.99004745483398,
    a2: 0.99007225036621,
};

/** Computes ITU-R BS.1770-4 K-weighting stage 1 & 2 biquad coefficients for arbitrary sample rates. */
function kWeightingBiquads(sampleRate: number): [Biquad, Biquad] {
    if (sampleRate === 48_000) return [BS1770_STAGE1_48K, BS1770_STAGE2_48K];

    // Stage 1: high-shelf filter (+3.9998 dB)
    const db = 3.999843853973347;
    const f0 = 1681.974450955533;
    const Q1 = 0.7071752369554196;
    const K1 = Math.tan((Math.PI * f0) / sampleRate);
    const Vh = 10 ** (db / 20);
    const Vb = Math.sqrt(Vh);
    const a0_1 = 1 + K1 / Q1 + K1 * K1;
    const stage1: Biquad = {
        b0: (Vh + (Vb * K1) / Q1 + K1 * K1) / a0_1,
        b1: (2 * (K1 * K1 - Vh)) / a0_1,
        b2: (Vh - (Vb * K1) / Q1 + K1 * K1) / a0_1,
        a1: (2 * (K1 * K1 - 1)) / a0_1,
        a2: (1 - K1 / Q1 + K1 * K1) / a0_1,
    };

    // Stage 2: RLB 2nd-order high-pass filter
    const f2 = 38.13547087602444;
    const Q2 = 0.5003270373238773;
    const K2 = Math.tan((Math.PI * f2) / sampleRate);
    const a0_2 = 1 + K2 / Q2 + K2 * K2;
    const stage2: Biquad = {
        b0: 1 / a0_2,
        b1: -2 / a0_2,
        b2: 1 / a0_2,
        a1: (2 * (K2 * K2 - 1)) / a0_2,
        a2: (1 - K2 / Q2 + K2 * K2) / a0_2,
    };

    return [stage1, stage2];
}

/** Runs a filter over a piece of a longer signal; `state` carries it from one piece to the next. */
function applyBiquad(input: Float32Array, biquad: Biquad, state: [number, number], out: Float32Array = new Float32Array(input.length)): Float32Array {
    const { b0, b1, b2, a1, a2 } = biquad;
    let [z1, z2] = state;
    for (let i = 0; i < input.length; i++) {
        const x = input[i]!;
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        out[i] = y;
    }
    state[0] = z1;
    state[1] = z2;
    return out;
}

/** Builds exact 4x polyphase windowed-sinc FIR phases (12 taps per phase) for BS.1770 true-peak estimation. */
function buildOversamplePhases(tapsPerPhase = 12): Float64Array[] {
    const phases: Float64Array[] = [];
    const half = tapsPerPhase / 2 - 1;
    // Blackman-windowed sinc interpolation at offsets 0.25, 0.5, 0.75 samples.
    for (let p = 1; p <= 3; p++) {
        const frac = p / 4;
        const taps = new Float64Array(tapsPerPhase);
        let sum = 0;
        for (let k = 0; k < tapsPerPhase; k++) {
            const n = k - half - frac;
            const sinc = Math.abs(n) < 1e-9 ? 1 : Math.sin(Math.PI * n) / (Math.PI * n);
            const u = (k + 0.5) / tapsPerPhase;
            const win = 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
            taps[k] = sinc * win;
            sum += taps[k]!;
        }
        for (let k = 0; k < tapsPerPhase; k++) taps[k] = taps[k]! / sum;
        phases.push(taps);
    }
    return phases;
}

const OVERSAMPLE_PHASES = buildOversamplePhases(12);

/**
 * Notes the highest amplitude of each block of `blockSamples`, between the samples too (4x sinc interpolation), where `peaks`
 * doesn't have a higher one yet. The first sample is number `from` of the whole sound.
 */
function notePeaks(samples: Float32Array, from: number, blockSamples: number, peaks: number[]): void {
    const tapsLen = OVERSAMPLE_PHASES[0]!.length;
    const center = tapsLen / 2 - 1;
    const len = samples.length;
    for (let start = 0; start < len;) {
        const block = Math.floor((from + start) / blockSamples), end = Math.min(len, (block + 1) * blockSamples - from);
        while (peaks.length <= block) peaks.push(0);
        let peak = peaks[block]!;
        for (let i = start; i < end; i++) {
            const direct = Math.abs(samples[i]!);
            if (direct > peak) peak = direct;
            if (i < center || i + tapsLen - center >= len) continue;
            for (const taps of OVERSAMPLE_PHASES) {
                let acc = 0;
                const base = i - center;
                for (let k = 0; k < tapsLen; k++) {
                    acc += samples[base + k]! * taps[k]!;
                }
                const abs = Math.abs(acc);
                if (abs > peak) peak = abs;
            }
        }
        peaks[block] = peak;
        start = end;
    }
}

const decibels = (amplitude: number) => amplitude > 0 ? 20 * Math.log10(amplitude) : -Infinity;

/** Measures peak sample amplitude across all channels using 4x sinc interpolation, in dBTP. */
export function measureTruePeakDb(channels: readonly Float32Array[]): number {
    const peaks = [0];
    for (const samples of channels) notePeaks(samples, 0, Infinity, peaks);
    return decibels(peaks[0]!);
}

/** The limiter's step: how finely peaks are noted, and the volume is set. */
const LIMIT_BLOCK_SEC = 0.001;
/** Blocks in the 100 ms the loudness is measured by. */
const HOP_BLOCKS = 100;

const loudnessOf = (energy: number) => energy > 0 ? -0.691 + 10 * Math.log10(energy) : -Infinity;

/**
 * Integrated loudness (LUFS) and 4x true peak (dBTP) per ITU-R BS.1770-4 of a sound given piece by piece, so a long one never
 * has to be in memory whole. The pieces may have any length: the answer is that of the whole. Uses 400 ms gating blocks stepping
 * by 100 ms, with a -70 LUFS absolute gate and -10 LU relative gate.
 */
export class LoudnessMeter {
    private readonly stages: [Biquad, Biquad];
    private readonly channels: { filters: [[number, number], [number, number]]; tail: Float32Array }[] = [];
    /** Energy of each block, all channels together. */
    private readonly energies: number[] = [];
    private samples = 0;
    /** Samples in each of `peaks`' blocks. */
    readonly blockSamples: number;
    /** The highest amplitude in each block, of all channels: what `limiterCurve` needs. */
    readonly peaks: number[] = [];

    constructor(sampleRate: number) {
        this.stages = kWeightingBiquads(sampleRate);
        this.blockSamples = Math.max(1, Math.round(LIMIT_BLOCK_SEC * sampleRate));
    }

    add(piece: readonly Float32Array[]): void {
        const length = piece[0]?.length ?? 0;
        if (!length) return;
        const weighted = piece.map((samples, index) => {
            const channel = this.channels[index] ??= { filters: [[0, 0], [0, 0]], tail: new Float32Array(0) };
            // The peak between two samples needs those around it, also across the border of two pieces.
            const joined = new Float32Array(channel.tail.length + length);
            joined.set(channel.tail);
            joined.set(samples, channel.tail.length);
            notePeaks(joined, this.samples - channel.tail.length, this.blockSamples, this.peaks);
            channel.tail = joined.slice(-OVERSAMPLE_PHASES[0]!.length);
            const first = applyBiquad(samples, this.stages[0], channel.filters[0]);
            return applyBiquad(first, this.stages[1], channel.filters[1], first);
        });
        for (let at = 0; at < length;) {
            const block = Math.floor((this.samples + at) / this.blockSamples), end = Math.min(length, (block + 1) * this.blockSamples - this.samples);
            let energy = 0;
            for (const samples of weighted) for (let i = at; i < end; i++) energy += samples[i]! * samples[i]!;
            this.energies[block] = (this.energies[block] ?? 0) + energy;
            at = end;
        }
        this.samples += length;
    }

    /** With a `curve` from limiterCurve, the loudness is that of the sound turned down by it; the peak stays that of the sound itself. */
    result(curve?: Float32Array | null): { integrated: number; truePeak: number } {
        const { energies: blocks, blockSamples, samples } = this, hopSamples = HOP_BLOCKS * blockSamples;
        const hops: number[] = [];
        let total = 0;
        for (let block = 0, hop = 0; block < blocks.length; block++) {
            const energy = blocks[block]! * (curve ? ((curve[block]! + curve[block + 1]!) / 2) ** 2 : 1);
            total += energy;
            hop += energy;
            if ((block + 1) % HOP_BLOCKS) continue;
            if ((block + 1) * blockSamples <= samples) hops.push(hop);
            hop = 0;
        }
        const truePeak = decibels(this.peaks.reduce((highest, peak) => Math.max(highest, peak), 0));
        const energies: number[] = [];
        if (hops.length < 4) {
            if (samples) energies.push(total / samples);
        } else for (let at = 3; at < hops.length; at++) energies.push((hops[at - 3]! + hops[at - 2]! + hops[at - 1]! + hops[at]!) / (4 * hopSamples));
        const mean = (list: number[]) => list.reduce((sum, energy) => sum + energy, 0) / list.length;
        const heard = energies.filter((energy) => loudnessOf(energy) > -70);
        if (!heard.length) return { integrated: -Infinity, truePeak };
        const relativeGate = loudnessOf(mean(heard)) - 10;
        const gated = heard.filter((energy) => loudnessOf(energy) > relativeGate);
        return { integrated: gated.length ? loudnessOf(mean(gated)) : -Infinity, truePeak };
    }
}

/** The loudness of a sound that is in memory whole. */
export function measureLoudness(channels: readonly Float32Array[], sampleRate: number): { integrated: number; truePeak: number } {
    const meter = new LoudnessMeter(sampleRate);
    meter.add(channels);
    return meter.result();
}

export type GainPoint = { timeSec: number; gain: number };

/**
 * Gain automation points for music ducking: lowers music to `duckGain` across foreground speech/clip intervals,
 * ramping smoothly over `attackSec` and `releaseSec` (merging intervals closer than `releaseSec`).
 */
export function duckingGainPoints(
    intervals: readonly { startSec: number; endSec: number }[],
    durationSec: number,
    { duckGain = 0.25, attackSec = 0.02, releaseSec = 0.4 }: { duckGain?: number; attackSec?: number; releaseSec?: number } = {},
): GainPoint[] {
    const valid = intervals
        .map((interval) => ({ startSec: Math.max(0, interval.startSec), endSec: Math.min(durationSec, interval.endSec) }))
        .filter((interval) => interval.endSec > interval.startSec)
        .sort((a, b) => a.startSec - b.startSec);

    const points: GainPoint[] = [{ timeSec: 0, gain: 1 }];
    if (!valid.length) return points;

    const merged: { startSec: number; endSec: number }[] = [];
    for (const current of valid) {
        const last = merged[merged.length - 1];
        if (last && current.startSec <= last.endSec + releaseSec) {
            last.endSec = Math.max(last.endSec, current.endSec);
        } else {
            merged.push({ ...current });
        }
    }

    for (const span of merged) {
        const duckStart = Math.max(0, span.startSec - attackSec);
        const holdStart = span.startSec;
        const releaseEnd = Math.min(durationSec, span.endSec + releaseSec);

        if (duckStart > 0) {
            points.push({ timeSec: duckStart, gain: 1 });
        } else {
            points[0] = { timeSec: 0, gain: duckGain };
        }
        if (holdStart > 0) points.push({ timeSec: holdStart, gain: duckGain });
        points.push({ timeSec: span.endSec, gain: duckGain });
        if (releaseEnd > span.endSec) points.push({ timeSec: releaseEnd, gain: 1 });
    }

    return points;
}

/** The gain at a moment: straight lines between the points, which are in order; before the first and after the last it stays. */
export function gainAt(points: readonly GainPoint[], timeSec: number): number {
    const next = points.findIndex((point) => point.timeSec > timeSec);
    if (next === 0) return points[0]!.gain;
    if (next < 0) return points.at(-1)!.gain;
    const before = points[next - 1]!, after = points[next]!;
    return before.gain + (after.gain - before.gain) * ((timeSec - before.timeSec) / (after.timeSec - before.timeSec));
}

/** Applies a fixed dB gain to audio channels in-place, hard-limiting samples to [-1, 1]. */
export function applyGain(channels: readonly Float32Array[], gainDb: number): void {
    if (!gainDb) return;
    const linear = 10 ** (gainDb / 20);
    for (const samples of channels) {
        for (let i = 0; i < samples.length; i++) {
            const scaled = samples[i]! * linear;
            samples[i] = scaled > 1 ? 1 : scaled < -1 ? -1 : scaled;
        }
    }
}

/** How fast the volume goes down before a peak, and comes back after it. */
const LIMIT_ATTACK_DB_PER_SEC = MAX_LIMIT_DB / 0.005;
const LIMIT_RELEASE_DB_PER_SEC = MAX_LIMIT_DB / LIMIT_RELEASE_SEC;

/**
 * How much to turn a sound down at the edges of a LoudnessMeter's blocks, so that no peak passes TRUE_PEAK_DB once it is turned up
 * by `gainDb`: down in the few milliseconds before a peak and back up after it, everything else as it was. One more value than
 * blocks. Null: no peak passes it. It is that of the whole sound, so its chapters fit together.
 */
export function limiterCurve({ peaks, blockSamples }: Pick<LoudnessMeter, "peaks" | "blockSamples">, gainDb: number, sampleRate: number): Float32Array | null {
    const reduction = new Float32Array(peaks.length + 1), blockSec = blockSamples / sampleRate;
    let limits = false;
    for (const [block, peak] of peaks.entries()) {
        const over = decibels(peak) + gainDb - TRUE_PEAK_DB;
        if (over <= 0) continue;
        limits = true;
        reduction[block] = Math.max(reduction[block]!, over);
        reduction[block + 1] = over;
    }
    if (!limits) return null;
    for (let edge = 1; edge < reduction.length; edge++) reduction[edge] = Math.max(reduction[edge]!, reduction[edge - 1]! - LIMIT_RELEASE_DB_PER_SEC * blockSec);
    for (let edge = reduction.length - 2; edge >= 0; edge--) reduction[edge] = Math.max(reduction[edge]!, reduction[edge + 1]! - LIMIT_ATTACK_DB_PER_SEC * blockSec);
    return reduction.map((db) => 10 ** (-db / 20));
}

/**
 * The gain that brings a measured sound to LOUDNESS_LUFS, and the limiter's curve for the peaks it takes too far. A bang counts for
 * much of the loudness, so once it is turned down the rest may go up a little more: measured again until that hardly changes.
 */
export function levelling(meter: LoudnessMeter, sampleRate: number): { gainDb: number; curve: Float32Array | null } {
    const measured = meter.result();
    let gainDb = loudnessGainDb(measured), curve = limiterCurve(meter, gainDb, sampleRate);
    for (let round = 0; curve && round < 4; round++) {
        const next = loudnessGainDb({ ...meter.result(curve), truePeak: measured.truePeak });
        if (Math.abs(next - gainDb) < 0.1) break;
        gainDb = next;
        curve = limiterCurve(meter, gainDb, sampleRate);
    }
    return { gainDb, curve };
}

/** Turns the peaks down in-place as `limiterCurve` says. The channels' first sample is number `from` of the whole sound. */
export function applyLimiter(channels: readonly Float32Array[], curve: Float32Array, blockSamples: number, from = 0): void {
    const length = channels[0]?.length ?? 0;
    for (let start = 0; start < length;) {
        const block = Math.floor((from + start) / blockSamples), first = block * blockSamples - from, end = Math.min(length, first + blockSamples);
        const before = curve[block] ?? 1, step = ((curve[block + 1] ?? 1) - before) / blockSamples;
        if (before !== 1 || step) for (const samples of channels) for (let i = start; i < end; i++) samples[i] = samples[i]! * (before + step * (i - first));
        start = end;
    }
}
