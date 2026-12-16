import {
    RENDER_HOST_RECEIVE, type RenderHostCommand, type RenderHostEvent,
} from "@fantasmai/story-render/host-protocol";
import { Asset } from "expo-asset";
import { File as LocalFile, Paths } from "expo-file-system";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type RefAttributes } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { WebView as NativeWebView, type WebViewMessageEvent, type WebViewProps } from "react-native-webview";

// react-native-webview's types see another copy of React's types (as react-native-keyboard-controller's do in
// components/ui.tsx), which makes every prop `never`; this gives it this app's.
const WebView = NativeWebView as unknown as ComponentType<WebViewProps & RefAttributes<NativeWebView>>;
type WebView = NativeWebView;

/**
 * The phone's render engine: the shared story renderer running in a hidden WebView (`render-host/`, built into
 * `assets/render-host.html`), so renders use the phone's own browser engine (WebKit on iPhone, Chromium on Android)
 * and its hardware video encoder. Mounted once at the root (`<RenderHost />`), and only loaded once something asks for
 * it (`requestRenderHost`). The page and the files it reads sit in the app's cache folder, the only folder it may read.
 */

type Listener = (event: RenderHostEvent) => void;

let wanted = false;
let webView: WebView | null = null;
let ready: { userAgent: string } | null = null;
const wantListeners = new Set<() => void>();
const eventListeners = new Set<Listener>();
let readyWaiters: { resolve: () => void; reject: (error: Error) => void }[] = [];

/** How long the page may take to load before the engine counts as unavailable. */
const READY_TIMEOUT_MS = 20_000;

export class RenderHostUnavailableError extends Error {
    constructor(message = "The render engine did not start") {
        super(message);
        this.name = "RenderHostUnavailableError";
    }
}

/** Loads the render page (once) and resolves when it listens for commands. */
export function requestRenderHost(): Promise<void> {
    if (Platform.OS === "web") return Promise.reject(new RenderHostUnavailableError("Rendering on this device needs the phone app"));
    if (!wanted) {
        wanted = true;
        wantListeners.forEach((listener) => listener());
    }
    if (ready) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
        const waiter = { resolve, reject };
        readyWaiters.push(waiter);
        setTimeout(() => {
            if (!readyWaiters.includes(waiter)) return;
            readyWaiters = readyWaiters.filter((item) => item !== waiter);
            reject(new RenderHostUnavailableError());
        }, READY_TIMEOUT_MS);
    });
}

/** The user agent of the page's engine, once it has loaded. */
export function renderHostUserAgent(): string | undefined {
    return ready?.userAgent;
}

/** Sends a command to the render page. */
export function sendToRenderHost(command: RenderHostCommand): void {
    if (!webView || !ready) throw new RenderHostUnavailableError();
    webView.injectJavaScript(`window.${RENDER_HOST_RECEIVE}(${JSON.stringify(command)});true;`);
}

/** Hears every event from the render page until the returned function is called. */
export function onRenderHostEvent(listener: Listener): () => void {
    eventListeners.add(listener);
    return () => eventListeners.delete(listener);
}

function setReady(value: { userAgent: string } | null) {
    ready = value;
    if (!value) return;
    const waiters = readyWaiters;
    readyWaiters = [];
    waiters.forEach((waiter) => waiter.resolve());
}

function failWaiters(error: Error) {
    const waiters = readyWaiters;
    readyWaiters = [];
    waiters.forEach((waiter) => waiter.reject(error));
}

/** Copies the bundled page into the cache folder (once per build of it) and returns its address. */
async function preparePage(): Promise<string> {
    const asset = Asset.fromModule(require("../../assets/render-host.html"));
    await asset.downloadAsync();
    if (!asset.localUri) throw new RenderHostUnavailableError("The render page is missing");
    const page = new LocalFile(Paths.cache, `render-host-${asset.hash ?? "dev"}.html`);
    if (!page.exists) new LocalFile(asset.localUri).copy(page);
    return page.uri;
}

function useWanted(): boolean {
    return useSyncExternalStore((listener) => {
        wantListeners.add(listener);
        return () => wantListeners.delete(listener);
    }, () => wanted);
}

export function RenderHost() {
    const active = useWanted();
    const [uri, setUri] = useState<string | null>(null);
    const [generation, setGeneration] = useState(0);
    const ref = useRef<WebView>(null);

    useEffect(() => {
        if (!active || uri) return;
        let alive = true;
        preparePage().then((pageUri) => { if (alive) setUri(pageUri); }, (error: unknown) => {
            failWaiters(error instanceof Error ? error : new RenderHostUnavailableError());
        });
        return () => { alive = false; };
    }, [active, uri]);

    useEffect(() => () => {
        webView = null;
        setReady(null);
    }, []);

    if (!active || !uri) return null;

    const onMessage = (event: WebViewMessageEvent) => {
        let message: RenderHostEvent;
        try {
            message = JSON.parse(event.nativeEvent.data) as RenderHostEvent;
        } catch {
            return;
        }
        if (message.type === "ready") {
            webView = ref.current;
            setReady({ userAgent: message.userAgent });
        }
        eventListeners.forEach((listener) => listener(message));
    };

    const restart = () => {
        // The page's process ended (memory pressure, usually): anything running failed, and a new WebView starts.
        webView = null;
        setReady(null);
        eventListeners.forEach((listener) => listener({ type: "error", code: "failed", message: "The render engine stopped" }));
        setGeneration((value) => value + 1);
    };

    return <View pointerEvents="none" style={styles.hidden}>
        <WebView
            key={generation}
            ref={ref}
            source={{ uri }}
            originWhitelist={["file://*"]}
            // iOS: the page may read the cache folder (itself and the files it renders), nothing else.
            allowingReadAccessToURL={Paths.cache.uri}
            allowFileAccess
            allowFileAccessFromFileURLs
            javaScriptEnabled
            webviewDebuggingEnabled={__DEV__}
            onMessage={onMessage}
            onContentProcessDidTerminate={restart}
            onRenderProcessGone={restart}
            onError={() => failWaiters(new RenderHostUnavailableError("The render page did not load"))}
        />
    </View>;
}

const styles = StyleSheet.create({
    hidden: { position: "absolute", left: 0, top: 0, width: 1, height: 1, opacity: 0 },
});
