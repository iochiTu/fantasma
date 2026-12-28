/**
 * The workbench keeps a signed-in user's work in this browser's IndexedDB (upstream's local-first storage), and that
 * is the only copy: nothing is synced to the account. One browser can see several accounts over time, so the
 * workspace is tagged with its owner. When someone else signs in, their work is never wiped silently: they choose to
 * sign in as its owner instead, or to remove it (startCloud asks with showOtherAccount).
 */
const OWNER_KEY = "fantasmai:dataOwner";
const OWNER_EMAIL_KEY = "fantasmai:dataOwnerEmail";
const CLEAR_KEY = "fantasmai:clearLocalData";
/** Paid Shorts requests whose result isn't stored yet (shorts/paid-jobs.ts); they go with the projects, since they hold prompts. */
export const SHORTS_REQUESTS_KEY = "fantasmai:shorts-requests";
/** Pictures and voice lines being made for canvas items (canvas-jobs.ts); they go with the canvases. */
export const CANVAS_JOBS_KEY = "fantasmai:canvas-jobs";
/** Clipping projects deleted here whose copy in the account isn't yet (transcripts/store.ts): never to be asked of another account. */
export const CLIPPING_DELETED_KEY = "fantasmai:clipping-deleted";
/**
 * Upstream's databases (packages/workbench/src/utils/indexed-db.ts) and the web's stories (STORIES_DATABASE in
 * stories/local-store.ts, not imported so startup stays light), shorts and transcripts; used when the browser can't list them.
 */
const STORIES_DATABASE = "fantasmai-stories";
const SHORTS_DATABASE = "fantasmai-shorts";
const TRANSCRIPTS_DATABASE = "fantasmai-transcripts";
const OUR_DATABASES = [STORIES_DATABASE, SHORTS_DATABASE, TRANSCRIPTS_DATABASE];
const KNOWN_DATABASES = ["infinite-canvas-v1", "infinite-canvas-v1-plugins", "infinite-canvas-v1-plugin-files", ...OUR_DATABASES];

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
        const names = (await indexedDB.databases()).map(({ name }) => name).filter((name): name is string => Boolean(name && (name.startsWith("infinite-canvas") || OUR_DATABASES.includes(name))));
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
    store(SHORTS_REQUESTS_KEY, null);
    store(CANVAS_JOBS_KEY, null);
    store(CLIPPING_DELETED_KEY, null);
}

/** Runs first on startup, before anything opens the databases: finishes an account deletion's cleanup. */
export async function clearLocalDataIfRequested() {
    if (!stored(CLEAR_KEY)) return;
    await clearDatabases();
    store(CLEAR_KEY, null);
    store(OWNER_KEY, null);
    store(OWNER_EMAIL_KEY, null);
}

/** Another account's work in this browser, which the signed-in user must not see or overwrite. */
export type OtherAccountData = { email: string | null };

/**
 * Makes sure the local workspace belongs to this user; work from before any sign-in is adopted. Returns the other
 * owner when the workspace is someone else's: nothing is changed then, and the caller asks the user what to do.
 */
export function claimLocalData(userId: string, email: string): OtherAccountData | null {
    const owner = stored(OWNER_KEY);
    if (owner && owner !== userId) return { email: stored(OWNER_EMAIL_KEY) };
    store(OWNER_KEY, userId);
    store(OWNER_EMAIL_KEY, email || null);
    return null;
}

/** Removes another account's work (the user chose to), then hands the workspace to this user. Runs before the workbench opens it. */
export async function replaceLocalData(userId: string, email: string) {
    await clearDatabases();
    store(OWNER_KEY, userId);
    store(OWNER_EMAIL_KEY, email || null);
}

/** After the account was deleted: the open page still holds the databases, so the next start wipes them. */
export function clearLocalDataOnNextStart() {
    store(CLEAR_KEY, "1");
    store(OWNER_KEY, null);
    store(OWNER_EMAIL_KEY, null);
}
