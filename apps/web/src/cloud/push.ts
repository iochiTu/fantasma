import { webPushKeyResponseSchema } from "@fantasmai/contracts";
import { i18n } from "@workbench/lib/i18n";
import { useEffect, useState } from "react";
import { cloudFetch, cloudJson } from "./api";

/**
 * "Tell me when it's ready", also when no page of ours is open: the browser's own notifications (apps/api/src/web-push.ts sends them, push-sw.js
 * shows them). `none`: this browser or server can't, so only an open tab can tell (video/page.tsx).
 */
export type PushState = "on" | "off" | "denied" | "none";

/** No page lives there: the worker must never control one, since plugins have a worker of their own (plugin-files-sw.js). */
const SCOPE = "/push/";
const SENT_KEY = "fantasmai:push";

const can = () => typeof Notification !== "undefined" && "serviceWorker" in navigator && "PushManager" in window;
const registered = () => navigator.serviceWorker.getRegistration(SCOPE);
const bytesOf = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
const sameKey = (subscription: PushSubscription, key: string) => {
    const used = subscription.options.applicationServerKey;
    return !used || btoa(String.fromCharCode(...new Uint8Array(used))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === key.replace(/=+$/, "");
};

let key: Promise<string | undefined> | undefined;
const publicKey = () => key ??= cloudJson("/v1/push/web", webPushKeyResponseSchema).then(({ publicKey: known }) => known, () => { key = undefined; return undefined; });

/** Kept in the account under the language the app has now. */
async function save(subscription: PushSubscription) {
    const { endpoint, keys } = subscription.toJSON();
    await cloudFetch("/v1/push/web", { method: "PUT", body: JSON.stringify({ endpoint, keys, locale: i18n.language }), headers: { "Content-Type": "application/json" } });
    try { localStorage.setItem(SENT_KEY, `${endpoint} ${i18n.language}`); } catch { /* sent again next time */ }
}

export async function pushState(): Promise<PushState> {
    if (!can() || !await publicKey()) return "none";
    if (Notification.permission === "denied") return "denied";
    return Notification.permission === "granted" && await (await registered())?.pushManager.getSubscription() ? "on" : "off";
}

/** Has to be called from a press: the browser asks the user. */
export async function turnOnPush(): Promise<PushState> {
    const known = await publicKey();
    if (!can() || !known) return "none";
    const answer = await Notification.requestPermission();
    if (answer !== "granted") return answer === "denied" ? "denied" : "off";
    const worker = await navigator.serviceWorker.register("/push-sw.js", { scope: SCOPE });
    await active(worker);
    let subscription = await worker.pushManager.getSubscription();
    // One made for another key would never get anything.
    if (subscription && !sameKey(subscription, known)) { await subscription.unsubscribe(); subscription = null; }
    try {
        await save(subscription ?? await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(known) }));
        return "on";
    } catch (error) {
        console.warn("[push]", error);
        await (await worker.pushManager.getSubscription())?.unsubscribe().catch(() => false);
        throw error;
    }
}

/** Also on signing out, before the session is gone: this browser hears nothing more about the account's videos. */
export async function turnOffPush(): Promise<PushState> {
    if (!can()) return "none";
    const subscription = await (await registered())?.pushManager.getSubscription();
    try { localStorage.removeItem(SENT_KEY); } catch { /* nothing there */ }
    if (!subscription) return "off";
    const { endpoint } = subscription;
    // Without it the browser gets nothing, whatever the server still has.
    await subscription.unsubscribe();
    await cloudFetch("/v1/push/web", { method: "DELETE", body: JSON.stringify({ endpoint }), headers: { "Content-Type": "application/json" } }).catch(() => undefined);
    return "off";
}

/** Browsers change a subscription's address now and then, and the user the app's language: the account hears of both. */
export async function keepPush() {
    if (!can() || Notification.permission !== "granted") return;
    const subscription = await (await registered())?.pushManager.getSubscription();
    if (subscription && localStorage.getItem(SENT_KEY) !== `${subscription.endpoint} ${i18n.language}`) await save(subscription);
}

const active = (worker: ServiceWorkerRegistration) => new Promise<void>((resolve, reject) => {
    const starting = worker.installing ?? worker.waiting;
    if (worker.active || !starting) return resolve();
    starting.addEventListener("statechange", () => { if (starting.state === "activated") resolve(); else if (starting.state === "redundant") reject(new Error("The notification worker didn't start.")); });
});

/** What the user chose on this browser; undefined until it is known. */
export function usePush() {
    const [state, setState] = useState<PushState>(), [busy, setBusy] = useState(false);
    useEffect(() => { let here = true; pushState().then((now) => { if (here) setState(now); }, () => { if (here) setState("none"); }); return () => { here = false; }; }, []);
    const change = (work: () => Promise<PushState>) => () => {
        setBusy(true);
        void work().then(setState, () => setState("none")).finally(() => setBusy(false));
    };
    return { state, busy, turnOn: change(turnOnPush), turnOff: change(turnOffPush) };
}
