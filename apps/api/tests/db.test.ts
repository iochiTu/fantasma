import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import pg from "pg";
import { loadConfig } from "../src/config.ts";
import { MIGRATIONS, migrate, pgliteDatabase, poolConfig, postgresDatabase } from "../src/db.ts";
import { emailHash, Store } from "../src/store.ts";

const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";

test("a database CA replaces the URL's own TLS settings and is verified", () => {
    assert.deepEqual(poolConfig("postgresql://u:p@db.example:5432/app?sslmode=verify-full"), {
        connectionString: "postgresql://u:p@db.example:5432/app?sslmode=verify-full",
        max: 10,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
        statement_timeout: 15_000,
    });
    const withCa = poolConfig("postgresql://u:p@pooler.example:5432/app?sslmode=require&application_name=api&uselibpqcompat=true", PEM);
    assert.equal(withCa.connectionString, "postgresql://u:p@pooler.example:5432/app?application_name=api");
    assert.deepEqual(withCa.ssl, { ca: PEM, rejectUnauthorized: true });
});

test("DATABASE_CA_CERT may be pasted with \\n escapes", () => {
    const config = loadConfig({ DATABASE_URL: "postgresql://db.example/app", DATABASE_CA_CERT: PEM.replaceAll("\n", "\\n") });
    assert.equal(config.databaseCaCert, PEM);
    assert.equal(loadConfig({}).databaseCaCert, undefined);
});

/** Just enough of a Postgres server to connect to and run statements on; it hangs up when it is sent `dropOn`. */
function droppingServer(dropOn: string) {
    const message = (type: string, body: Buffer) => {
        const head = Buffer.alloc(5);
        head.write(type);
        head.writeInt32BE(body.length + 4, 1);
        return Buffer.concat([head, body]);
    };
    const ready = message("Z", Buffer.from("I"));
    const statements: string[] = [];
    const server = createServer((socket) => {
        let started = false;
        socket.on("error", () => undefined);
        socket.on("data", (data) => {
            if (!started) {
                started = true;
                socket.write(Buffer.concat([message("R", Buffer.alloc(4)), ready]));
                return;
            }
            const text = data.subarray(5).toString().replaceAll("\0", "");
            statements.push(text);
            if (text === dropOn) socket.destroy();
            else socket.write(Buffer.concat([message("C", Buffer.from("OK\0")), ready]));
        });
    });
    return new Promise<{ url: string; statements: string[]; close: () => void }>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve({ url: `postgresql://u@127.0.0.1:${(server.address() as { port: number }).port}/db`, statements, close: () => server.close() }));
    });
}

test("losing the connection in a transaction fails that transaction, not the process, and the next one gets a new connection", async () => {
    const server = await droppingServer("SELECT lost");
    const database = postgresDatabase(new pg.Pool({ connectionString: server.url, max: 1 }));
    // An error event nobody listens to would end the process; the test runner reports it as a failure of this file.
    await assert.rejects(database.transaction(async (tx) => { await tx.exec("SELECT lost"); }));
    // Also between two statements, when no query is there to fail.
    await assert.rejects(database.transaction(async (tx) => {
        await tx.exec("SELECT lost").catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 20));
        await tx.exec("SELECT after");
    }));
    await database.transaction(async (tx) => { await tx.exec("SELECT kept"); });
    assert.deepEqual(server.statements.slice(-3), ["BEGIN", "SELECT kept", "COMMIT"]);
    await database.close();
    server.close();
});

test("refunds and signup credits from before 2026-12-21 carry over", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const db = pgliteDatabase(await PGlite.create());
    const upTo = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE signup_grants"));
    try {
        await db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
        for (const [index, sql] of MIGRATIONS.slice(0, upTo).entries()) {
            await db.exec(sql);
            await db.query("INSERT INTO schema_migrations (version) VALUES ($1)", [index + 1]);
        }
        const gone = emailHash("gone@example.com");
        await db.exec(`INSERT INTO users (id, external_id, email, email_hash, locale, created_at) VALUES
                ('u_1', 'x1', 'Ana+Old+er@Example.com', NULL, 'en', now()), ('u_2', 'x2', 'ana@example.com', NULL, 'en', now()),
                ('u_3', 'x3', NULL, '${gone}', 'en', now()), ('u_4', 'x4', NULL, NULL, 'en', now());
            INSERT INTO purchases (id, user_id, pack_id, credits, amount, currency, provider, status, created_at, paid_at) VALUES
                ('p_1', 'u_1', 'pack_500', 500, 500, 'usd', 'stripe', 'refunded', now(), now()), ('p_2', 'u_1', 'pack_500', 500, 500, 'usd', 'stripe', 'paid', now(), now());
            INSERT INTO credit_entries (id, user_id, delta, reason, purchase_id, created_at) VALUES
                ('c_1', 'u_1', 500, 'purchase', 'p_1', now()), ('c_2', 'u_1', -500, 'purchase_refund', 'p_1', now()), ('c_3', 'u_1', 500, 'purchase', 'p_2', now())`);
        await migrate(db);

        const { rows } = await db.query("SELECT email_hash FROM signup_grants ORDER BY email_hash");
        assert.deepEqual(rows.map((row) => row.email_hash), [emailHash("ana@example.com"), gone].sort(), "hashed in SQL as in code");
        const store = new Store(db);
        assert.equal(await store.refundPurchase("p_1"), undefined, "already taken back in full");
        assert.equal((await store.refundPurchase("p_2", 0.5))?.refundedCredits, 250);
        assert.equal((await store.balance("u_1")).balance, 250);
    } finally {
        await db.close();
    }
});
