export const SPEECH_HEADERS: Record<string, string>;
export function speechFileType(name: string): string;
export function buildSpeechPage(): Promise<{
    files: Record<string, Buffer>;
    runtimeWasm: { url: string; bytes: number; sha256: string };
}>;
