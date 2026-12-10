/**
 * Where Supabase Auth keeps the session (its refresh token signs the account in for good). AsyncStorage is a
 * plain file that lands in device backups, so on phones the session goes to the Keychain / Android Keystore
 * (expo-secure-store) instead, split into pieces because a secure-store value should stay under ~2 KB.
 * A session saved by an older version in AsyncStorage moves over the first time it is read.
 *
 * No React Native imports here, so the logic is tested in Node (tests/sessionStorage.test.ts).
 */
export type KeyValueStore = {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
};

const CHUNK_CHARS = 1800;
/** Secure-store keys may hold only letters, digits, ".", "-" and "_". */
const safeKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_");

export function chunkedSecureStorage(secure: KeyValueStore, legacy?: KeyValueStore): KeyValueStore {
    // One operation per key at a time: a refresh and a sign-out mustn't interleave their pieces.
    const queues = new Map<string, Promise<unknown>>();
    const serial = <T>(key: string, run: () => Promise<T>): Promise<T> => {
        const next = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
        queues.set(key, next);
        void next.finally(() => { if (queues.get(key) === next) queues.delete(key); }).catch(() => undefined);
        return next;
    };
    const countOf = async (key: string) => Number(await secure.getItem(`${key}.chunks`)) || 0;

    async function read(key: string): Promise<string | null> {
        const count = await countOf(key);
        if (!count) return null;
        const parts = await Promise.all(Array.from({ length: count }, (_, index) => secure.getItem(`${key}.${index}`)));
        return parts.some((part) => part === null) ? null : parts.join("");
    }

    async function write(key: string, value: string) {
        const before = await countOf(key);
        const parts = value.match(new RegExp(`[\\s\\S]{1,${CHUNK_CHARS}}`, "g")) ?? [""];
        for (const [index, part] of parts.entries()) await secure.setItem(`${key}.${index}`, part);
        await secure.setItem(`${key}.chunks`, String(parts.length));
        for (let index = parts.length; index < before; index++) await secure.removeItem(`${key}.${index}`);
    }

    async function remove(key: string) {
        const count = await countOf(key);
        await secure.removeItem(`${key}.chunks`);
        for (let index = 0; index < count; index++) await secure.removeItem(`${key}.${index}`);
    }

    return {
        getItem: (name) => serial(safeKey(name), async () => {
            const key = safeKey(name);
            const value = await read(key);
            if (value !== null || !legacy) return value;
            const old = await legacy.getItem(name);
            if (old === null) return null;
            await write(key, old);
            await legacy.removeItem(name);
            return old;
        }),
        setItem: (name, value) => serial(safeKey(name), async () => {
            await write(safeKey(name), value);
            await legacy?.removeItem(name);
        }),
        removeItem: (name) => serial(safeKey(name), async () => {
            await remove(safeKey(name));
            await legacy?.removeItem(name);
        }),
    };
}
