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
