const SAMPLE_RATE = 16_000;

/** About how long a line takes to say: 15 characters a second, 1–60 s. */
export function mockSpeechSeconds(text: string): number {
    return Math.min(60, Math.max(1, Math.round((text.trim().length / 15) * 10) / 10));
}

/**
 * The mock speech provider's audio: a 16-bit mono WAV of `seconds`, with one soft beep per word spread over it, so
 * a preview made from it sounds where each line falls without anyone's voice.
 */
export function renderSpeechPlaceholder(text: string, seconds = mockSpeechSeconds(text)): Uint8Array {
    const samples = Math.round(seconds * SAMPLE_RATE);
    const data = new Int16Array(samples);
    const words = Math.max(1, text.trim().split(/\s+/).filter(Boolean).length);
    const slot = samples / words;
    const beep = Math.min(slot * 0.6, 0.3 * SAMPLE_RATE);
    const fade = Math.min(beep / 4, 0.02 * SAMPLE_RATE);
    for (let word = 0; word < words; word++) {
        const start = Math.floor(word * slot);
        const frequency = 330 + ((word * 53) % 5) * 40;
        for (let i = 0; i < beep && start + i < samples; i++) {
            const envelope = Math.min(1, i / fade, (beep - i) / fade);
            data[start + i] = Math.round(Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE) * envelope * 0.12 * 32767);
        }
    }
    const bytes = new Uint8Array(44 + data.byteLength);
    const view = new DataView(bytes.buffer);
    const ascii = (offset: number, value: string) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
    ascii(0, "RIFF");
    view.setUint32(4, 36 + data.byteLength, true);
    ascii(8, "WAVE");
    ascii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, SAMPLE_RATE, true);
    view.setUint32(28, SAMPLE_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, "data");
    view.setUint32(40, data.byteLength, true);
    bytes.set(new Uint8Array(data.buffer), 44);
    return bytes;
}
