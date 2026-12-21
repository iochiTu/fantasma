import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createdApiKeySchema, generationJobResponseSchema,
    type AdminAuditEntry, type AdminJob, type AdminMe, type AdminOverview, type AdminPage, type AdminReport, type AdminSystem, type AdminTextRequest,
    type AdminUsage, type AdminUserDetail, type AdminUserSummary,
} from "@fantasmai/contracts";
import type { ChatProvider } from "@fantasmai/model-gateway";
import { SpendMonitor } from "../src/spend.ts";
import { fakeAdapter, setup } from "./helpers.ts";

/** A text provider that always reports the same usage. */
const fakeChat = (usage: { prompt_tokens: number; completion_tokens: number; cost?: number } = { prompt_tokens: 1_000, completion_tokens: 200 }): ChatProvider => ({
    provider: "openrouter",
    mode: "live",
    async complete(request) {
        return { id: "gen-1", object: "chat.completion", model: request.model, choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, finish_reason: "stop" }], usage };
    },
    async *stream(request) {
        yield { id: "gen-1", object: "chat.completion.chunk", model: request.model, choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: null }] };
        yield { id: "gen-1", object: "chat.completion.chunk", model: request.model, choices: [], usage };
    },
});

/** "boss0001" is an admin from the settings; everyone else starts as a plain account. */
const staffSetup = () => setup({ config: { admins: ["dev:boss0001"] }, chat: { openrouter: fakeChat() } });
type S = ReturnType<typeof staffSetup>;

const get = async <T>(s: S, path: string, user = "boss0001"): Promise<T> => {
    const response = await s.call(path, { user });
    assert.equal(response.status, 200, `${path}: ${await response.clone().text()}`);
    return response.json() as Promise<T>;
};
const send = (s: S, method: string, path: string, body: unknown, user = "boss0001") => s.call(path, { method, body: JSON.stringify(body), user });
const code = async (response: Response) => ((await response.json()) as { error: { code: string; fields?: Record<string, string[]> } }).error;
const userId = async (s: S, user: string) => ((await (await s.call("/v1/me", { user })).json()) as { user: { id: string } }).user.id;

async function makeImage(s: S, user = "alice01") {
    const job = generationJobResponseSchema.parse(await (await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "a red fox" }, user)).json()).job;
    await s.advance();
    await s.advance(1000);
    return job;
}

test("only staff in their own session reach the admin routes", async () => {
    const s = staffSetup();
    assert.equal((await s.call("/v1/admin/me", { user: "alice01" })).status, 403);
    const me = await get<AdminMe>(s, "/v1/admin/me");
    assert.deepEqual([me.role, me.builtIn, me.permissions.includes("roles")], ["admin", true, true]);

    // An admin's own API key is still only an agent's key.
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Bot" }, "boss0001")).json());
    assert.equal((await s.app.request("/v1/admin/me", { headers: { Authorization: `Bearer ${secret}` } })).status, 403);
});

test("text requests are logged with their tokens and show in the overview and usage", async () => {
    const s = staffSetup();
    const chat = await s.post("/v1/chat/completions", { model: "text-fast", messages: [{ role: "user", content: "hi" }] });
    assert.equal(chat.status, 200, await chat.clone().text());
    const stream = await s.post("/v1/chat/completions", { model: "text-fast", stream: true, messages: [{ role: "user", content: "hi" }] });
    await stream.text();
    await makeImage(s);

    const log = await get<AdminPage<AdminTextRequest>>(s, "/v1/admin/text-requests");
    assert.equal(log.items.length, 2);
    assert.deepEqual(log.items.map((item) => [item.modelId, item.promptTokens, item.completionTokens, item.status, item.estimated]),
        [["text-fast", 1000, 200, "succeeded", false], ["text-fast", 1000, 200, "succeeded", false]]);
    assert.ok(log.items[0].credits > 0);

    const overview = await get<AdminOverview>(s, "/v1/admin/overview?days=7&tz=Asia/Shanghai");
    assert.equal(overview.days.length, 7);
    assert.equal(overview.text.requests, 2);
    assert.equal(overview.text.promptTokens, 2000);
    assert.equal(overview.jobs.succeeded, 1);
    assert.equal(overview.users.active, 1);
    assert.equal(overview.users.staff, 1, "the built-in admin");
    assert.equal(overview.days.at(-1)!.textRequests, 2, "today, in that time zone");
    assert.equal(overview.days.reduce((sum, day) => sum + day.creditsSpent, 0), overview.jobs.credits + overview.text.credits);

    const byModel = await get<AdminUsage>(s, "/v1/admin/usage?groupBy=model");
    const text = byModel.rows.find((row) => row.key === "text-fast")!;
    assert.deepEqual([text.requests, text.promptTokens, text.completionTokens, text.kinds], [2, 2000, 400, ["text"]]);
    const flux = byModel.rows.find((row) => row.key === "flux-2-pro")!;
    assert.deepEqual([flux.requests, flux.outputs, flux.kinds], [1, 1, ["image"]]);
    const byUser = await get<AdminUsage>(s, "/v1/admin/usage?groupBy=user");
    assert.equal(byUser.rows.length, 1);

    assert.equal((await s.call("/v1/admin/overview?tz=Mars/Base", { user: "boss0001" })).status, 422);
    assert.equal((await s.call("/v1/admin/overview?days=0", { user: "boss0001" })).status, 422);
});

test("a one-day overview is hourly and compares with the same hours of the day before", async () => {
    const s = setup({ config: { admins: ["dev:boss0001"] }, chat: { openrouter: fakeChat({ prompt_tokens: 1_000, completion_tokens: 200, cost: 0.002 }) } });
    const ask = async () => assert.equal((await s.post("/v1/chat/completions", { model: "text-fast", messages: [{ role: "user", content: "hi" }] })).status, 200);
    await ask(); // Dec 4, 10:00 UTC
    await s.advance(24 * 3_600_000 + 60_000);
    await ask(); // Dec 5, 10:01
    await ask();

    const today = await get<AdminOverview>(s, "/v1/admin/overview?days=1&tz=UTC");
    assert.equal(today.bucket, "hour");
    assert.deepEqual([today.days[0].date, today.days.at(-1)!.date, today.days.length], ["2026-12-05T00", "2026-12-05T10", 11]);
    assert.equal(today.days.at(-1)!.textRequests, 2);
    assert.deepEqual([today.text.requests, today.previous.textRequests, today.previous.tokens], [2, 1, 1_200]);
    assert.deepEqual(today.providerCost, { microusd: 4_000, priced: 2, unpriced: 0 });
    assert.equal(today.days.at(-1)!.providerCostMicrousd, 4_000);
    assert.equal(today.previous.providerCostMicrousd, 2_000);
    assert.equal(today.previous.activeUsers, 1);

    // In Shanghai (UTC+8) it is 18:01 on Dec 5: hours 00 to 18, and the requests fall in the 18:00 hour.
    const shanghai = await get<AdminOverview>(s, "/v1/admin/overview?days=1&tz=Asia/Shanghai");
    assert.deepEqual([shanghai.days.length, shanghai.days.at(-1)!.date, shanghai.days.at(-1)!.textRequests], [19, "2026-12-05T18", 2]);

    const week = await get<AdminOverview>(s, "/v1/admin/overview?days=7&tz=UTC");
    assert.deepEqual([week.bucket, week.days.length, week.text.requests, week.days.at(-2)!.textRequests], ["day", 7, 3, 1]);
});

test("admins adjust credits, with a note in the audit log; operators can't", async () => {
    const s = staffSetup();
    const alice = await userId(s, "alice01");
    const bob = await userId(s, "bob00001");

    const granted = await send(s, "POST", `/v1/admin/users/${alice}/credits`, { delta: 50, note: "Sorry for the outage" });
    assert.equal(granted.status, 200, await granted.clone().text());
    assert.equal(((await granted.json()) as { credits: { balance: number } }).credits.balance, 150);
    const tooMuch = await send(s, "POST", `/v1/admin/users/${alice}/credits`, { delta: -1000, note: "oops" });
    assert.deepEqual((await code(tooMuch)).fields, { delta: ["exceeds_balance"] });

    assert.equal((await send(s, "PUT", `/v1/admin/users/${bob}/role`, { role: "operator" })).status, 200);
    const asOperator = await send(s, "POST", `/v1/admin/users/${alice}/credits`, { delta: 5, note: "x" }, "bob00001");
    assert.equal((await code(asOperator)).code, "FORBIDDEN");
    assert.equal((await send(s, "PUT", `/v1/admin/users/${alice}/role`, { role: "admin" }, "bob00001")).status, 403);
    assert.equal((await get<AdminMe>(s, "/v1/admin/me", "bob00001")).role, "operator");

    const detail = await get<AdminUserDetail>(s, `/v1/admin/users/${alice}`, "bob00001");
    assert.equal(detail.credits.balance, 150);
    assert.equal(detail.entries[0].reason, "adjustment");

    const audit = await get<AdminPage<AdminAuditEntry>>(s, "/v1/admin/audit");
    assert.deepEqual(audit.items.map((entry) => entry.action), ["user.role", "credits.adjust"]);
    assert.deepEqual(audit.items[1].details, { delta: 50, note: "Sorry for the outage" });

    const staff = await get<AdminPage<AdminUserSummary>>(s, "/v1/admin/users?status=staff");
    assert.deepEqual(staff.items.map((user) => user.id).sort(), [bob, await userId(s, "boss0001")].sort());
    const found = await get<AdminPage<AdminUserSummary>>(s, `/v1/admin/users?q=${alice}`);
    assert.deepEqual(found.items.map((user) => [user.id, user.balance]), [[alice, 150]]);

    // No one changes their own role, or a built-in admin's.
    assert.equal((await send(s, "PUT", `/v1/admin/users/${await userId(s, "boss0001")}/role`, { role: null })).status, 422);
});

test("a suspended account is turned away and its jobs stop, until staff lift it", async () => {
    const s = staffSetup();
    const alice = await userId(s, "alice01");
    const job = generationJobResponseSchema.parse(await (await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "a fox" })).json()).job;

    const suspended = await send(s, "POST", `/v1/admin/users/${alice}/suspend`, { reason: "Spam" });
    assert.deepEqual(await suspended.json(), { ok: true, canceledJobs: 1 });
    assert.equal((await code(await s.call("/v1/me"))).code, "ACCOUNT_SUSPENDED");
    assert.equal((await s.services.store.getJob(job.id))!.status, "canceled");
    const detail = await get<AdminUserDetail>(s, `/v1/admin/users/${alice}`);
    assert.deepEqual([detail.user.status, detail.user.suspendedReason], ["suspended", "Spam"]);

    // Built-in admins and yourself can't be suspended.
    assert.equal((await send(s, "POST", `/v1/admin/users/${await userId(s, "boss0001")}/suspend`, { reason: "x" })).status, 422);

    assert.equal((await send(s, "POST", `/v1/admin/users/${alice}/unsuspend`, {})).status, 200);
    assert.equal((await s.call("/v1/me")).status, 200);
});

test("staff read the job log with task errors and cancel a running job", async () => {
    const s = staffSetup();
    const done = await makeImage(s);
    const running = generationJobResponseSchema.parse(await (await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "a cat" }, "bob00001")).json()).job;

    const log = await get<AdminPage<AdminJob>>(s, "/v1/admin/jobs?limit=1");
    assert.deepEqual(log.items.map((item) => item.id), [running.id]);
    const next = await get<AdminPage<AdminJob>>(s, `/v1/admin/jobs?limit=1&cursor=${log.nextCursor}`);
    assert.deepEqual(next.items.map((item) => [item.id, item.status, item.tasks.length]), [[done.id, "succeeded", 1]]);
    const succeeded = await get<AdminPage<AdminJob>>(s, "/v1/admin/jobs?status=succeeded");
    assert.equal(succeeded.items.length, 1);

    const canceled = await send(s, "POST", `/v1/admin/jobs/${running.id}/cancel`, {});
    assert.deepEqual(await canceled.json(), { status: "canceled" });
    const system = await get<AdminSystem>(s, "/v1/admin/system");
    assert.equal(system.queue.queuedJobs + system.queue.runningJobs, 0);
    assert.ok(system.models.some((model) => model.id === "flux-2-pro" && model.enabled));
});

test("stopping someone's jobs also stops them at the provider: staff cancel, suspension, account deletion", async () => {
    const stopped: unknown[] = [];
    const s = setup({
        config: { admins: ["dev:boss0001"], signupCredits: 1_000, maxVideoCancelsPerDay: 0 },
        adapters: () => ({ minimax: { ...fakeAdapter("minimax", ["video"]), async cancel(handle: unknown) { stopped.push(handle); } } }),
    });
    const start = async () => {
        const res = await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "slow push in", durationSec: 6, resolution: "768p" });
        assert.equal(res.status, 202, await res.clone().text());
        await s.advance();
        return generationJobResponseSchema.parse(await res.json()).job;
    };
    const alice = await userId(s, "alice01");
    const first = await start();
    assert.equal((await send(s, "POST", `/v1/admin/jobs/${first.id}/cancel`, {})).status, 200);
    assert.deepEqual(stopped, [{ n: "0" }]);
    assert.equal((await s.services.store.getJob(first.id))!.chargedCredits, 0, "the user's own daily limit on canceled videos isn't used up by staff");

    await start();
    assert.equal((await send(s, "POST", `/v1/admin/users/${alice}/suspend`, { reason: "Spam" })).status, 200);
    assert.deepEqual(stopped, [{ n: "0" }, { n: "1" }]);
    assert.equal((await send(s, "POST", `/v1/admin/users/${alice}/unsuspend`, {})).status, 200);

    await start();
    assert.equal((await s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) })).status, 200);
    assert.deepEqual(stopped, [{ n: "0" }, { n: "1" }, { n: "2" }]);
});

test("admins turn a configured model off and on, and new requests follow at once", async () => {
    const s = staffSetup();
    const bob = await userId(s, "bob00001");
    assert.equal((await send(s, "PUT", `/v1/admin/users/${bob}/role`, { role: "operator" })).status, 200);
    assert.equal((await send(s, "PUT", "/v1/admin/models/flux-2-pro/disable", {}, "bob00001")).status, 403, "operators can't");

    assert.deepEqual(await (await send(s, "PUT", "/v1/admin/models/flux-2-pro/disable", {})).json(), { enabled: false });
    const refused = await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "a fox" });
    assert.equal((await code(refused)).code, "MODEL_UNAVAILABLE");
    const listed = (await (await s.call("/v1/models")).json()) as { models: { id: string; enabled: boolean }[] };
    assert.equal(listed.models.find((model) => model.id === "flux-2-pro")?.enabled, false);

    // Only a model the settings make available can be turned on; an unknown state is refused.
    const system = await get<AdminSystem>(s, "/v1/admin/system");
    const flux = system.models.find((model) => model.id === "flux-2-pro")!;
    assert.deepEqual([flux.enabled, flux.configured, flux.providerModel.length > 0, flux.pricing.unit, flux.capabilities.includes("text_to_image")], [false, true, true, "image", true]);
    const unconfigured = system.models.find((model) => !model.configured)!;
    assert.equal((await code(await send(s, "PUT", `/v1/admin/models/${unconfigured.id}/enable`, {}))).code, "MODEL_UNAVAILABLE");
    assert.equal((await send(s, "PUT", "/v1/admin/models/flux-2-pro/maybe", {})).status, 422);

    assert.deepEqual(await (await send(s, "PUT", "/v1/admin/models/flux-2-pro/enable", {})).json(), { enabled: true });
    assert.equal((await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "a fox" })).status, 202);

    const audit = await get<AdminPage<AdminAuditEntry>>(s, "/v1/admin/audit");
    assert.deepEqual(audit.items.slice(0, 2).map((entry) => [entry.action, entry.details.enabled]), [["model.toggle", true], ["model.toggle", false]]);
});

test("the system page reports provider health over the last hour and day", async () => {
    const s = staffSetup();
    await makeImage(s);
    await s.post("/v1/chat/completions", { model: "text-fast", messages: [{ role: "user", content: "hi" }] });
    const system = await get<AdminSystem>(s, "/v1/admin/system");
    const rows = system.providers.map((row) => [row.provider, row.hours, row.requests, row.failed]);
    assert.deepEqual(rows, [["bfl", 1, 1, 0], ["bfl", 24, 1, 0], ["openrouter", 1, 1, 0], ["openrouter", 24, 1, 0]]);
    assert.ok(system.providers.every((row) => row.p95Ms !== undefined && row.p95Ms >= 0));
    assert.deepEqual([system.renderFailures, system.queueLagMs, system.waitingClients], [0, 0, 0]);
    assert.ok(system.databaseMs >= 0);
});

test("provider costs show in usage, and an unusual day of spend raises one alert", async () => {
    // Each reply costs $30 at the provider: over the $25 floor, with no earlier days to compare.
    const s = setup({ config: { admins: ["dev:boss0001"], signupCredits: 10_000 }, chat: { openrouter: fakeChat({ prompt_tokens: 1_000, completion_tokens: 200, cost: 30 }) } });
    const alerts: unknown[] = [];
    const monitor = new SpendMonitor({ database: s.services.database, now: s.now, settings: s.services.config.spendAlerts, log: { error: (_message, context) => alerts.push(context) } });
    assert.deepEqual(await monitor.check(), { last24hMicrousd: 0, dailyAverageMicrousd: 0, anomalous: false });

    assert.equal((await s.post("/v1/chat/completions", { model: "text-fast", messages: [{ role: "user", content: "hi" }] })).status, 200);
    const usage = await get<AdminUsage>(s, "/v1/admin/usage?groupBy=provider");
    assert.equal(usage.rows.find((row) => row.key === "openrouter")?.costMicrousd, 30_000_000);

    assert.equal((await monitor.check()).anomalous, true);
    await monitor.check();
    assert.deepEqual(alerts, [{ costMicrousd: 30_000_000 }], "once, not on every check");
    const system = await get<AdminSystem>(s, "/v1/admin/system");
    assert.deepEqual(system.spend, { last24hMicrousd: 30_000_000, dailyAverageMicrousd: 0, anomalous: true, ratio: 3, minimumMicrousd: 25_000_000 });

    // A day later the first $30 is history (about $4.29 a day over the week), so another $30 is still over 3× and the floor.
    await s.advance(25 * 3_600_000);
    assert.equal((await monitor.check()).anomalous, false);
    assert.equal((await s.post("/v1/chat/completions", { model: "text-fast", messages: [{ role: "user", content: "hi" }] })).status, 200);
    const later = await monitor.check();
    assert.deepEqual([later.last24hMicrousd, later.dailyAverageMicrousd, later.anomalous], [30_000_000, Math.round(30_000_000 / 7), true]);
    assert.equal(alerts.length, 2, "a new alert once the first one cleared");

    const off = new SpendMonitor({ database: s.services.database, now: s.now, settings: { ratio: 0, minimumMicrousd: 0 }, log: { error: () => assert.fail("alerts are off") } });
    assert.equal((await off.check()).anomalous, false);
});

test("staff close a content report and can take the file down", async () => {
    const s = staffSetup();
    const job = await makeImage(s);
    const assetId = generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${job.id}`)).json()).job.results[0].id;
    assert.equal((await s.post("/v1/reports", { assetId, reason: "violence" })).status, 201);

    const open = await get<AdminPage<AdminReport>>(s, "/v1/admin/reports?status=open");
    assert.equal(open.items.length, 1);
    assert.ok(open.items[0].asset?.url);
    const closed = await send(s, "POST", `/v1/admin/reports/${open.items[0].id}`, { status: "resolved", removeAsset: true, note: "Gore" });
    assert.deepEqual(await closed.json(), { ok: true, status: "resolved", removedAsset: true });
    assert.equal((await s.call(`/v1/assets/${assetId}`)).status, 404);
    assert.equal((await get<AdminPage<AdminReport>>(s, "/v1/admin/reports?status=open")).items.length, 0);
    const audit = await get<AdminPage<AdminAuditEntry>>(s, "/v1/admin/audit");
    assert.deepEqual(audit.items.map((entry) => entry.action), ["report.resolve", "asset.remove"]);
});

test("logs filter by provider, error, key, staff, action and dates, and download as CSV", async () => {
    const s = staffSetup();
    const job = await makeImage(s);
    await s.post("/v1/chat/completions", { model: "text-fast", messages: [{ role: "user", content: "=HYPERLINK(\"x\")" }] });
    const alice = await userId(s, "alice01");
    await send(s, "POST", `/v1/admin/users/${alice}/credits`, { delta: 5, note: "=cmd|' /C calc'!A0" });

    const jobs = (query: string) => get<AdminPage<AdminJob>>(s, `/v1/admin/jobs?${query}`).then((page) => page.items.map((item) => item.id));
    assert.deepEqual(await jobs("provider=bfl"), [job.id]);
    assert.deepEqual(await jobs("provider=minimax"), []);
    assert.deepEqual(await jobs("errorCode=RENDER_FAILED"), []);
    assert.deepEqual(await jobs("apiKeyId=key_none"), []);
    // Dec 4 10:00 UTC is still Dec 4 in UTC, and already Dec 4 18:00 in Shanghai; Dec 3 holds nothing.
    assert.deepEqual(await jobs("from=2026-12-04&to=2026-12-04&tz=UTC"), [job.id]);
    assert.deepEqual(await jobs("to=2026-12-03&tz=Asia/Shanghai"), []);
    assert.deepEqual(await jobs("from=2026-12-05&tz=America/New_York"), []);
    assert.equal((await s.call("/v1/admin/jobs?from=2026-13-40", { user: "boss0001" })).status, 422);
    assert.deepEqual((await code(await s.call("/v1/admin/jobs?from=2026-12-05&to=2026-12-04", { user: "boss0001" }))).fields, { to: ["before_from"] });

    const text = await get<AdminPage<AdminTextRequest>>(s, "/v1/admin/text-requests?purpose=chat&provider=openrouter");
    assert.deepEqual(text.items.map((item) => item.purpose), ["chat"]);
    assert.equal((await get<AdminPage<AdminTextRequest>>(s, "/v1/admin/text-requests?purpose=image")).items.length, 0);

    const boss = await userId(s, "boss0001");
    const audit = await get<AdminPage<AdminAuditEntry>>(s, `/v1/admin/audit?action=credits.adjust&actorId=${boss}`);
    assert.equal(audit.items.length, 1);
    assert.equal((await get<AdminPage<AdminAuditEntry>>(s, "/v1/admin/audit?action=user.suspend")).items.length, 0);
    assert.equal((await s.call("/v1/admin/audit?action=nope", { user: "boss0001" })).status, 422);

    const csv = await s.call("/v1/admin/jobs?format=csv&provider=bfl", { user: "boss0001" });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("Content-Type") ?? "", /^text\/csv/);
    assert.match(csv.headers.get("Content-Disposition") ?? "", /filename="jobs\.csv"/);
    const lines = (await csv.text()).replace(/^﻿/, "").trim().split("\r\n");
    assert.equal(lines.length, 2);
    assert.equal(lines[0].split(",")[0], "id");
    assert.ok(lines[1].startsWith(`${job.id},`));
    assert.ok(!lines.join("").includes("a red fox"), "prompts stay out of downloads");

    // A note that looks like a formula is kept as text.
    const auditCsv = await (await s.call("/v1/admin/audit?format=csv", { user: "boss0001" })).text();
    assert.ok(auditCsv.includes(`""note"":""=cmd|' /C calc'!A0""`) && !auditCsv.includes(",=cmd"), "inside the quoted details, never a cell of its own");
    const usageCsv = await (await s.call("/v1/admin/usage?format=csv&groupBy=user", { user: "boss0001" })).text();
    assert.ok(!usageCsv.includes("@"), "account ids, not emails");
    assert.equal((await s.call("/v1/admin/jobs?format=xml", { user: "boss0001" })).status, 422);
});

test("CSV cells keep commas, quotes and formulas safe", async () => {
    const { csvCell } = await import("../src/admin.ts");
    assert.deepEqual([csvCell(undefined), csvCell(-5), csvCell(true), csvCell("a,b"), csvCell('say "hi"'), csvCell("=1+1"), csvCell("-2"), csvCell("@x"), csvCell({ a: 1 })],
        ["", "-5", "true", '"a,b"', '"say ""hi"""', "'=1+1", "'-2", "'@x", '"{""a"":1}"']);
});

test("deleting an account deletes its text request log", async () => {
    const s = staffSetup();
    await s.post("/v1/chat/completions", { model: "text-fast", messages: [{ role: "user", content: "hi" }] });
    assert.equal((await s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) })).status, 200);
    assert.equal((await get<AdminPage<AdminTextRequest>>(s, "/v1/admin/text-requests")).items.length, 0);
});
