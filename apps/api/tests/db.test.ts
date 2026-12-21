import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import pg from "pg";
import { loadConfig } from "../src/config.ts";
import { poolConfig, postgresDatabase } from "../src/db.ts";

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
