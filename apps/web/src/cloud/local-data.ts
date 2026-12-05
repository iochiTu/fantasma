/**
 * The workbench keeps a signed-in user's work in this browser's IndexedDB (upstream's local-first
 * storage) and syncs it to their cloud tree. One browser can see several accounts over time, so the
 * local workspace is tagged with its owner and wiped before another account opens it. Otherwise the
 * next sync would upload one person's work into someone else's account.
 */
const OWNER_KEY = "fantasmai:dataOwner";
const CLEAR_KEY = "fantasmai:clearLocalData";
/** Upstream's databases (packages/workbench/src/utils/indexed-db.ts); used when the browser can't list them. */
const KNOWN_DATABASES = ["infinite-canvas-v1", "infinite-canvas-v1-plugins", "infinite-canvas-v1-plugin-files"];

function stored(key: string) {
    try { return localStorage.getItem(key); } catch { return null; }
}

function store(key: string, value: string | null) {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    } catch { /* without localStorage there is nothing to remember either */ }
}

async function databaseNames(): Promise<string[]> {
    try {
        const names = (await indexedDB.databases()).map(({ name }) => name).filter((name): name is string => Boolean(name?.startsWith("infinite-canvas")));
        return [...new Set([...names, ...KNOWN_DATABASES])];
    } catch {
        return KNOWN_DATABASES;
    }
}

function deleteDatabase(name: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        // Another tab may still have it open; it reloads once it sees the sign-out, then this completes.
        const timer = setTimeout(() => reject(new Error(`[cloud] ${name} is still open in another tab`)), 15_000);
        request.onsuccess = () => { clearTimeout(timer); resolve(); };
        request.onerror = () => { clearTimeout(timer); reject(request.error); };
    });
}

async function clearDatabases() {
    for (const name of await databaseNames()) await deleteDatabase(name);
}

/** Runs first on startup, before anything opens the databases: finishes a sign-out's cleanup. */
export async function clearLocalDataIfRequested() {
    if (!stored(CLEAR_KEY)) return;
    await clearDatabases();
    store(CLEAR_KEY, null);
    store(OWNER_KEY, null);
}

/** Makes sure the local workspace belongs to this user. Work from before any sign-in is adopted. */
export async function prepareLocalData(userId: string) {
    const owner = stored(OWNER_KEY);
    if (owner && owner !== userId) await clearDatabases();
    store(OWNER_KEY, userId);
}

/** On sign-out: the open page still holds the databases, so the next start wipes them. */
export function clearLocalDataOnNextStart() {
    store(CLEAR_KEY, "1");
    store(OWNER_KEY, null);
}
