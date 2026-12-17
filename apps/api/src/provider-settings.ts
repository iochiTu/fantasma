import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Database, Sql } from "./db";

/**
 * What staff set in the admin portal's Providers page: provider keys, each standing in for the setting of the same name
 * (MINIMAX_API_KEY, PROVIDER_PACKY_API_KEY…), and the order of the providers that serve a media model (the first is its main
 * provider, the rest its failovers), replacing MODEL_<ID> and the built-in order. The catalog rereads them with the models
 * staff turned off, so every API server follows within seconds.
 */
export type PortalSettings = {
    /** Setting name → key. */
    keys: Record<string, string>;
    /** Model id → its providers in order. */
    routes: Partial<Record<string, { provider: string; providerModel: string }[]>>;
};

export type SavedKey = { name: string; hint: string; updatedAt: string; updatedBy: string; updatedByEmail?: string };
export type SavedRoutes = { modelId: string; routes: { provider: string; providerModel: string }[]; updatedAt: string; updatedBy: string; updatedByEmail?: string };

const FORMAT = "v1";
const time = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;

const cipherKey = (secret: string) => createHash("sha256").update(`fantasmai provider keys\0${secret}`).digest();

/**
 * Encrypts a provider key (AES-256-GCM) for the row `name`. The name is authenticated with it, so a sealed key moved to
 * another row doesn't open.
 */
export function sealProviderKey(secret: string, name: string, key: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", cipherKey(secret), iv);
    cipher.setAAD(Buffer.from(name, "utf8"));
    const body = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
    return `${FORMAT}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

/** The key sealProviderKey sealed for `name`; throws when the secret or the name differs, or the text was changed. */
export function openProviderKey(secret: string, name: string, sealed: string): string {
    const [format, data] = sealed.split(":");
    if (format !== FORMAT || !data) throw new Error("unknown format");
    const raw = Buffer.from(data, "base64");
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(secret), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(name, "utf8"));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

/** The last 4 characters, so staff can tell keys apart; none for a key short enough that they'd give much of it away. */
export const keyHint = (key: string) => (key.length >= 16 ? key.slice(-4) : "");

/** Reads and writes the portal's provider settings. Writes take the caller's transaction, so the staff log entry goes with them. */
export class ProviderSettings {
    /** Keys that couldn't be opened, reported once each. */
    private readonly unreadable = new Set<string>();

    constructor(private readonly deps: { database: Database; secret?: string; now: () => number; log: Pick<Console, "error"> }) {}

    /** Whether keys can be saved here (PROVIDER_KEYS_SECRET is set). */
    get keysEditable(): boolean {
        return Boolean(this.deps.secret);
    }

    /**
     * Keys and routes for the catalog. A key that can't be opened (no secret, or a different one than it was saved with) is
     * left out, so settings' key of that name is used, and reported once.
     */
    async load(): Promise<PortalSettings> {
        const { database, secret, log } = this.deps;
        const [keyRows, routeRows] = await Promise.all([
            database.query("SELECT name, ciphertext FROM provider_keys"),
            database.query("SELECT model_id, routes FROM model_routes"),
        ]);
        const keys: Record<string, string> = {};
        for (const row of keyRows.rows) {
            const name = String(row.name);
            try {
                if (!secret) throw new Error("PROVIDER_KEYS_SECRET is not set");
                keys[name] = openProviderKey(secret, name, String(row.ciphertext));
                this.unreadable.delete(name);
            } catch (error) {
                if (this.unreadable.has(name)) continue;
                this.unreadable.add(name);
                log.error(`[providers] the key saved in the admin portal for ${name} can't be read (${(error as Error).message}); its setting is used instead`);
            }
        }
        const routes: PortalSettings["routes"] = {};
        for (const row of routeRows.rows) routes[String(row.model_id)] = json(row.routes);
        return { keys, routes };
    }

    /** Who saved which key and when; never the keys. */
    async savedKeys(): Promise<SavedKey[]> {
        const { rows } = await this.deps.database.query(`SELECT k.name, k.hint, k.updated_at, k.updated_by, u.email
            FROM provider_keys k LEFT JOIN users u ON u.id = k.updated_by ORDER BY k.name`);
        return rows.map((row) => ({
            name: String(row.name), hint: String(row.hint), updatedAt: time(row.updated_at), updatedBy: String(row.updated_by),
            ...(row.email ? { updatedByEmail: String(row.email) } : {}),
        }));
    }

    async savedRoutes(): Promise<SavedRoutes[]> {
        const { rows } = await this.deps.database.query(`SELECT r.model_id, r.routes, r.updated_at, r.updated_by, u.email
            FROM model_routes r LEFT JOIN users u ON u.id = r.updated_by ORDER BY r.model_id`);
        return rows.map((row) => ({
            modelId: String(row.model_id), routes: json(row.routes), updatedAt: time(row.updated_at), updatedBy: String(row.updated_by),
            ...(row.email ? { updatedByEmail: String(row.email) } : {}),
        }));
    }

    /** Saves (or replaces) the key for setting `name`. Returns its hint. */
    async saveKey(tx: Sql, name: string, key: string, actorId: string): Promise<string> {
        const { secret, now } = this.deps;
        if (!secret) throw new Error("PROVIDER_KEYS_SECRET is not set");
        const hint = keyHint(key);
        await tx.query(`INSERT INTO provider_keys (name, ciphertext, hint, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (name) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, hint = EXCLUDED.hint, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [name, sealProviderKey(secret, name, key), hint, actorId, new Date(now()).toISOString()]);
        return hint;
    }

    /** Removes the portal's key for `name`, so its setting is used again. Returns whether there was one. */
    async removeKey(tx: Sql, name: string): Promise<boolean> {
        return (await tx.query("DELETE FROM provider_keys WHERE name = $1", [name])).rowCount > 0;
    }

    async saveRoutes(tx: Sql, modelId: string, routes: { provider: string; providerModel: string }[], actorId: string): Promise<void> {
        await tx.query(`INSERT INTO model_routes (model_id, routes, updated_by, updated_at) VALUES ($1, $2, $3, $4)
            ON CONFLICT (model_id) DO UPDATE SET routes = EXCLUDED.routes, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [modelId, JSON.stringify(routes), actorId, new Date(this.deps.now()).toISOString()]);
    }

    /** Puts a model back on the providers settings give it. Returns whether the portal had changed them. */
    async removeRoutes(tx: Sql, modelId: string): Promise<boolean> {
        return (await tx.query("DELETE FROM model_routes WHERE model_id = $1", [modelId])).rowCount > 0;
    }
}
