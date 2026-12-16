export type ServerEvent = { event: string; data: string };

/** Reads a server-sent event stream to its end, calling `onEvent` for each event until it answers false. */
export async function readEventStream(response: Response, onEvent: (event: ServerEvent) => boolean | void): Promise<void> {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            buffer += value;
            let end: number;
            while ((end = buffer.indexOf("\n\n")) >= 0) {
                const lines = buffer.slice(0, end).split("\n");
                buffer = buffer.slice(end + 2);
                const field = (name: string) => lines.filter((line) => line.startsWith(`${name}:`)).map((line) => line.slice(name.length + 1).trim());
                if (onEvent({ event: field("event")[0] ?? "message", data: field("data").join("") }) === false) return;
            }
        }
    } finally {
        reader.cancel().catch(() => undefined);
    }
}
