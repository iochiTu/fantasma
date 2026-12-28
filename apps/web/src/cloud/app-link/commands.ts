import { APP_COMMAND_HEADER } from "@fantasmai/contracts";

/**
 * Which assistant's command an item on the canvas is being made for, so models.ts names it with the request and the assistant's key pays.
 * Only while it is being made: the user's own Generate on the same item later is theirs. Its own file, as models.ts loads at startup.
 */
const commands = new Map<string, string>();
const keyOf = (projectId: string, nodeId: string) => `${projectId}/${nodeId}`;

export function madeFor(projectId: string, nodeId: string, commandId: string): () => void {
    const key = keyOf(projectId, nodeId);
    commands.set(key, commandId);
    return () => { if (commands.get(key) === commandId) commands.delete(key); };
}

export function commandOf(target?: { page: string; projectId?: string; nodeId?: string }): string | undefined {
    return target?.page === "canvas" && target.projectId && target.nodeId ? commands.get(keyOf(target.projectId, target.nodeId)) : undefined;
}

/**
 * The same for work that runs with a signal of its own (a Short, a story, clips): what it pays for names the command. A signal made from
 * another one is marked with `payAlso`.
 */
const paying = new WeakMap<AbortSignal, string>();

export function payFor(signal: AbortSignal, commandId: string): AbortSignal {
    paying.set(signal, commandId);
    return signal;
}
export function payAlso(from: AbortSignal | undefined, to: AbortSignal) {
    const command = from && paying.get(from);
    if (command) paying.set(to, command);
}
export const payingCommand = (signal: AbortSignal | undefined) => signal && paying.get(signal);
/** Headers for a paid request made with this signal: none for the user's own. */
export function payingHeaders(signal: AbortSignal | undefined): Record<string, string> {
    const command = payingCommand(signal);
    return command ? { [APP_COMMAND_HEADER]: command } : {};
}
