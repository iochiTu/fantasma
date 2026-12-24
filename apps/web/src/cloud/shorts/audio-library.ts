import { builtinAudioTrack, isBuiltinAudioId, synthesizeBuiltinAudio, type BuiltinAudioId, type BuiltinBgmId } from "@fantasmai/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { t } from "@workbench/lib/i18n";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { findFile, saveFile } from "../stories/files";
import type { StylePresetId } from "./store";
import type { TemplateId } from "./templates";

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

/** Reactive lookup of a Library asset's built-in audio id, if it came from this catalog. */
export function useBuiltinAudioId(assetId: string | undefined): BuiltinAudioId | undefined {
    return useAssetStore((state) => {
        if (!assetId) return undefined;
        const raw = state.assets.find((asset) => asset.id === assetId)?.metadata?.builtinAudioId;
        return isBuiltinAudioId(raw) ? raw : undefined;
    });
}

const audioBlob = (id: BuiltinAudioId) => new Blob([synthesizeBuiltinAudio(id)], { type: "audio/wav" });

/** Ensures a built-in audio track is saved in the workbench Library (deduplicated by `builtinAudioId`). */
export async function ensureBuiltinAudioAsset(
    id: BuiltinAudioId,
    title: string,
): Promise<{ assetId: string; durationSec: number }> {
    const track = builtinAudioTrack(id);
    const existing = await findFile((metadata) => metadata.builtinAudioId === id);
    if (existing) {
        return { assetId: existing, durationSec: track.durationSec };
    }
    const blob = audioBlob(id);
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
    const url = URL.createObjectURL(audioBlob(id));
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
    const music = builtinAudioTrack(id).kind === "bgm";
    player.volume = music ? 0.5 : 0.75;
    player.loop = music;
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
