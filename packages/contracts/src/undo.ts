/**
 * Takes one change of an assistant back without touching what the user did since: where the project is still as the assistant left
 * it, it becomes what it was before; where the user changed the same thing, theirs stays. Plain data, lists of things with an id by
 * their ids (pure, tested in apps/web/tests/app-link-undo.test.ts). Read the other way round, it merges: `undone(theirs, base, mine)` is
 * their change laid over mine, and where both changed the same thing, mine stays.
 */

type Plain = Record<string, unknown>;
type Named = Plain & { id: string };

const isPlain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value);
const isNamed = (value: unknown): value is Named[] => Array.isArray(value) && value.every((item) => isPlain(item) && typeof item.id === "string");

export function same(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => same(item, b[index]));
    if (!isPlain(a) || !isPlain(b)) return false;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key]));
}

/** `touched`: whether the user made something the assistant added their own since, so it stays. */
export function undone<T>(before: T, after: T, now: T, touched: (now: Named, after: Named) => boolean = () => false): T {
    if (same(before, after)) return now;
    if (same(now, after)) return before;
    if (isNamed(before) && isNamed(after) && isNamed(now)) return listUndone(before, after, now, touched) as T;
    if (isPlain(before) && isPlain(after) && isPlain(now)) {
        const result: Plain = {};
        for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
            const value = undone(before[key], after[key], now[key], touched);
            if (value !== undefined) result[key] = value;
        }
        return result as T;
    }
    return now;
}

function listUndone(before: Named[], after: Named[], now: Named[], touched: (now: Named, after: Named) => boolean): Named[] {
    const was = new Map(before.map((item) => [item.id, item])), became = new Map(after.map((item) => [item.id, item])), is = new Set(now.map(({ id }) => id));
    const kept = now.flatMap((item): Named[] => {
        const old = was.get(item.id), changed = became.get(item.id);
        if (!changed) return [item];
        if (!old) return !same(item, changed) && touched(item, changed) ? [item] : [];
        return [undone(old, changed, item, touched)];
    });
    // Ones it took out come back beside those they were next to.
    before.forEach((item, index) => {
        if (became.has(item.id) || is.has(item.id)) return;
        const previous = before.slice(0, index).map(({ id }) => id).reverse().find((id) => kept.some((other) => other.id === id));
        kept.splice(previous === undefined ? 0 : kept.findIndex(({ id }) => id === previous) + 1, 0, item);
    });
    // Back in their old order, unless the user has put them in another one since.
    const order = (list: Named[], among: ReadonlySet<string>) => list.map(({ id }) => id).filter((id) => among.has(id)), both = new Set(now.map(({ id }) => id).filter((id) => became.has(id)));
    if (!same(order(now, both), order(after, both)) || same(order(before, both), order(after, both))) return kept;
    const place = new Map(before.map(({ id }, index) => [id, index]));
    const known = kept.filter(({ id }) => place.has(id)).sort((a, b) => place.get(a.id)! - place.get(b.id)!);
    return kept.map((item) => (place.has(item.id) ? known.shift()! : item));
}
