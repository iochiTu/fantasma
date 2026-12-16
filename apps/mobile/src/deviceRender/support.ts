import AsyncStorage from "@react-native-async-storage/async-storage";
import { renderSize, type AspectRatio, type RenderResolution } from "@fantasmai/contracts";
import Constants from "expo-constants";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { onRenderHostEvent, requestRenderHost, sendToRenderHost } from "./host";
import { withinDeviceRenderLimits } from "./limits";

/**
 * Whether this phone can render a video itself: its engine encodes H.264 and AAC at that size, and the render is within
 * DEVICE_RENDER_LIMITS. Answers are kept per app and OS version (an update may add or drop an encoder), so the engine is
 * asked once. `EXPO_PUBLIC_DEVICE_RENDER=off` turns phone renders off, sending every render to the server.
 */

const STORAGE_KEY = "fantasmai.deviceRenderSupport.v1";
/** How long the engine may take to answer a check before the server renders instead (it loads in about a second). */
const CHECK_TIMEOUT_MS = 15_000;
const VERSION = `${Constants.expoConfig?.version ?? "?"}/${Platform.OS}/${String(Platform.Version)}`;

const known = new Map<string, boolean>();
const asking = new Map<string, Promise<boolean>>();
let saved: Promise<void> | undefined;

export const deviceRendersOff = () => Platform.OS === "web" || process.env.EXPO_PUBLIC_DEVICE_RENDER === "off";

function readSaved(): Promise<void> {
    saved ??= AsyncStorage.getItem(STORAGE_KEY).then((text) => {
        const parsed: unknown = text ? JSON.parse(text) : undefined;
        if (!parsed || typeof parsed !== "object") return;
        for (const [key, value] of Object.entries(parsed)) if (key.startsWith(`${VERSION}:`) && typeof value === "boolean") known.set(key, value);
    }).catch(() => undefined);
    return saved;
}

/** The engine's answer, or undefined when it didn't give one in time (or couldn't start). */
function ask(width: number, height: number): Promise<boolean | undefined> {
    return new Promise((resolve) => {
        let unsubscribe = () => {};
        const timer = setTimeout(() => { unsubscribe(); resolve(undefined); }, CHECK_TIMEOUT_MS);
        unsubscribe = onRenderHostEvent((event) => {
            if (event.type !== "support" || event.width !== width || event.height !== height) return;
            clearTimeout(timer);
            unsubscribe();
            resolve(event.supported);
        });
        requestRenderHost().then(() => sendToRenderHost({ type: "check", width, height }), () => {
            clearTimeout(timer);
            unsubscribe();
            resolve(undefined);
        });
    });
}

/** Whether the phone's engine encodes this size: asked once per app and OS version (an engine that didn't answer is asked again later). */
export async function deviceCanEncode(width: number, height: number): Promise<boolean> {
    if (deviceRendersOff()) return false;
    await readSaved();
    const key = `${VERSION}:${width}x${height}`;
    const answer = known.get(key);
    if (answer !== undefined) return answer;
    let pending = asking.get(key);
    if (!pending) {
        pending = ask(width, height).then(async (supported) => {
            asking.delete(key);
            if (supported === undefined) return false;
            known.set(key, supported);
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(known))).catch(() => undefined);
            return supported;
        });
        asking.set(key, pending);
    }
    return pending;
}

export type DeviceRenderSupport = "checking" | "yes" | "no";

/** Whether this phone renders a video of this shape, resolution and length itself (else the server does). */
export function useDeviceRenderSupport(target: { aspect: AspectRatio; resolution: RenderResolution; durationSec: number } | undefined): DeviceRenderSupport {
    const { width = 0, height = 0 } = target ? renderSize(target.aspect, target.resolution) : {};
    const fits = target ? withinDeviceRenderLimits(target.resolution, target.durationSec) : false;
    const key = width && fits && !deviceRendersOff() ? `${VERSION}:${width}x${height}` : undefined;
    const [answers, setAnswers] = useState<Record<string, boolean>>({});
    useEffect(() => {
        if (!key || key in answers) return;
        let live = true;
        void deviceCanEncode(width, height).then((supported) => {
            if (live) setAnswers((current) => ({ ...current, [key]: supported }));
        });
        return () => { live = false; };
    }, [key, width, height, answers]);
    if (!key) return "no";
    const answer = answers[key] ?? known.get(key);
    return answer === undefined ? "checking" : answer ? "yes" : "no";
}
