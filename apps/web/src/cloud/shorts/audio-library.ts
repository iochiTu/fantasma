import { useEffect, useState, useSyncExternalStore } from "react";
import { t } from "@workbench/lib/i18n";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { findFile, saveFile } from "../stories/files";
import type { StylePresetId } from "./store";
import type { TemplateId } from "./templates";

export const BUILTIN_BGM_IDS = ["suspense", "romance", "storytime", "upbeat", "anime", "minimal"] as const;
export type BuiltinBgmId = (typeof BUILTIN_BGM_IDS)[number];

export const BUILTIN_SFX_IDS = ["whoosh", "boom", "sting", "ding", "heartbeat", "sparkle"] as const;
export type BuiltinSfxId = (typeof BUILTIN_SFX_IDS)[number];

export type BuiltinAudioId = BuiltinBgmId | BuiltinSfxId;

export type BuiltinAudioTrack = {
    id: BuiltinAudioId;
    kind: "bgm" | "sfx";
    durationSec: number;
    defaultVolume: number;
};

export const BUILTIN_BGM_TRACKS: readonly BuiltinAudioTrack[] = BUILTIN_BGM_IDS.map((id) => ({
    id,
    kind: "bgm",
    durationSec: 8,
    defaultVolume: 0.22,
}));

const SFX_DURATIONS: Record<BuiltinSfxId, number> = {
    whoosh: 0.6,
    boom: 1.2,
    sting: 1.0,
    ding: 0.5,
    heartbeat: 1.4,
    sparkle: 0.8,
};

export const BUILTIN_SFX_CUES: readonly BuiltinAudioTrack[] = BUILTIN_SFX_IDS.map((id) => ({
    id,
    kind: "sfx",
    durationSec: SFX_DURATIONS[id],
    defaultVolume: 0.85,
}));

const TRACK_MAP = new Map<BuiltinAudioId, BuiltinAudioTrack>(
    [...BUILTIN_BGM_TRACKS, ...BUILTIN_SFX_CUES].map((entry) => [entry.id, entry]),
);

const SAMPLE_RATE = 22_050;

export function recommendedBgmForTemplate(id: TemplateId): BuiltinBgmId {
    switch (id) {
        case "drama":
            return "suspense";
        case "faceless":
            return "storytime";
        case "ad":
            return "upbeat";
        case "animation":
            return "anime";
        default:
            return "minimal";
    }
}

export function recommendedBgmForStyle(style: StylePresetId): BuiltinBgmId {
    switch (style) {
        case "cinematic":
            return "suspense";
        case "energetic":
            return "upbeat";
        case "documentary":
            return "storytime";
        case "anime":
            return "anime";
        default:
            return "minimal";
    }
}

export function isBuiltinAudioId(value: unknown): value is BuiltinAudioId {
    return typeof value === "string" && TRACK_MAP.has(value as BuiltinAudioId);
}

/** Reactive lookup of a Library asset's built-in audio id, if it came from this catalog. */
export function useBuiltinAudioId(assetId: string | undefined): BuiltinAudioId | undefined {
    return useAssetStore((state) => {
        if (!assetId) return undefined;
        const raw = state.assets.find((asset) => asset.id === assetId)?.metadata?.builtinAudioId;
        return isBuiltinAudioId(raw) ? raw : undefined;
    });
}

function softEnv(localTime: number, length: number, attack = 0.015, release = 0.08): number {
    if (localTime < 0 || localTime >= length) return 0;
    const up = attack > 0 ? Math.min(1, localTime / attack) : 1;
    const down = release > 0 ? Math.min(1, (length - localTime) / release) : 1;
    return up * down;
}

function loopFade(t: number, durationSec: number, fadeSec = 0.06): number {
    const start = Math.min(1, t / fadeSec);
    const end = Math.min(1, (durationSec - t) / fadeSec);
    return Math.min(start, end);
}

function chordTone(t: number, freqs: readonly number[]): number {
    let sum = 0;
    for (const f of freqs) {
        sum += Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t);
    }
    return sum / (freqs.length * 1.35);
}

function noiseSample(seed: number): number {
    const next = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (next / 0x80000000) - 1;
}

function renderTrackSamples(id: BuiltinAudioId, durationSec: number): Float32Array {
    const total = Math.max(1, Math.round(durationSec * SAMPLE_RATE));
    const samples = new Float32Array(total);
    let lp1 = 0;
    let lp2 = 0;
    let rng = 0x13572468;

    const alphaFor = (cutoffHz: number) => Math.min(1, (2 * Math.PI * cutoffHz) / SAMPLE_RATE);

    for (let i = 0; i < total; i++) {
        const t = i / SAMPLE_RATE;
        let sample = 0;

        switch (id) {
            case "suspense": {
                const bassRoots = [110, 110, 98, 103.83];
                const bar = Math.floor(t / 2) % bassRoots.length;
                const root = bassRoots[bar]!;
                const beatPos = t % 0.5;
                const pulse = Math.exp(-beatPos * 7) * 0.45 + 0.25;
                const drone = 0.55 * Math.sin(2 * Math.PI * root * t) + 0.3 * Math.sin(2 * Math.PI * root * 0.5 * t);
                const tension = 0.14 * Math.sin(2 * Math.PI * (root * 3.17) * t) * softEnv(t % 2, 2, 0.25, 0.6);
                sample = (drone * pulse + tension) * loopFade(t, durationSec);
                const a = alphaFor(900);
                lp1 += a * (sample - lp1);
                sample = lp1;
                break;
            }
            case "romance": {
                const chords = [
                    [261.63, 329.63, 392.0, 493.88],
                    [220.0, 261.63, 329.63, 392.0],
                    [174.61, 220.0, 261.63, 349.23],
                    [196.0, 246.94, 293.66, 329.63],
                ];
                const step = Math.floor(t / 2) % chords.length;
                const local = t % 2;
                const env = softEnv(local, 2, 0.03, 0.9) * (0.45 + 0.55 * Math.exp(-local * 1.4));
                const bass = 0.28 * Math.sin(2 * Math.PI * (chords[step]![0]! * 0.5) * t);
                sample = (chordTone(t, chords[step]!) * 0.55 * env + bass * env) * loopFade(t, durationSec);
                const a = alphaFor(1600);
                lp1 += a * (sample - lp1);
                sample = lp1;
                break;
            }
            case "storytime": {
                const chords = [
                    [293.66, 349.23, 440.0],
                    [246.94, 293.66, 392.0],
                    [261.63, 329.63, 392.0],
                    [220.0, 261.63, 329.63],
                ];
                const bar = Math.floor(t / 2) % chords.length;
                const barLocal = t % 2;
                const beatLocal = t % 0.5;
                const thump = 0.35 * Math.sin(2 * Math.PI * (90 - beatLocal * 120) * beatLocal) * Math.exp(-beatLocal * 28);
                const pad = chordTone(t, chords[bar]!) * 0.42 * softEnv(barLocal, 2, 0.08, 0.5);
                sample = (pad + thump) * loopFade(t, durationSec);
                const a = alphaFor(1200);
                lp1 += a * (sample - lp1);
                sample = lp1;
                break;
            }
            case "upbeat": {
                const roots = [130.81, 146.83, 164.81, 196.0];
                const bar = Math.floor(t / 2) % roots.length;
                const sixteenth = t % 0.25;
                const beat = t % 0.5;
                const bassEnv = Math.exp(-sixteenth * 10);
                const bass = 0.38 * Math.sin(2 * Math.PI * roots[bar]! * t) * bassEnv;
                const stab = chordTone(t, [roots[bar]! * 2, roots[bar]! * 2.5, roots[bar]! * 3]) * 0.32 * Math.exp(-beat * 7);
                const kick = 0.35 * Math.sin(2 * Math.PI * (120 * Math.exp(-beat * 18) + 45) * beat) * Math.exp(-beat * 22);
                sample = (bass + stab + kick) * loopFade(t, durationSec);
                const a = alphaFor(2200);
                lp1 += a * (sample - lp1);
                sample = lp1;
                break;
            }
            case "anime": {
                const arp = [523.25, 659.25, 783.99, 1046.5, 783.99, 659.25, 587.33, 493.88];
                const noteLen = 0.25;
                const idx = Math.floor(t / noteLen) % arp.length;
                const local = t % noteLen;
                const lead = 0.34 * Math.sin(2 * Math.PI * arp[idx]! * t) * softEnv(local, noteLen, 0.01, 0.14);
                const barRoot = [130.81, 146.83, 164.81, 146.83][Math.floor(t / 2) % 4]!;
                const bass = 0.35 * Math.sin(2 * Math.PI * barRoot * t) * (0.4 + 0.6 * Math.exp(-(t % 0.5) * 6));
                sample = (lead + bass) * loopFade(t, durationSec);
                const a = alphaFor(2400);
                lp1 += a * (sample - lp1);
                sample = lp1;
                break;
            }
            case "minimal": {
                const chords = [
                    [220.0, 277.18, 329.63],
                    [196.0, 246.94, 293.66],
                ];
                const idx = Math.floor(t / 4) % chords.length;
                const local = t % 4;
                sample = chordTone(t, chords[idx]!) * 0.42 * softEnv(local, 4, 0.45, 0.65) * loopFade(t, durationSec);
                const a = alphaFor(1100);
                lp1 += a * (sample - lp1);
                sample = lp1;
                break;
            }
            case "whoosh": {
                rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
                const raw = noiseSample(rng);
                const cutoff = 350 + 2600 * Math.sin(Math.PI * (t / durationSec));
                const a = alphaFor(cutoff);
                lp1 += a * (raw - lp1);
                const hp = lp1 - lp2;
                lp2 += alphaFor(180) * (lp1 - lp2);
                sample = hp * 0.85 * softEnv(t, durationSec, 0.16, 0.25);
                break;
            }
            case "boom": {
                const freq = 140 * Math.exp(-t * 4.5) + 42;
                sample = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 3.2) * softEnv(t, durationSec, 0.006, 0.25) * 0.9;
                break;
            }
            case "sting": {
                const swell = softEnv(t, durationSec, 0.05, 0.55) * Math.exp(-t * 1.4);
                sample = (0.45 * Math.sin(2 * Math.PI * 311.13 * t)
                    + 0.45 * Math.sin(2 * Math.PI * 329.63 * t)
                    + 0.3 * Math.sin(2 * Math.PI * 155.56 * t)) * swell;
                break;
            }
            case "ding": {
                const tone = t < 0.14
                    ? Math.sin(2 * Math.PI * 880 * t)
                    : 0.9 * Math.sin(2 * Math.PI * 1318.5 * t);
                sample = tone * Math.exp(-t * 5.5) * softEnv(t, durationSec, 0.005, 0.12) * 0.7;
                break;
            }
            case "heartbeat": {
                const cycle = t % 0.7;
                const hit1 = cycle < 0.2 ? Math.sin(2 * Math.PI * 62 * cycle) * Math.exp(-cycle * 18) : 0;
                const off = cycle - 0.19;
                const hit2 = off >= 0 && off < 0.22 ? 0.8 * Math.sin(2 * Math.PI * 56 * off) * Math.exp(-off * 16) : 0;
                sample = (hit1 + hit2) * 0.9 * softEnv(t, durationSec, 0.005, 0.08);
                break;
            }
            case "sparkle": {
                const notes = [783.99, 987.77, 1174.66, 1567.98];
                const step = Math.min(notes.length - 1, Math.floor(t / 0.11));
                const local = t - step * 0.11;
                sample = 0.5 * Math.sin(2 * Math.PI * notes[step]! * t) * Math.exp(-local * 7) * softEnv(t, durationSec, 0.01, 0.2);
                break;
            }
        }
        samples[i] = Math.max(-0.95, Math.min(0.95, sample));
    }
    return samples;
}

function encodePcmWav(samples: Float32Array): Blob {
    const dataBytes = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const writeText = (offset: number, text: string) => {
        for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeText(0, "RIFF");
    view.setUint32(4, 36 + dataBytes, true);
    writeText(8, "WAVE");
    writeText(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, SAMPLE_RATE, true);
    view.setUint32(28, SAMPLE_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, "data");
    view.setUint32(40, dataBytes, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
        view.setInt16(offset, Math.round(samples[i]! * 32_767), true);
        offset += 2;
    }
    return new Blob([buffer], { type: "audio/wav" });
}

/** Generates a clean royalty-free WAV blob for any built-in BGM or SFX id. */
export function synthesizeBuiltinAudio(id: BuiltinAudioId): Blob {
    const track = TRACK_MAP.get(id)!;
    return encodePcmWav(renderTrackSamples(id, track.durationSec));
}

/** Ensures a built-in audio track is saved in the workbench Library (deduplicated by `builtinAudioId`). */
export async function ensureBuiltinAudioAsset(
    id: BuiltinAudioId,
    title: string,
): Promise<{ assetId: string; durationSec: number }> {
    const track = TRACK_MAP.get(id)!;
    const existing = await findFile((metadata) => metadata.builtinAudioId === id);
    if (existing) {
        return { assetId: existing, durationSec: track.durationSec };
    }
    const blob = synthesizeBuiltinAudio(id);
    const assetId = await saveFile(blob, {
        kind: "audio",
        title,
        durationSec: track.durationSec,
        source: t("workbench:cloud.shorts.audioLibrary.source"),
        metadata: {
            builtinAudioId: id,
            builtinAudioKind: track.kind,
        },
    });
    return { assetId, durationSec: track.durationSec };
}

const previewUrls = new Map<BuiltinAudioId, string>();
let activePlayer: HTMLAudioElement | null = null;
let playingAudioId: BuiltinAudioId | null = null;
const listeners = new Set<() => void>();

function notifyPreviewListeners() {
    listeners.forEach((listener) => listener());
}

function previewUrlFor(id: BuiltinAudioId): string {
    const cached = previewUrls.get(id);
    if (cached) return cached;
    const url = URL.createObjectURL(synthesizeBuiltinAudio(id));
    previewUrls.set(id, url);
    return url;
}

export function stopAudioPreview(): void {
    if (activePlayer) {
        activePlayer.pause();
        activePlayer.removeAttribute("src");
        activePlayer = null;
    }
    if (playingAudioId !== null) {
        playingAudioId = null;
        notifyPreviewListeners();
    }
}

export function toggleAudioPreview(id: BuiltinAudioId): void {
    if (playingAudioId === id) {
        stopAudioPreview();
        return;
    }
    stopAudioPreview();
    if (typeof Audio === "undefined") return;
    const player = new Audio(previewUrlFor(id));
    const track = TRACK_MAP.get(id);
    player.volume = track?.kind === "bgm" ? 0.5 : 0.75;
    player.loop = track?.kind === "bgm";
    player.onended = () => {
        if (activePlayer === player) {
            activePlayer = null;
            playingAudioId = null;
            notifyPreviewListeners();
        }
    };
    activePlayer = player;
    playingAudioId = id;
    notifyPreviewListeners();
    void player.play().catch(() => {
        if (activePlayer === player) {
            activePlayer = null;
            playingAudioId = null;
            notifyPreviewListeners();
        }
    });
}

function subscribePreview(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function getPreviewSnapshot(): BuiltinAudioId | null {
    return playingAudioId;
}

/** Auditions built-in BGM/SFX tracks without creating Library assets; cleans up on unmount. */
export function useAudioPreview() {
    const playingId = useSyncExternalStore(subscribePreview, getPreviewSnapshot, () => null);
    const [activeOwner] = useState(() => Symbol("audio-preview"));

    useEffect(() => () => {
        if (activeOwner && listeners.size <= 1) {
            stopAudioPreview();
        }
    }, [activeOwner]);

    return {
        playingId,
        toggle: toggleAudioPreview,
        stop: stopAudioPreview,
    };
}
