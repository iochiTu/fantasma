import {
    RENDER_SECONDS_PER_CREDIT, SERVER_RENDER_CREDIT_MULTIPLIER, renderCredits, renderSize, serverRenderCredits, type AspectRatio, type RenderResolution,
} from "@fantasmai/contracts";
import { useSyncExternalStore } from "react";
import { checkBrowserRenderSupport } from "@fantasmai/story-render";

/**
 * What a Short's export costs here. This browser renders it for renderCredits when it can encode that size
 * (checkBrowserRenderSupport); otherwise renderProjectVideo hands it to the server, which costs serverRenderCredits.
 * The check is asynchronous, so it runs once per size and its answer is kept: until it arrives the browser's price is
 * shown, and components that call useShortRenderSupport() draw again once it does.
 */
const known = new Map<string, boolean>();
const checking = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

const sizeKey = (aspectRatio: AspectRatio, resolution: RenderResolution) => `${aspectRatio}@${resolution}`;

/** Whether this browser renders a Short of this size itself; undefined until known (asking starts the check). */
export function browserRendersShort(aspectRatio: AspectRatio, resolution: RenderResolution): boolean | undefined {
    const key = sizeKey(aspectRatio, resolution);
    if (known.has(key)) return known.get(key);
    if (!checking.has(key)) {
        checking.add(key);
        void checkBrowserRenderSupport(renderSize(aspectRatio, resolution)).catch(() => false).then((supported) => {
            checking.delete(key);
            known.set(key, supported);
            version += 1;
            for (const listener of listeners) listener();
        });
    }
    return undefined;
}

/** Credits a Short's export of this length and size costs here: the server's price when this browser can't render it. */
export function shortRenderCredits(durationSec: number, aspectRatio: AspectRatio, resolution: RenderResolution): number {
    return browserRendersShort(aspectRatio, resolution) === false ? serverRenderCredits(durationSec) : renderCredits(durationSec);
}

/** Output seconds one export credit buys here, for the AI director's budget. */
export function shortRenderSecondsPerCredit(aspectRatio: AspectRatio, resolution: RenderResolution): number {
    return browserRendersShort(aspectRatio, resolution) === false ? RENDER_SECONDS_PER_CREDIT / SERVER_RENDER_CREDIT_MULTIPLIER : RENDER_SECONDS_PER_CREDIT;
}

/** Draws the component again when a size check finishes; the number changes each time, for memo dependencies. */
export function useShortRenderSupport(): number {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => version, () => version);
}
