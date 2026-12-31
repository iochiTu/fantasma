import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";
import type { WebPushMessage } from "@fantasmai/contracts";
import type { FetchLike } from "@fantasmai/model-gateway";

/**
 * Notifications to browsers (REDESIGN_PLAN.md, release 5), with what Node brings: the message is encrypted for one browser (RFC 8291, 8188)
 * and handed to that browser's push service, which knows us by our key pair (VAPID, RFC 8292). The addresses were checked when the browser
 * was saved (webPushSchema).
 */

export type WebPushKeys = { publicKey: string; privateKey: string; /** Whom a push service may write to: a mailto: or https: address. */ subject: string };
export type WebPushTarget = { endpoint: string; p256dh: string; auth: string };

const RECORD_BYTES = 4096;
const TTL_SEC = 24 * 3600;
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const hmac = (key: Uint8Array, data: Uint8Array) => createHmac("sha256", key).update(data).digest();
/** HKDF with one block of output, which is all that is needed here. */
const derive = (salt: Uint8Array, secret: Uint8Array, info: Uint8Array, length: number) => hmac(hmac(salt, secret), Buffer.concat([info, Buffer.from([1])])).subarray(0, length);

/** One message as only that browser can read it. `from`: fixed keys and salt, for the example in the standard. */
export function encryptFor({ p256dh, auth }: Pick<WebPushTarget, "p256dh" | "auth">, message: string, from?: { privateKey: Uint8Array; salt: Uint8Array }): Buffer {
    const theirs = Buffer.from(p256dh, "base64url"), pair = createECDH("prime256v1");
    if (from) pair.setPrivateKey(from.privateKey); else pair.generateKeys();
    const ours = pair.getPublicKey(), salt = from?.salt ?? randomBytes(16);
    const secret = derive(Buffer.from(auth, "base64url"), pair.computeSecret(theirs), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32);
    const cipher = createCipheriv("aes-128-gcm", derive(salt, secret, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(salt, secret, Buffer.from("Content-Encoding: nonce\0"), 12));
    const size = Buffer.alloc(4);
    size.writeUInt32BE(RECORD_BYTES);
    // The 2 ends the last record.
    return Buffer.concat([salt, size, Buffer.from([ours.length]), ours, cipher.update(Buffer.concat([Buffer.from(message), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

function vapid({ publicKey, privateKey, subject }: WebPushKeys, endpoint: string, nowMs: number): string {
    const point = Buffer.from(publicKey, "base64url");
    const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: privateKey, x: b64(point.subarray(1, 33)), y: b64(point.subarray(33, 65)) } });
    const body = [{ typ: "JWT", alg: "ES256" }, { aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: subject }].map((part) => b64(Buffer.from(JSON.stringify(part)))).join(".");
    return `vapid t=${body}.${b64(sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }))}, k=${publicKey}`;
}

/** A new pair for the settings (scripts/web-push-keys.ts). */
export function newWebPushKeys(): Pick<WebPushKeys, "publicKey" | "privateKey"> {
    const pair = createECDH("prime256v1");
    pair.generateKeys();
    return { publicKey: b64(pair.getPublicKey()), privateKey: b64(Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32)) };
}

/** Whether the two belong together: a mistyped key would fail with every single message. */
export function keysMatch({ publicKey, privateKey }: Pick<WebPushKeys, "publicKey" | "privateKey">): boolean {
    try {
        const pair = createECDH("prime256v1");
        pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
        return b64(pair.getPublicKey()) === publicKey.replace(/=+$/, "");
    } catch { return false; }
}

export interface WebPushSender {
    publicKey: string;
    /** "gone": the browser doesn't want any more, or isn't there. Throws when it couldn't be handed over. */
    send(target: WebPushTarget, message: WebPushMessage): Promise<"sent" | "gone">;
}

export function webPushSender(keys: WebPushKeys, { fetch, now }: { fetch: FetchLike; now: () => number }): WebPushSender {
    return {
        publicKey: keys.publicKey,
        async send(target, message) {
            const response = await fetch(target.endpoint, {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), body: new Uint8Array(encryptFor(target, JSON.stringify(message))),
                headers: { Authorization: vapid(keys, target.endpoint, now()), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(TTL_SEC), Urgency: "normal" },
            });
            if (response.ok) return "sent";
            if (response.status === 404 || response.status === 410) return "gone";
            throw new Error(`push service HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
        },
    };
}
