import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { arch, cpus, platform, totalmem } from "node:os";
import { join } from "node:path";
import type { Graphics } from "./video-models";

/** What a program prints; nothing when it isn't there or takes long. */
export type Run = (command: string, args: string[]) => Promise<string>;
const run: Run = (command, args) => new Promise((resolve) => execFile(command, args, { timeout: 8_000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => resolve(error ? "" : stdout)));

/** "NVIDIA GeForce RTX 4090, 24564" for each card. */
export const nvidiaCards = (printed: string): Graphics[] => printed.split(/\r?\n/).flatMap((line) => {
    const [, name, mebibytes] = /^(.+),\s*(\d+)\s*$/.exec(line) ?? [];
    return name ? [{ name: name.trim(), memoryGb: Math.round(Number(mebibytes) / 1024), maker: "nvidia" as const }] : [];
});

const makerOf = (name: string): Graphics["maker"] => /nvidia|geforce|quadro/i.test(name) ? "nvidia" : /\bamd\b|radeon/i.test(name) ? "amd" : "other";

/** Windows' own notes on its cards: each has its key, with the name and the memory in bytes (hexadecimal) on lines of their own. */
export const windowsCards = (printed: string): Graphics[] => printed.split(/^HKEY_/m).flatMap((key) => {
    const name = /DriverDesc\s+REG_SZ\s+(.+)/.exec(key)?.[1]?.trim(), bytes = /HardwareInformation\.qwMemorySize\s+REG_QWORD\s+(0x[0-9a-f]+)/i.exec(key)?.[1];
    return name && bytes ? [{ name, memoryGb: Math.round(Number(bytes) / 1024 ** 3), maker: makerOf(name) }] : [];
});
const WINDOWS_CARDS = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}";

async function linuxCards(): Promise<Graphics[]> {
    const base = "/sys/class/drm", names = (await readdir(base).catch(() => [])).filter((name) => /^card\d+$/.test(name));
    return (await Promise.all(names.map(async (name) => Number(await readFile(join(base, name, "device/mem_info_vram_total"), "utf8").catch(() => 0)))))
        .filter(Boolean).map((bytes) => ({ name: "AMD graphics card", memoryGb: Math.round(bytes / 1024 ** 3), maker: "amd" }));
}

/** The computer's graphics card with the most memory; undefined when none was found. Asked of the system, nothing is installed. */
export async function findGraphics(system: string = platform(), ask: Run = run): Promise<Graphics | undefined> {
    if (system === "darwin") return arch() === "arm64" ? { name: cpus()[0]?.model.trim() || "Apple", memoryGb: Math.round(totalmem() / 1024 ** 3), maker: "apple", shared: true } : undefined;
    const cards = nvidiaCards(await ask("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]));
    if (!cards.length) cards.push(...system === "win32" ? windowsCards(await ask("reg", ["query", WINDOWS_CARDS, "/s"])) : await linuxCards());
    return cards.sort((a, b) => b.memoryGb - a.memoryGb)[0];
}
