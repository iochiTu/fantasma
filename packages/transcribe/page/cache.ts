import { SpeechError } from "../src/protocol";
import type { SpeechModel } from "../src/models";

const CACHE = "fantasmai-speech";

export async function cachedFile(url: string): Promise<Response | undefined> {
    return (await caches.open(CACHE)).match(url);
}

const hex = (hash: ArrayBuffer) => [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Puts the model's files in this browser's cache, checking each against its known hash. Files already there are left alone. */
export async function fetchModel(model: SpeechModel, base: string, onProgress: (loaded: number, total: number) => void) {
    const cache = await caches.open(CACHE);
    const missing = [];
    for (const file of model.files) if (!await cache.match(base + file.path)) missing.push(file);
    if (!missing.length) return;
    const total = model.files.reduce((sum, file) => sum + file.bytes, 0);
    let loaded = total - missing.reduce((sum, file) => sum + file.bytes, 0), told = 0;
    const tell = () => { if (loaded - told > total / 200 || loaded === total) { told = loaded; onProgress(loaded, total); } };
    onProgress(loaded, total);
    for (const file of missing) {
        const url = base + file.path;
        const bytes = new Uint8Array(file.bytes);
        let at = 0;
        try {
            const response = await fetch(url, { credentials: "omit" });
            if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
            const reader = response.body.getReader();
            for (let part = await reader.read(); !part.done; part = await reader.read()) {
                if (at + part.value.length > bytes.length) throw new Error("it is larger than expected");
                bytes.set(part.value, at);
                at += part.value.length;
                loaded += part.value.length;
                tell();
            }
            if (at !== bytes.length || hex(await crypto.subtle.digest("SHA-256", bytes)) !== file.sha256) throw new Error("it isn't the expected file");
        } catch (error) {
            throw new SpeechError("download", `${file.path}: ${error instanceof Error ? error.message : String(error)}`);
        }
        // A full disk only means it is downloaded again next time, but the workers read it from here, so it must be there now.
        await cache.put(url, new Response(bytes, { headers: { "Content-Type": file.path.endsWith(".json") ? "application/json" : "application/octet-stream", "Content-Length": String(bytes.length) } }))
            .catch(() => { throw new SpeechError("download", "There isn't enough free space in this browser for the speech model."); });
    }
}
