import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * The machine serving the app in development, as this device can reach it: the page's host on web,
 * Metro's host in Expo Go, the emulator's alias for its host on Android.
 */
export function devMachineHost(): string {
    const webHost = Platform.OS === "web" ? (globalThis as { location?: Location }).location?.hostname : undefined;
    if (webHost) return webHost;
    const metroHost = Constants.expoConfig?.hostUri?.split(":")[0];
    if (metroHost) return metroHost;
    return Platform.OS === "android" ? "10.0.2.2" : "localhost";
}

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

/**
 * In development, a localhost URL (like local Supabase's http://127.0.0.1:54321) means "the dev
 * machine", which a phone or emulator reaches by another address. Other URLs are left alone.
 */
export function onDevMachine(url: string): string {
    if (!__DEV__) return url;
    const parsed = new URL(url);
    if (!LOOPBACK.has(parsed.hostname)) return url;
    parsed.hostname = devMachineHost();
    return parsed.toString().replace(/\/$/, "");
}
