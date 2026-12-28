type Json = Record<string, unknown>;

/**
 * A JSON Schema without `$ref`s, each replaced by what it points to. A Zod object used twice in one tool's input becomes a
 * pointer to where it stood first (`#/properties/shots/items/…`), which some assistants don't follow: Gemini, for one,
 * documents only references into `$defs`. What stands beside a reference (a description of its own) goes over the target's.
 * A shape that contains itself is left open where it starts over.
 */
export function withoutRefs<T extends object>(schema: T): T {
    const target = (ref: string): unknown => ref.replace(/^#\/?/, "").split("/").filter(Boolean)
        .reduce<unknown>((at, key) => (at as Json | undefined)?.[decodeURIComponent(key).replaceAll("~1", "/").replaceAll("~0", "~")], schema);
    const inline = (node: unknown, within: readonly string[]): unknown => {
        if (Array.isArray(node)) return node.map((item) => inline(item, within));
        if (!node || typeof node !== "object") return node;
        const { $ref: ref, ...rest } = node as Json;
        // A property that happens to be called "$ref" holds a schema, not an address.
        if (typeof ref !== "string") return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, inline(value, within)]));
        const found = within.includes(ref) ? {} : inline(target(ref) ?? {}, [...within, ref]) as Json;
        return { ...found, ...inline(rest, within) as Json };
    };
    const { $defs: _defs, definitions: _definitions, ...whole } = inline(schema, []) as Json;
    return whole as T;
}
