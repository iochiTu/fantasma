import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.ts";
import { poolConfig } from "../src/db.ts";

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
