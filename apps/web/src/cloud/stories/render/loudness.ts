/**
 * ITU-R BS.1770-4 integrated loudness (LUFS) and 4x oversampled true peak (dBTP) meter, plus gain leveling and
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

function applyBiquad(input: Float32Array, biquad: Biquad, out: Float32Array = new Float32Array(input.length)): Float32Array {
    const { b0, b1, b2, a1, a2 } = biquad;
    let z1 = 0;
    let z2 = 0;
    for (let i = 0; i < input.length; i++) {
        const x = input[i]!;
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        out[i] = y;
    }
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

/** Measures peak sample amplitude across all channels using 4x sinc interpolation, in dBTP. */
export function measureTruePeakDb(channels: readonly Float32Array[]): number {
    let peak = 0;
    const tapsLen = OVERSAMPLE_PHASES[0]!.length;
    const center = tapsLen / 2 - 1;
    for (const samples of channels) {
        const len = samples.length;
        for (let i = 0; i < len; i++) {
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
    }
    return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}

/**
 * Measures integrated loudness (LUFS) and 4x true peak (dBTP) per ITU-R BS.1770-4 (stereo/mono channels).
 * Uses 400 ms gating blocks stepping by 100 ms, with a -70 LUFS absolute gate and -10 LU relative gate.
 */
export function measureLoudness(channels: readonly Float32Array[], sampleRate: number): { integrated: number; truePeak: number } {
    if (!channels.length || !channels[0]?.length) return { integrated: -Infinity, truePeak: -Infinity };
    const totalSamples = channels[0].length;
    const truePeak = measureTruePeakDb(channels);
    const [stage1, stage2] = kWeightingBiquads(sampleRate);
    const weighted = channels.map((channel) => {
        const s1 = applyBiquad(channel, stage1);
        return applyBiquad(s1, stage2, s1);
    });

    const blockSamples = Math.max(1, Math.round(0.4 * sampleRate));
    const hopSamples = Math.max(1, Math.round(0.1 * sampleRate));

    // Prefix sums of squared K-weighted samples allow O(1) mean-square energy per 400 ms block.
    const prefix = weighted.map((channel) => {
        const sum = new Float64Array(totalSamples + 1);
        for (let i = 0; i < totalSamples; i++) {
            const v = channel[i]!;
            sum[i + 1] = sum[i]! + v * v;
        }
        return sum;
    });

    const blockEnergy = (start: number, end: number): number => {
        const len = end - start;
        if (len <= 0) return 0;
        let energy = 0;
        for (const sum of prefix) energy += (sum[end]! - sum[start]!) / len;
        return energy;
    };

    const blocks: { energy: number; loudness: number }[] = [];
    if (totalSamples < blockSamples) {
        const energy = blockEnergy(0, totalSamples);
        const loudness = energy > 0 ? -0.691 + 10 * Math.log10(energy) : -Infinity;
        if (loudness > -70) blocks.push({ energy, loudness });
    } else {
        for (let start = 0; start + blockSamples <= totalSamples; start += hopSamples) {
            const energy = blockEnergy(start, start + blockSamples);
            const loudness = energy > 0 ? -0.691 + 10 * Math.log10(energy) : -Infinity;
            if (loudness > -70) blocks.push({ energy, loudness });
        }
    }

    if (!blocks.length) return { integrated: -Infinity, truePeak };

    const ungatedMean = blocks.reduce((sum, block) => sum + block.energy, 0) / blocks.length;
    const relativeGate = -0.691 + 10 * Math.log10(ungatedMean) - 10;
    const gated = blocks.filter((block) => block.loudness > relativeGate);
    if (!gated.length) return { integrated: -Infinity, truePeak };

    const gatedMean = gated.reduce((sum, block) => sum + block.energy, 0) / gated.length;
    const integrated = gatedMean > 0 ? -0.691 + 10 * Math.log10(gatedMean) : -Infinity;
    return { integrated, truePeak };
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
