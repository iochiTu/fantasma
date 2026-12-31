import { z } from "zod";

/**
 * Agent access: personal API keys that let an agent (Claude, ChatGPT, Gemini, Grok, Muse, Cursor, a script) use the account
 * through the REST API or the MCP server at /mcp. The secret is shown once, when the key is made.
 *
 * Connected apps are the other way in: an MCP client (a claude.ai, ChatGPT, Gemini or Grok connector, say) that signed in
 * through OAuth (Supabase Auth's OAuth 2.1 server) and the consent screen. Each one is listed, capped and
 * revoked like a key, but has no secret of ours: it holds Supabase access tokens.
 */

/** Every secret starts with this, so the API can tell a key from a session token at a glance. */
export const API_KEY_PREFIX = "fm_";
/** Keys one account may have at once (revoked keys don't count). */
export const MAX_API_KEYS = 20;

/** Credits a key may spend in all; null means no cap beyond the account's balance. */
export const apiKeyCreditLimitSchema = z.number().int().positive().max(10_000_000).nullable();

/** Lifetimes the apps offer for a new key, in days; the API takes any whole number of days up to the longest. */
export const API_KEY_EXPIRY_DAYS = [30, 90, 365] as const;
/** Days from now until the key stops working (API_KEY_EXPIRED); null: it never expires. */
export const apiKeyExpiresInDaysSchema = z.number().int().min(1).max(365).nullable();

export const apiKeySchema = z.object({
    id: z.string(),
    /** "key": a personal API key. "app": an app connected through OAuth. */
    kind: z.enum(["key", "app"]).default("key"),
    /** Empty for an app whose name isn't known (it connected without the consent screen telling the API). */
    name: z.string(),
    /** The start of the secret, for telling keys apart ("fm_Ab12cd"). Empty for apps. */
    hint: z.string(),
    /** For apps: the OAuth client id (Supabase Auth's), used to revoke its grant. */
    clientId: z.string().optional(),
    creditLimit: apiKeyCreditLimitSchema,
    /** Credits charged to this key so far, plus what it holds for jobs still running. */
    creditsUsed: z.number().int().nonnegative(),
    createdAt: z.string(),
    lastUsedAt: z.string().optional(),
    /** When a personal key stops working; absent: never. Apps have none (their tokens expire on their own). */
    expiresAt: z.string().optional(),
    /** How many videos were asked for through it. */
    videos: z.number().int().nonnegative().optional(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;

const apiKeyNameSchema = z.string().trim().min(1).max(64);

/** POST /v1/api-keys */
export const createApiKeySchema = z.object({
    name: apiKeyNameSchema,
    creditLimit: apiKeyCreditLimitSchema.default(null),
    expiresInDays: apiKeyExpiresInDaysSchema.default(null),
});
export type CreateApiKey = z.infer<typeof createApiKeySchema>;

/** PATCH /v1/api-keys/:id */
export const updateApiKeySchema = z.object({
    name: apiKeyNameSchema.optional(),
    creditLimit: apiKeyCreditLimitSchema.optional(),
    /** Sets a new expiry counted from now (an expired key works again), or null for none. Keys only, not apps. */
    expiresInDays: apiKeyExpiresInDaysSchema.optional(),
});
export type UpdateApiKey = z.infer<typeof updateApiKeySchema>;

/** An OAuth client id as Supabase Auth issues them (a UUID), in the path of PUT /v1/oauth/apps/:clientId. */
export const oauthClientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);

/** PUT /v1/oauth/apps/:clientId, from the consent screen before it approves: names the app and sets its cap. */
export const connectOAuthAppSchema = z.object({
    name: z.string().trim().max(64),
    creditLimit: apiKeyCreditLimitSchema.optional(),
});
export type ConnectOAuthApp = z.infer<typeof connectOAuthAppSchema>;

export const apiKeyListSchema = z.object({ keys: z.array(apiKeySchema) });
/** The only response that carries the secret. */
export const createdApiKeySchema = z.object({ key: apiKeySchema, secret: z.string() });
export const apiKeyResponseSchema = z.object({ key: apiKeySchema });

/** Header that makes POST /v1/generations safe to retry: the same key returns the job the first call made. */
export const IDEMPOTENCY_HEADER = "Idempotency-Key";
export const idempotencyKeySchema = z.string().min(1).max(255).regex(/^[\x21-\x7e]+$/);

/** POST /v1/assets with a JSON body: an image the API downloads (public https only), or one sent inline. */
export const assetImportSchema = z.union([
    z.object({ url: z.string().url().max(2048) }).strict(),
    z.object({ data: z.string().min(1), contentType: z.string().max(64).optional() }).strict(),
]);
export type AssetImport = z.infer<typeof assetImportSchema>;

/** Longest a client may ask GET /v1/generations/:id?wait= to hold the request open, in seconds. */
export const MAX_WAIT_SEC = 50;

/** The MCP endpoint's path on the API. */
export const MCP_PATH = "/mcp";

/** Where each chat assistant takes a server's address, for the setup pages of the web and phone apps. Muse has no such page: it is asked in a chat. */
export const ASSISTANT_PAGES = {
    claude: "https://claude.ai/customize/connectors",
    chatgpt: "https://chatgpt.com/plugins",
    gemini: "https://gemini.google.com/apps",
    grok: "https://grok.com/connectors",
    muse: "https://muse.ai",
} as const;
export type ChatAssistant = keyof typeof ASSISTANT_PAGES;

/** Where a new chat begins. Only the address: what somebody wants made never goes into a link. */
export const ASSISTANT_CHATS: Record<ChatAssistant, string> = {
    claude: "https://claude.ai/new", chatgpt: "https://chatgpt.com/", gemini: "https://gemini.google.com/app", grok: "https://grok.com/", muse: "https://muse.ai",
};

/** Claude's form for our address, already filled in; the user still presses Add. Documented at claude.com/docs/connectors/building/directory-vs-custom ("Share an install link"). */
export const claudeConnectorLink = (mcpUrl: string): string =>
    `${ASSISTANT_PAGES.claude}?${new URLSearchParams({ modal: "add-custom-connector", connectorName: "Fantasmai", connectorUrl: mcpUrl })}`;

/** Which chat a connected app or a key is, by the name it gave. Assistants in a terminal have no page to open. */
export function chatAssistant(name: string): ChatAssistant | undefined {
    if (/\b(code|cli|build|desktop)\b/i.test(name) && !/claude desktop/i.test(name)) return undefined;
    return (Object.keys(ASSISTANT_CHATS) as ChatAssistant[]).find((id) => new RegExp(`\\b${id}\\b`, "i").test(name)) ?? (/\bopenai\b/i.test(name) ? "chatgpt" : undefined);
}

/** OAuth protected resource metadata (RFC 9728) for the whole API; the MCP endpoint's is this plus MCP_PATH. */
export const PROTECTED_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
/** Where Supabase Auth sends the user to approve an OAuth app (its `authorization_url_path`), on the web app. */
export const OAUTH_CONSENT_PATH = "/oauth/consent";
