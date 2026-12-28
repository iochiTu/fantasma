# Fantasmai — Product & Technical Plan

AI creation app for **long-form video**, **short-form video**, and **image / prompt generation**.
**Web:** a hosted fork of [infinite-canvas](https://github.com/basketikun/infinite-canvas). **Mobile:** a new app built around guided flows instead of a free canvas.
**Models:** third-party APIs only for now (FLUX.2 for images, MiniMax H3 for video, plus an LLM for scripts and prompts).

_Drafted 2026-12-03. Prices and limits for third-party models change often. Check them again before you set credit prices._

---

## 0. TL;DR

1. **infinite-canvas is a single-user tool where users bring their own API keys (BYOK). It is not a multi-user product.** The web build is a static site: data lives in the browser and API keys sit in the browser. The CLI build runs a local server with no login, and the project warns against deploying it to a server. "Just use it for web" covers the **canvas UI**. You still have to build the **platform underneath it**: accounts, a server-side model gateway that holds *your* keys, credits and billing, cloud storage, and a job queue.
2. **Good news: the codebase has clean seams for this.** The workbench gets its Storage, Model, Channel and Network adapters injected at startup (`workbench/startup/browser` and `workbench/startup/local`). Add a third entry, `startup/cloud`, that talks to your multi-tenant backend. Most of the canvas then works unchanged.
3. **Mobile is not a canvas.** Use three guided flows (Image Studio, Short Video, Story) that produce the same assets and the same parent→child links. The web app can show that history as a canvas graph. On mobile, the history is a list. On web, it is the graph.
4. **Long-form video is a pipeline, not a single model call.** H3 makes clips of roughly 4–15 s, so a 10-minute film is about 100 shots. The pipeline runs: script → shot list → cast/style references → keyframes (FLUX.2 multi-reference) → image-to-video (H3) → audio → server-side FFmpeg assembly. The hard problems are visual consistency and cost.
5. **Stack:** TypeScript end to end. Use the fork's pnpm monorepo as the base and add Expo (React Native), a Node API, and workflow and render workers. That lets the canvas schema in `@infinite-canvas/shared`, which is pure zod with no React, DOM or Node dependencies, be reused by mobile and the backend.
6. **Rough timeline:** about 5–6 months to public launch with 2–3 engineers plus a part-time designer (§9).

---

## 1. What infinite-canvas gives you, and what it doesn't

What I found in the repo (MIT, TypeScript, Vite + React 19 + Zustand + Tailwind, pnpm monorepo, about 11k stars, actively updated):

| Area | What exists | Gap for a hosted product |
|---|---|---|
| Canvas | Custom DOM canvas: nodes (image/text/video/audio/group), connections, minimap, undo/redo, import/export (`packages/workbench`) | Can be reused as is |
| Canvas data | `CanvasDocument` zod schema in `packages/shared/src/canvas/schema/canvas.ts`; has `pluginDomains` for data owned by plugins | Can be reused, including on mobile and server |
| Model calls | `packages/model-runtime` with built-in "call scripts" for OpenAI, Gemini, xAI, Hailuo/MiniMax, Kling, Seedance, Vidu and Wan | Scripts run through **`new Function` with no sandbox** (`script.ts:231`). Running user-written scripts on a shared server would let any user run code on it. Hosted mode must allow **built-in, reviewed adapters only**. The Hailuo script covers 01/02/2.3 (text-to-video, first/last frame). **H3's reference-to-video, 2K and audio need a new adapter, and FLUX.2 (BFL) needs one too.** |
| Keys / channels | ChannelAdapter: the user enters a base URL and API key | Replace with a read-only **model catalog** that you control |
| Storage | `StorageAdapter`: key-value collections (projects, images, media, previews, records, chats…) | Implement on Postgres (JSON) and R2/S3 (binary files) |
| Server | `packages/server`: one process, data on the file system, task runner, `/api/models/*` and `/api/storage/*` | No auth, no tenants, no durable queue. Use it as the **API contract to copy**, not as the server you deploy. |
| Agent | Built-in chat with canvas tools (AI SDK), MCP for external agents | Nice to have; keep for web power users |
| Plugins | Plugin API v3: plugins can add nodes, pages, sidebars and settings, and store their data inside the project | **Build Storyboard and Timeline as plugins** so your fork diverges less from upstream |
| Conversational creation | `pages/create`: a creation page in chat form | Good reference for the mobile Image Studio |
| Collaboration | Out of scope by design (last write wins, no CRDT) | Fine for v1 |
| Language | UI text is hard-coded in Chinese (a project rule) | Add i18n if your audience isn't Chinese. It is mechanical work but touches many files. |

**Licensing:** MIT allows commercial and closed-source use. Keep the LICENSE file and copyright notice. The README also asks forks to keep the original author's credit and front-end branding. Decide how you will credit them.
**Stability:** the README says data formats may change without migrations. Fork it, pin a commit, and merge from upstream on a schedule you choose (§4.1).

---

## 2. Product scope

| Capability | Web (canvas) | Mobile (guided) |
|---|---|---|
| Text→image, image editing, multiple reference images (FLUX.2) | ✅ canvas nodes | ✅ Image Studio |
| Prompt tools: enhance, image→prompt, prompt library | ✅ | ✅ |
| Single video clip: text→video, image→video, first/last frame (H3) | ✅ | ✅ Quick Clip |
| Short-form, 15–60 s, multiple shots, 9:16, captions | ✅ Storyboard plugin | ✅ Short Video flow |
| Long-form, 1–10+ min, Story pipeline | ✅ Storyboard + canvas branching | ✅ Story flow (stepper) |
| Free graph exploration, branching | ✅ | ❌ (Phase 5: read-only canvas viewer) |
| Shared account, projects, library, credits | ✅ | ✅ |

---

## 3. Architecture

```
 ┌──────────────── Clients ────────────────┐
 │  Web: infinite-canvas fork               │   Mobile: Expo (React Native)
 │   workbench + startup/cloud adapters     │    Image Studio · Short · Story · Library
 │   + Storyboard/Timeline plugins          │
 └───────────────┬─────────────────────────┘
                 │ HTTPS (REST + SSE) · auth token
 ┌───────────────▼─────────────────────────────────────────────┐
 │ Platform API (Node/TS, Hono or Fastify)                      │
 │  auth · projects/canvas docs · story/shots · assets         │
 │  credits ledger · model catalog · moderation · webhooks     │
 └──────┬───────────────┬───────────────┬──────────────────────┘
        │               │               │
   Postgres         R2/S3 + CDN     Workflow engine (Inngest / Trigger.dev)
   (users, credits,  (images, video,    │
    jobs, stories,    renders, signed   ├─ Generation jobs → Model Gateway ─► FLUX.2 / MiniMax H3 /
    canvas JSON)      URLs)             │                                     LLM / TTS (direct or via aggregator)
                                        ├─ Story pipeline (fan-out per shot, approval gates)
                                        └─ Render worker (FFmpeg container) → MP4 → R2
                                                     │
                                        Push (APNs/FCM via Expo) · SSE to web
```

### Components

- **Platform API:** the only thing clients talk to. It holds no provider keys in client code, ever.
- **Model Gateway** (an internal package): typed adapters per provider and a catalog table (§4.3).
- **Workflow engine:** durable, retryable steps. Provider jobs take minutes, need polling, fan out to many shots, and pause for user approval. Raw cron or queue code gets painful quickly.
- **Render worker:** an FFmpeg container (Cloud Run Jobs, Fly Machines, Modal, or similar) for joining clips, transitions, audio mixing and burned-in subtitles.

---

## 4. Key design decisions

### 4.1 Fork strategy
- **Your monorepo is a fork of infinite-canvas.** It is already a pnpm workspace with `apps/*` and `packages/*`. Add `apps/mobile`, `apps/api`, `apps/worker`, `packages/contracts` and `packages/model-gateway`. Add `remote upstream` and merge on a regular cadence, for example monthly.
- Keep your changes in **new folders, new plugins and the new `startup/cloud` entry**. Touch upstream files only where you must: removing BYOK settings, adding login, i18n.
- Ship a **hosted build flag**. It hides channel/API-key settings, the call-script editor, WebDAV and local-proxy settings, and the plugin upload UI (plugins run code in the page).

### 4.2 Hosted web: local-first workbench + Fantasmai Cloud sync (decided Dec 2026)
Instead of replacing upstream's storage with cloud adapters, the hosted web keeps the browser workbench as it is and syncs it:
- **Storage** stays upstream's in-browser storage (IndexedDB). The workbench boots with `startBrowser()` unchanged, so it works offline and upstream merges stay easy.
- **Sign-in gate** (Supabase email code) runs before the workbench boots (`apps/web/src/cloud/`). Local data belongs to one account: it is wiped on sign-out and when a different account signs in.
- **Sync** reuses upstream's sync engine (`services/app-sync`, also behind the WebDAV plugin) with a built-in transport to the API's `/v1/sync/*`: a private tree per user, manifests replaced only with the current `ETag` (`If-Match`, so a device that read an old version merges again instead of overwriting), content files addressed by hash, a per-user quota. It runs on its own: at start, every 2 minutes while visible, when the tab is hidden, on return after 30 s away, and when the network comes back. Merging is upstream's (newest `updatedAt` per record, deletion markers).
- **Trade-off:** each sync reads every domain's whole manifest. Fine at launch sizes; if manifests grow large, move to a change feed or per-record objects.
- **Models (done):** a built-in "Fantasmai" channel lists the catalog's enabled models, and the web's model adapter runs their calls on the API (`/v1/generations`: moderation, credit holds and provider keys stay on the server). Canvas images used as references are uploaded once each (`POST /v1/assets`). The workbench's options map to the closest the model supports (aspect ratio, length, resolution; at most 4 images per job). Text models are in the same channel (see §4.3); chat and the Create agent keep upstream's in-browser tool loop (AI SDK) and send it to the API's OpenAI-compatible `/v1/chat/completions`, signed with the session.
- **Plugins (done):** cloud mode turns off plugin installs (the Install tab, package upload and Update are gone; installs are refused) and doesn't auto-start third-party plugins already in the browser, since a plugin runs in the page with full access to the account. Users can still start one by hand.
- **Credits in the UI (done):** the account menu shows the balance, and each generate button (canvas node panel, Create page) shows what the click will hold, in red when the balance is short (`provideGenerationCost()` in the workbench, filled from `apps/web/src/cloud/cost.tsx`). **Stop** cancels the job on the API (`POST /v1/generations/:id/cancel`): outputs that already finished are kept and charged, the rest are refunded. Image jobs are also canceled when the wait ends any other way, because the workbench can't pick an image generation up again; video jobs only on Stop, since upstream resumes watching them after a canvas switch. A canceled video still costs us the provider fee; add a per-user cancel cap if that gets abused.
- **Own keys off (done):** while signed in, only the Fantasmai channel is loaded. Channels the user set up before (and their keys) stay in browser storage, unused. Settings → Channels shows the Fantasmai models and their prices instead of channel, key and call-script editing (`provideChannelSettings()`). Audio has no hosted model yet, so cloud mode has no audio until one is added. Local proxy and object storage settings only matter for own channels; hide them later.

### 4.3 Model gateway and catalog
- **Catalog table:** `model_id`, provider, capabilities (`t2i`, `i2i_multi_ref`, `t2v`, `i2v_first`, `i2v_first_last`, `ref2v`, `tts`, `llm`), allowed durations/resolutions/aspects, provider cost per unit, credits per unit, enabled flag, fallback model. Clients see friendly tiers ("Fast" / "Quality"), not raw model names.
- **Job lifecycle:** validate → **moderate the prompt** → estimate cost → **reserve credits (hold)** → submit to the provider with an idempotency key → webhook or poll → **copy the result to R2 right away** (provider URLs expire) → moderate the output → make a poster/thumbnail → **settle credits** (refund the hold if it failed) → notify (SSE / push).
- **Inputs:** providers fetch reference images from short-lived **signed R2 URLs**. This is the cloud version of `utils.toPublicUrl`.
- **Providers are interchangeable (decided Dec 2026; in progress).** Models will come mostly from infinite-canvas's sponsor channels at first, then from other providers or our own GPUs, so nothing outside configuration names a company. The gateway has three layers:
  1. **Protocols** (`packages/model-gateway`): one adapter per *wire format*, not per company, each taking a base URL and a key. Many providers share a format, so one adapter serves all of them, and a self-hosted model only has to speak one of them.
  2. **Providers:** a named account, i.e. protocol + base URL + key. The sponsors we use have presets that only need a key (`COMPSHARE_H3_API_KEY`, `APIMART_API_KEY`, `MINIMAX_API_KEY`, `BFL_API_KEY`); any other is `PROVIDER_<NAME>="<protocol> <base URL>"` plus `PROVIDER_<NAME>_API_KEY`.
  3. **Routes:** each catalog model (the Fantasmai id clients see and prices are set on) lists the providers that can serve it and under which model id, in order of preference: `MODEL_MINIMAX_H3="compshare:MiniMax-H3,apimart:MiniMax-H3"`. New jobs go to the first configured provider; a submitted task stays with its provider. Credits are priced per Fantasmai model, so changing providers changes our margin, never the user's price.
  **Failover (done):** a task whose provider refuses our key or balance, lacks the model, fails twice in a row or reports the generation failed moves to the next configured route, once per provider; moderation and bad input never move, and a task a provider is still working on stays (`PROVIDER_FAILOVER=0` turns it off).
  **Set in the admin portal (done):** staff (admins and operators) save provider keys there, encrypted with
  `PROVIDER_KEYS_SECRET`, standing in for the setting of the same name, and set each model's main provider and failovers,
  replacing `MODEL_<ID>`; every API server follows within seconds.

  4. **Models from settings (done):** `CATALOG_MODELS` (JSON) adds a catalog model, or redefines a built-in one, with its capabilities, lengths, resolutions, credit price and routes; a route may carry `params`, extra request fields that model needs on that provider. So a new model on a protocol we speak (a Kling or Seedream on fal or a relay) is a settings change too.

  Switching provider, adding a second one for fallback, or moving to our own GPUs is a settings change. A model the protocols don't cover yet gets a new protocol adapter (one file plus tests), not changes to jobs or clients.

  What the sponsors speak (checked Dec 2026; several sponsors' docs aren't public, so recheck before adding them):

  | Protocol | Requests | Who speaks it |
  |---|---|---|
  | `minimax-v2` | `POST …/v2/video_generation` with a `content` array (text, `first_frame`/`last_frame`/`reference_image` images, reference video/audio), `GET …/v2/query/video_generation/{id}` | MiniMax itself (`api.minimax.io`), Compshare (`cp.compshare.cn/minimax`, `sk-ml-` key, `mute_audio`, `blocked` status, `DELETE` to cancel), PackyAPI's video group |
  | `compshare-image` | `POST /image/v1/tasks` (one PNG per task, `aspect_ratio`, `resolution` 1K/2K/4K, `Idempotency-Key` required), `GET /image/v1/tasks/{id}`; reference images must be uploaded first (`/image/v1/upload_urls` → PUT → `/image/v1/assets`) | Compshare: MiniMax-H3-Image, Qwen-Image |
  | `compshare-speech` (done) | `POST /audio/v1/speech/jobs` (one text of at most 2,000 characters, `language` ZH/EN/JA/ES/AR, a preset voice, `Idempotency-Key` required), `GET /audio/v1/speech/jobs/{id}` (a WAV) | Compshare: IndexTTS 2.5, with the video key |
  | `async-tasks` | `POST /v1/images/generations` or `/v1/videos/generations` returning a `task_id`, `GET /v1/tasks/{id}` (`result.images[].url[]`, `result.videos[].url`); media as public URLs | APIMart (MiniMax-H3, minimax-h3-image, Seedance, Kling, Wan, Veo, FLUX, gpt-image…) |
  | `openai-image` (done) | `POST {base}/images/generations` (sync; `data[].url` or `b64_json`), `{base}/images/edits` (multipart, references as `image`/`image[]` files); option `sizes=openai\|exact\|none` | gpt-image and Seedream on most relays (new-api/one-api resellers, PackyAPI, Compshare Modelverse, 88API, Atlas for a few models), LocalAI/vLLM-style self-hosting |
  | `fal` (done) | fal.ai's queue: `POST queue.fal.run/{endpoint id}`, poll `status_url`, read `response_url`; shared input names (`prompt`, `image_size`, `aspect_ratio`, `image_urls`, `image_url`, `end_image_url`, `duration`, `resolution`) plus route params | hundreds of image and video models (FLUX, Seedream, Kling, Wan, Veo, Hailuo…) |
  | `minimax-speech` (done) | `POST {base}/v1/t2a_v2` (sync; audio as URL or hex) | MiniMax itself, Compshare ModelVerse (`api.modelverse.cn`, ¥2 per 10,000 characters for turbo) |
  | `openai-speech` (done) | `POST {base}/audio/speech` (sync; the audio bytes) | OpenAI, new-api resellers relaying MiniMax speech (infistar) |
  | `bfl` | BFL's own async API | BFL (FLUX.2) |
  | later, when a model needs them | Atlas `api/v1/model/generateImage`/`generateVideo` + `prediction/{id}`; Modelverse `v1/tasks/submit` + `tasks/status`; Gemini `generateContent` images; OpenAI `/v1/videos` | Atlas Cloud, Compshare Modelverse (Wan, Seedance, Vidu), nano-banana on relays, Sora-style relays |

  Order of work: (1) the provider and route settings, `minimax-v2` for Compshare, `compshare-image` and a `minimax-h3-image` catalog model; (2) `async-tasks` and `openai-images`; (3) the rest when a model needs them; (4) failover to the next route when a provider is down or out of balance (done), cancelling on the provider when the user presses Stop (done where the protocol supports it), and a nightly smoke test per route. Upstream's in-browser "call scripts" (`packages/model-runtime`) cover similar formats; they stay for local mode, and the server keeps its own typed adapters (tested, no user code on the server).
- **Limits:** per-user concurrency, daily spending caps, and per-provider throughput throttles. Long-form fan-out can hit provider rate limits.
- **LLM steps** (scripts, shot breakdown, prompt enhancement, image→prompt): use structured output. For example, Claude Sonnet 5.5 for scripting and Haiku 5.5 for cheap prompt rewrites. The fork already uses the AI SDK.
- **Text gateway (done):** text models run on any provider that speaks OpenAI Chat Completions: OpenRouter (default), OpenAI, or any compatible base URL (DeepSeek, Together, vLLM, Ollama…). The catalog has two tiers, `text-fast` and `text-quality`; which provider and model serves each, and its price in credits per million input/output tokens, is set in the API's environment (`TEXT_FAST_MODEL=openrouter:anthropic/claude-haiku-5.5`, `TEXT_FAST_CREDITS=15,75`). The API serves `POST /v1/chat/completions` in the OpenAI format (streaming, tools, images), so any OpenAI SDK can call it with a Fantasmai model id. Each request holds credits for its longest possible reply, then is charged the tokens the provider reports.
- **Prompt moderation (done):** image and video prompts are checked by a chat model (`MODERATION_MODEL`, default the fast text model) before credits are held. If the check itself fails it allows the prompt and logs it (providers still filter on their side). Output moderation is still to do.

### 4.4 Data ownership: avoid lost writes
- **The canvas document is owned by the client** (upstream design: the page holds live state and the last save wins). It syncs as a record in the canvas manifest (§4.2).
- **Story, Shot, Take, Asset and Job records are owned by the server** and live as normalized Postgres rows. Background jobs finish while the user is editing. If those results were written into the canvas blob, the next client save would erase them.
- Canvas nodes **reference** asset and shot IDs. Clients apply job results the way upstream already does with task bindings.
- **Mobile does not edit canvas JSON in v1.** Its results go to the Library and the Story tables. On web, users can drag them into a canvas, and "Lay out story on canvas" builds groups and nodes from Story rows.
- Every asset stores `parent_asset_ids` (lineage). That is how a mobile "variation → animate → extend" chain can later appear as connected nodes on web.
- **Postgres (done):** the API keeps its data in Postgres (`DATABASE_URL`; required in production). Without it, development and tests run the same schema on PGlite, Postgres compiled to WebAssembly inside the API process (`apps/api/.data/pglite`, or in memory). Migrations are numbered SQL in `apps/api/src/db.ts`, applied at startup under an advisory lock. Several API servers can share one database: credit checks lock the user's row, a job is settled once, and the job runner claims due tasks with `FOR UPDATE SKIP LOCKED` and a 5-minute lease, so a task runs on one server, and another takes it over if that server dies. Every table has row-level security with no policies, so only the API (the owner) can read it, never Supabase's Data API. Tests run on PGlite, or on a real server with `TEST_DATABASE_URL` (a throwaway schema per test). Staging runs on Fly Managed Postgres (Developer plan, direct connection over Fly's private network). Still to do: a backup schedule and a production plan, and a pooled connection when the API runs on many instances.

### 4.5 Credits and payments
- An **append-only credit ledger** plus holds. Credits = provider cost × margin. **Show the estimate before every expensive action**; long-form needs an explicit confirmation sheet.
- **Web:** Stripe (subscription with monthly credits, plus top-up packs).
- **Credit packs (done):** account menu → Buy credits lists one-time packs (default 500 credits for $5, 2,200 for $20, 6,000 for $50; `CREDIT_PACKS`, one currency) and opens Stripe Checkout in the user's language. The API records a pending purchase first and adds its credits once, when Stripe's webhook or the user's return reports it paid (`/v1/billing/*`, `purchases` table, ledger reason `purchase`). Development without a Stripe key uses a mock that adds the credits without paying. Still to do: subscriptions, taking credits back on refunds and disputes (`charge.refunded`, `charge.dispute.created`; for now adjust by hand), tax (Stripe Tax), and a purchase history page. Stripe's Adaptive Pricing (local currencies) is a dashboard setting.
- **Referrals (done):** every user has an invite code and link (`/?invite=CODE`). A new account can redeem one code within 14 days of signing up and gets 100 credits at once; the inviter gets 200 when that account's first generation is charged (so throwaway accounts earn nothing), for up to 50 invites. Only an older account's code counts, so two new accounts can't invite each other. Amounts and limits are `REFERRAL_*` settings. Web: account menu → Invite friends, and invite links are applied after sign-in; mobile: Profile → Invite friends (share sheet). Once purchases exist, consider rewarding on the invitee's first purchase instead.
- **Mobile:** digital credits bought in the app generally have to use **Apple In-App Purchase or Google Play Billing**. RevenueCat unifies both with Stripe entitlements. Check the current store rules in your launch regions.

### 4.6 Storage and media
- R2 is a good default because video makes egress the main cost and R2 has no egress fees. Serve through a CDN.
- **R2 storage (done):** with the `S3_*` settings the API keeps files in R2 (or any S3-compatible bucket) instead of local disk. API responses link straight to the bucket with presigned links (signed as of the hour, so they're cacheable; valid at least 6 hours), and providers download reference images the same way (1 hour). Uploads still go through the API (it checks and measures images); web sync files are stored in the bucket but still served by the API (their ETags are ours). The bucket stays private and needs a CORS rule for the web's origins. Still to do: direct-to-bucket uploads for large mobile videos, a CDN/custom domain in front of the bucket, and removing files that nothing references any more.
- Store an original, a poster frame, a thumbnail, and for long renders an optional HLS rendition.
- Mobile uploads: resumable (tus or multipart), compressed on the device first.

### 4.7 Agent access: API and MCP (done Dec 2026)
Users automate video creation with their own agents (Claude, ChatGPT, Cursor, n8n, scripts). Fantasmai only makes the media; the agent plans the video, downloads the clips and does the editing and posting to TikTok, YouTube or Instagram with its own tools.
- **API keys:** account menu → Agents & API makes personal keys (`fm_` + 256 random bits; only a SHA-256 is stored, the secret is shown once). Each key has an optional credit cap: jobs, text requests and charges record the key (`api_key_id`), and a request that would take the key past its cap gets `API_KEY_LIMIT_REACHED`. A key reaches only the agent routes (generations, assets, models, credits, chat, `/mcp`); it can't manage keys, buy credits, redeem invites or touch sync.
- **MCP:** `POST /mcp`, stateless Streamable HTTP with JSON responses (`apps/api/src/mcp.ts`). Tools: `get_account`, `list_models`, `estimate_cost`, `upload_image`, `generate_image`, `generate_video`, `get_generation` (waits up to 50 s), `list_generations`, `cancel_generation`. The dialog shows setup for Claude Code, Claude Desktop (through `mcp-remote`), Cursor, ChatGPT (custom GPT Actions with `/v1/openapi.json`) and plain HTTP.
- **REST additions:** `Idempotency-Key` on `POST /v1/generations` (same key and request → the first job; different request → `IDEMPOTENCY_KEY_REUSED`), `?wait=` long-poll on `GET /v1/generations/:id`, and `POST /v1/assets` with `{url}` (downloaded with every resolved address checked against private ranges, 3 redirects, 20 MB, 20 s) or `{data}` (base64).
- **Output is single clips** (H3: 4–15 s). Agents join clips themselves for now; a server-side compose/render step can come with the FFmpeg worker (§5).
- **OAuth 2.1 (done Dec 2026):** MCP clients that support OAuth (claude.ai and ChatGPT connectors, the MCP Inspector, Claude Code) connect with just the MCP address. Supabase Auth's OAuth 2.1 server is the authorization server (dynamic client registration, PKCE, `authorization_code` + `refresh_token`); the API is only the resource server. A 401 carries `WWW-Authenticate: Bearer …, resource_metadata="<api>/.well-known/oauth-protected-resource/mcp"` (RFC 9728), whose document names Supabase Auth; the client registers itself, sends the user to Supabase, which sends them to the web app's consent screen (`/oauth/consent`, `apps/web/src/cloud/consent.tsx`): what the app may do, an optional credit cap, Allow/Deny. Tokens are ordinary Supabase access tokens with a `client_id` claim, so the API treats them like API keys: the same routes (`apiKeyMayUse`), and each (user, client) is a secret-less row in `api_keys` (`oauth_client_id`), made by the consent screen (`PUT /v1/oauth/apps/:clientId`, name and cap) or on first use, so jobs and charges carry it as `api_key_id` and its cap applies. Agents & API lists connected apps; Disconnect revokes the grant at Supabase and the row at the API, which from then on refuses tokens from grants made before (the grant time is in the token's `amr` and survives refreshes). Supabase has no custom scopes yet, so access is all-or-nothing (`scopes_supported: ["email"]`) and tokens' `aud` is `authenticated` for every client of the project.
- **Renders on the user's computer (built Dec 2026, not deployed):** a user can let their open web app make the videos agents put together from clips and stories (`render_video`, `render_story`, `render_story_animatic`, with `renderOn`). The video stays in that browser's Library, and the server steps in when no tab is open. The same setting copies the clips, images and speech agents make to that Library. See [AGENT_RENDER_PLAN.md](AGENT_RENDER_PLAN.md).
- **Everything by one sentence (approved 2026-12-27, being built):** skills, easy setup, one-sentence videos, remakes from a reference video, and assistants working in the open web app. See [AGENT_PLATFORM_PLAN.md](AGENT_PLATFORM_PLAN.md). Claude's directory rules out apps that generate media with AI; ChatGPT's is part 7 there.
- **Next:** per-key rate limits; usage history per key; a confidential OAuth client for custom GPT Actions.

---

## 5. Long-form video pipeline ("Story")

```
Idea ─► Script ─► Shot list ─► Cast & Style ─► Keyframes ─► Animatic ─► Clips ─► Assembly ─► Render
 LLM     LLM       LLM (JSON)   FLUX.2 sheets   FLUX.2       stills+TTS   H3 i2v   timeline    FFmpeg
                                (locked refs)   multi-ref    (cheap!)     per shot  + audio     worker
        [user edits] [user edits] [user approves] [approve/regen] [approve $$] [retake]  [edit]
```

**Data model** (lives in `packages/contracts`, shared by web, mobile and API):
```ts
Story     { id, projectId, format: 'long'|'short', aspect: '16:9'|'9:16'|'1:1',
            targetSec, logline, style: StyleBible, cast: Character[], scenes: Scene[] }
StyleBible{ preset, palette, lighting, lens, negative, refAssetIds[] }
Character { id, name, description, voiceId?, refAssetIds[] }      // FLUX.2 character sheet
Scene     { id, order, title, summary, shots: Shot[] }
Shot      { id, order, description, camera, durationSec, characterIds[],
            dialogue?, voiceover?, transition: 'cut'|'continue'|'crossfade',
            keyframe?: TakeRef, clip?: TakeRef, takes: Take[] }
Take      { id, kind: 'image'|'video'|'audio', assetId, modelId, prompt, seed?,
            status, credits, selected }
Timeline  { tracks: { video: ClipRef[], voice: AudioRef[], music?: AudioRef, captions: Cue[] } }
```

**How to get consistent visuals** (the biggest quality risk):
1. Make **character and location reference sheets** once. Feed them to **every** keyframe through FLUX.2 multi-reference (up to about 8–10 images, depending on the provider).
2. Build every clip **image→video from an approved keyframe**. Never use text→video for story shots.
3. For `transition: 'continue'` shots, use the **previous clip's last frame as the next first frame**. Use H3's first+last frame mode when both ends matter.
4. Write the style bible into every prompt through templates, not by hand.
5. Show "regenerate this shot" in one place, so users fix one shot instead of rerunning everything.

**Control cost:**
- **Animatic preview** first: keyframes plus TTS timed to shot durations. It costs about 1/20 of the video and catches story problems early.
- **Draft vs final:** 768p draft, then re-render only the approved shots at 2K.
- **Approval gate** with a total estimate ("96 shots · 9m40s · ≈ N credits") before clip generation starts.

**Audio:** H3 can generate synchronized audio for each clip. For long-form, also plan a **separate voiceover/dialogue track** (TTS, for example MiniMax speech or ElevenLabs) and a music bed, mixed in the render step so the sound stays consistent across clips.

**Render worker (FFmpeg):** normalize clips (fps, resolution, SAR) → join with transitions → mix voice, music and clip audio with ducking → burn in or attach subtitles (generate them from the script, or run speech-to-text) → loudness normalization → MP4 (H.264/AAC), plus a poster image. Consider **Remotion** later for template-heavy short-form graphics. Check its company-license terms first.

**Short-form** is the same pipeline with presets: 9:16, 3–8 shots, 15–60 s, auto captions, hook-first script template, export straight to share sheets.

---

## 6. Mobile app: simplifying the canvas

**Principle:** the canvas is a graph you edit by hand. Mobile hides the graph behind **actions on cards**. Each action ("Use as reference", "Animate", "Variation", "Extend") silently records a parent→child edge. You keep the canvas's power (lineage, branching, reuse) without dragging wires on a 6-inch screen.

**Navigation:** bottom tabs **Create · Projects · Library · Profile**.

### 6.1 Image Studio (image + prompt generation)
- A chat-style screen, modeled on upstream `pages/create`: results stream above a **composer**.
- Composer: prompt field · **✨ Enhance** (LLM rewrite) · **+ References** (camera, photos, Library; multiple references for FLUX.2) · chips for aspect, style preset, count, Fast/Quality.
- **Prompt tools:** image→prompt (pick a photo, the vision LLM writes an editable prompt), prompt library (reuse upstream's prompt-source JSON format), saved prompts.
- Result viewer (full screen, swipe between results): Variations · Edit · Use as reference · **Animate → video** · Upscale · Save · Share · Copy prompt.

### 6.2 Short Video
- **Quick Clip:** a prompt or photo makes one 5–15 s clip, vertical by default, with first/last frame as an option.
- **Short Story (15–60 s):** idea → the AI drafts 3–8 shots → vertical **swipe cards** (keyframe + one-line prompt) → "Generate all" → auto-assembled preview with captions and music → Export or Share.

### 6.3 Story (long-form): a 5-step stepper that saves progress
1. **Idea:** logline, genre, target length (1/3/5/10 min), aspect, style preset.
2. **Script:** AI draft, edit or regenerate by scene.
3. **Cast & Look:** character reference sheets; tap to regenerate; **lock** them.
4. **Storyboard:** a vertical list grouped by scene. Each shot card shows a keyframe thumbnail, a description and a duration. Bulk "Generate keyframes" → **Preview animatic** → "Generate clips" with a cost confirmation sheet.
5. **Edit & Export:** a simple horizontal clip strip (long-press drag to reorder, trim handles), switches for voiceover/music/captions → **Render on server** → push notification → save or share.

### 6.4 Mobile-specific rules
- All heavy work happens on the server. The app can be closed, and **push notifications** report finished jobs and renders.
- Never render long-form on the device. Preview with server-made proxies.
- Projects created on web appear in an **outline view** (groups → nodes as lists). A read-only Skia canvas viewer is Phase 5.
- App Store requirements for AI and user-generated-content apps: moderation, report and block, **in-app account deletion**, a EULA, an accurate age rating, and IAP for credits.

---

## 7. Tech stack (recommended)

| Layer | Choice | Why |
|---|---|---|
| Monorepo | Fork's pnpm workspace + Turborepo | Already the upstream setup |
| Web | infinite-canvas (Vite, React 19, Zustand, Tailwind, shadcn) | As you specified |
| Mobile | **Expo (React Native) + Expo Router**, EAS Build/Update, expo-video, expo-image, Reanimated + Gesture Handler, NativeWind, Zustand + TanStack Query | Shares TS types and `@infinite-canvas/shared` with web and API; same state libraries as web. Watch out: Metro with pnpm may need `node-linker=hoisted` or a Metro config for symlinks. |
| API | Node 22 + **Hono** or Fastify, zod contracts | Same language as the upstream server and shared schemas |
| DB / Auth | Postgres (Supabase or Neon) + Supabase Auth / Clerk / Better Auth | Email, Google, and **Sign in with Apple** (needed on iOS if you offer other social logins) |
| Jobs | **Inngest** or **Trigger.dev** | Durable steps, fan-out, waiting for approval or webhooks |
| Storage | Cloudflare R2 + CDN | No egress fees on video |
| Render | FFmpeg in a container job runner | Simple and cheap; Remotion is optional later |
| Payments | Stripe (web) + RevenueCat (IAP) | Store rules |
| Moderation | LLM/classifier on prompts + an image/video moderation API on outputs | Store approval and provider terms |
| Observability | Sentry, PostHog, OpenTelemetry; per-job cost dashboard | Cost visibility from day one |

---

## 8. Repo layout

```
fantasmai/                      # = fork of basketikun/infinite-canvas
  apps/
    web/                        # upstream web app + hosted build flag + login
    mobile/                     # NEW Expo app
    api/                        # NEW platform API
    worker/                     # NEW workflow functions + FFmpeg render image
    cli/ desktop/ docs/ proxy/  # upstream, untouched (or removed from the build)
  packages/
    workbench/                  # upstream + src/startup/cloud.ts + cloud adapters
    shared/                     # upstream canvas schema (used by mobile/api too)
    model-runtime/              # upstream (reference; hosted mode uses model-gateway)
    contracts/                  # NEW zod: API, Story/Shot/Take, catalog, credits
    model-gateway/              # NEW provider adapters (FLUX.2, H3, LLM, TTS), pricing
  plugins/
    storyboard/                 # NEW web Story view, "lay out on canvas" (built as apps/web/src/cloud/stories/)
    timeline/                   # NEW web assembly + render trigger (built as apps/web/src/cloud/stories/timeline.tsx)
```

---

## 9. Roadmap

### Current roadmap for video production

Build a studio for creators making social shorts, serialized dramas and commercial videos. Keep one-click production alongside a workflow where creators can direct individual shots. Support multiple providers, personal API keys, local rendering and Agent access throughout.

| Phase | What creators can do | Product references |
| --- | --- | --- |
| 1 · Intelligent Storyboard Studio | Preview a Short as stills, approve compositions, animate selected shots and export a mix of clips and stills. | [Jimeng intelligent preview](https://jimeng.jianying.com/tutorials/drama-studio/preview) and [Kling Canvas](https://lab.klingai.com/global/) |
| 2 · Character and asset library | Save characters, outfits, locations, products, styles and voices. Mention them by name across scenes and episodes. Compare takes and restore a previous version. | [Kling Elements and multi-shot controls](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/) and [Vidu reference to video](https://platform.vidu.com/docs/api-reference/video-models/vidu-q1/reference-to-video) |
| 3 · AI Director | Request changes to pacing, framing, setting, duration or budget in conversation. Review affected shots and generation costs. Respect locks. | [Kling multi-shot storyboards](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/), [Vidu Q3](https://platform.vidu.com/docs/api-reference/video-models/vidu-q3/reference-to-video) and [Jimeng Agent](https://jimeng.jianying.com/tutorials/agent-guide) |
| 4 · Commercial templates | Start with product ads, faceless videos and short dramas. Add news, animation, explainers, real estate and virtual presenters. Make scripts, framing, style, narration and export settings editable. | [Kling commercial workflows](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-officially-launches-next-generation-kling-40-raising/), [Vidu Drama Ads](https://platform.vidu.com/docs/api-reference/solutions/advertising/drama-ads) and [CapCut script to video](https://www.capcut.com/tools/script-to-video-maker) |
| 5 · Editing and distribution | Edit picture, voice, subtitles and music on a shared timeline. Add lip sync, sound effects, clip extensions, selective edits and dubbing. Export multiple aspect ratios, produce batches and publish to social platforms. | [Kling shot controls](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/) and [Vidu scene timing](https://platform.vidu.com/vidu-stream/doc/vidu-s2-editing/async/introduction) |

#### Phase 1 delivery order

**In progress.** Web Shorts now has still generation, approval, camera directions, selective animation, estimates, local storyboard playback and character references. These await [manual acceptance](apps/docs/content/docs/progress/pending-test.mdx). Reconciliation of estimates against actual charges remains open.

**Character continuity.** Following [Kling's multi-image workflow](https://ir.kuaishou.com/news-releases/news-release-details/kuaishou-kling-ai-unveils-multi-image-reference-feature-further/) and [Vidu's named subjects](https://platform.vidu.com/docs/api-reference/video-models/vidu-q3/reference-to-video), creators can save multiple views and a description for each character in a Short. Choose the cast per shot, or set a project default and make exceptions. Still generation and direct video generation receive ordered references. Animation uses the approved first frame. Character edits apply to future generations. Cross-project reuse belongs to Phase 2.

1. Start in Web Shorts with a topic, a news item or a pasted script. Keep the existing one-click path. Give creators a separate way to generate missing storyboard images without starting video, speech or export jobs.
2. Show each shot's keyframe, description, narration or dialogue, duration and cost. Let creators replace or regenerate a still, approve and lock it, then use it as the first frame on a compatible model. Preserve the approved still if animation fails. Reuse the Stories first-frame flow and existing MCP tools.
3. Make costs clear at each decision. Distinguish a topic-only estimate from a priced shot list. Recalculate after drafting and before generating paid media. Exclude completed work and show when pricing is unavailable.
4. Add camera direction, per-shot character references and timed storyboard playback. Let creators animate approved selections together, then review voice, captions, music and the final cut.

**Acceptance scenario.** Draft three shots, replace the second still, approve and animate only that shot, then export the mixed sequence. Reopening the project should preserve the choices. Retrying an interrupted operation should leave finished shots intact. Check both hosted and own-key modes.

#### Phase 2 · Reusable references and shot versions

**Implemented in Web Shorts, awaiting [manual acceptance](apps/docs/content/docs/progress/pending-test.mdx).**

Web Shorts has a shared library for characters, outfits, locations, products and styles. [Kling's multi-image references](https://ir.kuaishou.com/news-releases/news-release-details/kuaishou-kling-ai-unveils-multi-image-reference-feature-further/) and [Vidu's subject library](https://platform.vidu.com/docs/api-reference/task-management/subjects) inform the design. Save named groups of existing Assets in this browser. Adding a saved entry to another Short creates an independent draft with shot assignments cleared. Editing a project leaves the saved entry unchanged until the creator explicitly replaces it. Removing a library entry preserves project copies and underlying files.

**Voice profiles.** Inspired by [Kling's character and voice binding](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/), save a speech preset and language under a name in this browser. Choose a project narrator, bind a profile to a character or pick a speaker for a single shot. Each line has one speaker. Hosted speech receives the language, while own-key speech uses the mapped preset and the text. Restoring a take pins its recorded voice settings to that shot. This workflow uses preset voices and does not clone voices.

**Character sheets.** Start with a description, reference photos or both. Review the generation cost, then generate a three-view sheet with the current image model. The result stays in Assets. Add it to the character after reviewing it, then save the updated profile to the shared library if desired.

**Named references.** Following [Vidu's subject mentions](https://platform.vidu.com/docs/api-reference/video-models/vidu-q3/reference-to-video), type `@` in a shot prompt or a manual script’s visual line. Filter by name or type, such as `@Character`, `@Location` or `@Product`. For example, `[@Mina] opens [@Blue Bottle] at [@West Pier]` attaches those project references to the next still or direct video generation. Repeated images count once. Removing the mention restores manual selection. Renaming a reference updates mentions, while removing it leaves the name as plain text. Approved animations keep their first frame. Visual mentions leave the speaker and narration unchanged.

**Shot history.** Compare the current take with a previous image, clip or voice line. Selecting a saved visual restores its file, duration and motion without rewriting the script. A locked frame only accepts its own animations. A voice take with different narration requires confirmation before replacing the caption. Versions reference files in Assets and stay with their shot. Deleting a shot or replacing the script removes that shot's history.

#### Phase 3 · AI Director

**In progress.** Open AI Director on an existing Web Shorts storyboard in AI image or video mode. Choose unlocked shots and describe the change. Try “Move the opening to a rainy station, start wide and cut to a close-up.” Follow up with “Use a still for the establishing shot to save credits.” Follow-up requests use the conversation while the panel is open. Closing the panel discards unapplied proposals.

**Narration and voices.** Inspired by [Kling’s dialogue controls](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/) and [Vidu’s voice selection](https://platform.vidu.com/docs/api-reference/video-models/vidu-q3/reference-to-video), ask the Director to shorten a line, change its language, switch to a character with a voice profile or restore the narrator. One speaker reads each shot. The text model receives storyboard text, reference names and voice choices. A rewritten line also changes its subtitle. With voiceover off, only the subtitle changes.

**Budget and review.** Enter a target for remaining hosted credits before requesting or revising a proposal. Compare the original and selected estimates for unfinished visuals, narration and one export across all shots. The target guides suggestions and does not enforce a spending limit. Text requests are charged separately. Final timing and charges can differ after generation. Own-key mode shows provider billing guidance. Review each edit before saving. Locked shots stay fixed, narration edits keep existing visuals and old takes remain available. A separate action generates only the selected changes that need new media.

**Acceptance scenario.** Lock the middle of three shots. Reframe the opening, shorten the ending narration and assign a character to read it. Revise the request and deselect one change. Check that prices and timing follow the selection, apply, reopen and restore a previous take. Repeat with hosted and own-key models.

#### Phase 4 · Commercial templates

**Eight formats implemented in Web Shorts, awaiting [manual acceptance](apps/docs/content/docs/progress/pending-test.mdx).** Open Templates, choose a format and aspect ratio, then edit the shots and narration in the current Short’s content language. The preview uses the selected models for timing and hosted credit estimates. Creating a draft opens a separate project without generating media or changing the source.

| Template | Starting storyboard | Customization |
| --- | --- | --- |
| Product ad | Product reveal, detail in use and a static closing offer, targeting 15 seconds | Describe the product or pick a product reference. Write the offer and call to action. |
| Faceless video | Five narrated stills with slow zooms, targeting 30 seconds | Replace the desk reset example with another step-by-step story. The default prompts keep people out of frame. |
| Short drama | Five alternating shots ending on a cliffhanger, targeting 30 seconds | Describe two leads or assign project or library characters. Characters with voice profiles use them. Other roles use distinct speech presets. |
| News brief | Headline, source, context, impact and outlook | Replace the fictional library bulletin with verified reporting and clearly identify illustrative footage. |
| Animation | A five-shot chase following a clockwork fox | Describe an original character or choose a character reference for all five shots. The narrator is independent. |
| Explainer | Four landscape illustrations and a moving demonstration | Adapt the flipbook lesson to introduce a question, show the steps, demonstrate the result and suggest an experiment. |
| Real estate | Landscape walkthrough from entrance to courtyard | Choose a location reference or describe the property. Check each room against the actual listing and replace illustrative shots with photos as needed. |
| Virtual presenter | Three host shots alternate with two inserts | Describe the host or choose a character. A bound voice continues over inserts without attaching the host’s image. Speech is generated separately without lip sync. |

The five additional formats target 30 seconds each. [Kling’s storyboard controls](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/) informed the per-shot framing and [Vidu’s subject references](https://platform.vidu.com/docs/api-reference/video-models/vidu-q3/reference-to-video) informed how subjects carry across camera angles. Choose a preset or saved voice for narrated formats. After creation, use the storyboard and AI Director to refine prompts, pacing and voices. Adjust style, resolution, music and subtitles in Shorts before generating.

#### Phase 5 · Multitrack editing and distribution

**Implemented in Web Shorts, awaiting [manual acceptance](apps/docs/content/docs/progress/pending-test.mdx).** With a visual on every shot, open **Timeline** on the storyboard. The editor combines per-shot pacing inspired by Kling with time-based scene selection inspired by Vidu. Editing uses the existing Stories preview and render pipeline and requires no provider call.

| Track | First release |
| --- | --- |
| Video | Scrub, zoom, move shots, trim a video take, adjust still duration and motion, and set a cut or crossfade into each shot. |
| Voice | Review recorded lines, check for narration longer than its clip and mute individual lines. Muted lines skip automatic speech generation. |
| Captions | Follow narration or override the displayed text per shot. Clear an override to hide the subtitle or restore the link to narration. |
| Music | Choose a track in Settings, then set its starting position, volume and ducking while previewing the mix. |
| Effects | Add audio from Assets at the playhead. Layer sounds, move them independently and adjust each gain. |

Voice and captions follow each shot until dragged or given a timeline start. Detached narration can cross cuts. Set subtitle duration independently or restore shot timing. The music’s timeline position is independent of its source offset. Audio and captions end with the picture. These controls build on [Kling’s use of action sounds and ambience](https://ir.kuaishou.com/news-releases/news-release-details/kuaishou-technology-announces-fourth-quarter-and-full-year-2025/).

Left and right arrow keys step through playback in tenths of a second outside text and range inputs. Undo and redo stay within the open edit session. Save applies the cut to the storyboard, estimates and future exports. Cancel discards the draft. Preview approximates dissolves, caption styling and audio mixing.

**Clip tools.** Open a video shot on the Web Shorts storyboard. Both tools save results to Assets for review. Closing without applying leaves the storyboard unchanged.

- **Lip sync** follows [Vidu’s audio-driven workflow](https://docs.platform.vidu.com/334415683e0). Generate a voice line first. In own-key mode choose a channel configured with the Vidu video script. It shares the original video and narration through public URLs, using configured object storage for local files. Applying the result adds a take, clears its trim and aligns narration to its start. The source remains in take history.
- **Extend clip** follows [Vidu’s continuation workflow](https://s.vidu.com/tools/ai-video-extender). Describe the next action and choose a duration. The selected hosted or own-key animation model receives the frame at the edited out point. The continuation is inserted after the source as a separate shot with a cut. Motion continuity depends on the model.
- **Multilingual dubbing** keeps existing shots, timing and character-voice bindings (informed by [Kling’s character and voice binding](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/) and [Vidu’s voice localization](https://www.vidu.com/tools/ai-lip-sync)). Translate narration and subtitles with the active text model or edit lines manually, review speech credit estimates, then save as a separate dubbed copy or replace in place while keeping prior voice takes in history.
- **Selective editing** follows [Kling’s Multi-Elements workflow](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/) and [Vidu’s AI video editor](https://www.vidu.com/tools/ai-video-editor). On any unlocked image or video shot, extract a frame (scrubbing video time inside the edited trim), optionally drag a region box, choose swap/add/remove/restyle, attach project reference elements and review before/after edits before applying or re-animating video shots.
- **Multi-aspect-ratio exports** follow [Vidu’s multi-aspect outputs](https://www.vidu.com/tools/ai-video-editor) and [Kling’s social framing controls](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/). Export the same timeline in `9:16`, `16:9` and `1:1` with either `fill` (center-crop) or `fit` (letterbox) framing across browser rendering, server FFmpeg and MCP `render_video`, then preview and download each ratio independently.
- **Batch production & publishing** follows [Kling’s commercial workflows](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-officially-launches-next-generation-kling-40-raising/) and [Vidu Drama Ads](https://platform.vidu.com/docs/api-reference/solutions/advertising/drama-ads) batch campaigns. Run multiple Shorts sequentially to finish and render or export aspect ratios with combined upfront cost estimates, draft platform-specific social copy with AI or edit it manually, export SRT subtitles, share natively where supported, open platform upload studios, and package selected renders with copy and manifests into a `.zip` publish bundle.

Next, validate timing, framing, and publishing bundles with creators during manual acceptance.

**Workspace direction.** Home for discovery, trends and recent work, Create for individual assets, Shorts for automated production, AI Film Studio for advanced Stories and timelines, Canvas for freeform work, Assets for reusable media and identities, and AI Agent for conversational direction. Introduce navigation changes as the workflows mature.

Continue provider reliability, staging verification, billing reconciliation and mobile acceptance in parallel. Track implementation in [TODO](apps/docs/content/docs/progress/todo.mdx) and [manual acceptance](apps/docs/content/docs/progress/pending-test.mdx).

### Original platform delivery plan

Rough estimates for 2–3 engineers plus a part-time designer. Phase 2 can overlap Phase 1 once the API contracts are stable.

### Phase 0: Foundations and spikes (≈2 weeks)
- Fork, run web locally, read the adapter code and `startup/local`.
- **Spikes**, each with a written result:
  1. FLUX.2 and H3 end to end: measure latency, failure rate, and real cost per second and per image.
  2. **Consistency test:** 6–10 shots with the same character (multi-reference keyframes → H3 image→video). This is the go/no-go check for long-form quality.
  3. Join 10 clips with FFmpeg, adding crossfades, voiceover and subtitles.
  4. An Expo app that imports `@infinite-canvas/shared` under Metro in the monorepo.
- Decide: aggregator vs direct, auth vendor, job engine, target market and language (§12).
- **Exit:** spike reports, cost sheet, chosen vendors.

### Phase 1: Platform + hosted web (≈5–6 weeks)
- API: auth, projects/canvas JSON, assets with R2 signed download (done; signed upload later), Postgres (done), model catalog, credits ledger with holds, generation jobs, webhooks/polling, SSE.
- Gateway adapters: FLUX.2 (t2i, multi-reference edit), H3 (t2v, i2v first / first+last, ref2v), LLM (enhance, image→prompt).
- Web: login and Cloud sync (§4.2, done), image/video models through the gateway with credits (done), plugin installs off (done), credit balance and estimate UI with Stop refunds (done), text models through the gateway (done), own keys and the call-script editor hidden (done), prompt moderation (done), Stripe credit packs (done; subscriptions later).
- Staging on Fly.io (live since Dec 2026): the API (one always-on machine; it runs the job runner) and the static web app, on Fly Managed Postgres and a Tigris bucket, with a Supabase project for sign-in only (email codes through Resend SMTP). Steps and secrets: `deploy/fly/README.md`. Providers there: Compshare (H3 video and H3 image), OpenRouter (text), Stripe sandbox with Managed Payments.
- **Exit:** a signed-in user creates canvases, generates images and clips on *your* keys, sees credits charged and refunded, and finds their work on another device. **Met on staging (Dec 7, 2026):** H3 image and video through Compshare, OpenRouter text, refunds on failure and on cancel, a Stripe test purchase confirmed by webhook, and sync to a phone.

### Phase 2: Mobile MVP for image and short video (≈5–6 weeks)
- Auth, Home/Create, **Image Studio** with prompt tools, **Quick Clip**, **Short Story (15–60 s)** with server render, Library, push notifications, save/share, RevenueCat IAP, account deletion, report content.
- Render worker v1 (join + captions + music): done (`POST /v1/renders`, MCP `render_video`, music via audio uploads).
- Short Story v1: done on mobile (AI-drafted shots via `POST /v1/shorts/draft`, an editable shot board, Generate all with retakes, render with captions and music). The phone runs the steps; a server-side story that renders by itself comes with push notifications.
- Account deletion: done. Profile → Delete account (mobile) and account menu → Delete account (web) call `DELETE /v1/me` (a signed-in session only, never an API key). Open jobs are stopped; files, synced work, credits, keys and invite codes are deleted, and so is the Supabase sign-in (`SUPABASE_SECRET_KEY`). The user row stays as a tombstone with a hash of the email, so a new account with the same address gets no second signup grant. Paid purchase records are kept for accounting.
- Report content: done. A Report action on generated media in the mobile Library sends `POST /v1/reports` (eight reasons plus optional details). Reports go to `content_reports` with the asset's prompt and model, and are logged. Still to do: a review screen for reports, blocking other users (once there is shared or public content), and reports from the web.
- Push notifications: done for finished jobs. A video or Short Story render started on the phone asks the API to notify (`notify: true`); when it finishes or fails, each of the user's phones gets a notification through Expo's push service in that phone's language, and tapping it opens the result. Profile → Notifications shows whether it's on. Needs the app's EAS project (`eas init`) and, for real phones, a development or store build (Expo Go on Android has no push). Still to do: a server-run Short Story that renders by itself while the app is closed, and checking Expo's push receipts (only send-time errors are handled now).
- In-app purchases: done in code, needs the store setup. Profile → Buy credits (and a link wherever credits run short) sells the web's packs as consumable products `credits_<credits>` through RevenueCat (`react-native-purchases` 11, CocoaPods; 12 needs Swift Package Manager, a preview in Expo SDK 58). The API credits a purchase only from RevenueCat's HMAC-signed webhook (`POST /v1/billing/store/webhook`), once per store transaction, and takes the credits back on a refund; the app waits for it at `GET /v1/billing/purchases`. Sandbox purchases count (App Review buys in the sandbox) unless `STORE_SANDBOX=refuse`. Expo Go and the web can't buy from a store, so development uses the API's mock. Still to do: App Store Connect / Play Console products and a RevenueCat project, then a test purchase in a development build; handling a reversed refund (logged for now).
- Release prep: done in the repo, needs the accounts. EAS build profiles (`apps/mobile/eas.json`: development, simulator, preview, production, all on staging), `expo-dev-client`, the splash screen, an interim icon, the iOS privacy manifest and export-compliance flag, no unused permissions (photo reading, camera, Android overlay). Privacy policy and terms in four languages as app screens and API pages (`/legal/privacy`, `/legal/terms`), linked from sign-in on both platforms, Profile and the web account menu. A one-time consent before prompts and references go to third-party AI (App Store guideline 5.1.2(i)), an "AI-generated" badge on generated media and an AI tag in rendered videos' metadata. The owner's checklist (Expo, Apple, Google, Firebase for Android push, store forms) is `apps/mobile/RELEASE.md`. Still to do: final icon, counsel review of the legal text and the real contact address. App Review sign-in: done; the reviewers' address (`EXPO_PUBLIC_REVIEW_EMAIL`) signs in with a password, set up with `pnpm --filter @fantasmai/api review-account`, which also tops up its credits. Deleting single items: done; `DELETE /v1/assets/:id`, Library item → Delete on mobile and MCP `delete_asset` (keys only for files they made), refused while an unfinished job uses the file; the privacy policy says so.
- **Exit:** TestFlight / Play internal testing; a short-form video goes from idea to shared file on a phone in under 10 minutes.

### Phase 3: Long-form Story pipeline (≈6–8 weeks)
- Story data model and API; LLM script → shot list; Cast & Style sheets; keyframes with multiple references; **animatic preview**; batch clip generation with an approval gate and throttling; last-frame chaining; retakes; TTS voiceover; render worker v2 (audio ducking, loudness, subtitles, 2K finals).
- Web: Storyboard and Timeline plugins, plus "lay out story on canvas".
- Mobile: the 5-step Story flow.
- Story data model and API: done (first slice). Stories, scenes and shots are server rows (`stories`, `story_scenes`, `story_shots`; style and cast are JSONB on the story); every change names the story's version (stale → `STORY_CHANGED`). `text-quality` drafts the outline (logline, cast with looks, scenes with lengths) and then each scene's shots (description, camera, length snapped to the video model, cast ids, dialogue, voiceover, transition), with moderation on the input and the draft; the client can save an edited script, keeping ids. Text is written in the story's content language; keyframe and clip prompts are built from it in the next slice. Session only for now (not for API keys). Cast & Style sheets: done. The style bible (preset, palette, lighting, style images) and each character's and background's look feed a reference-sheet prompt; each run is a take (`story_takes`, keyed by target kind and id so shots can use it next), picked takes become the target's reference images, and a locked target keeps its look. Keyframes: done. Each shot's keyframe is an image take (target `shot`) drawn from the shot's description and camera, its scene's place, the reference images of its characters and background (round-robin, first image of each first) and the style, in the story's aspect on the same multi-reference model as the sheets; the shot's keyframe is the one the user picked (`keyframe_asset_id`), else the newest finished take. The phone's Idea, Script, Cast & Look and Storyboard steps are on top; the Storyboard makes the missing keyframes a few at a time behind a cost confirmation. TTS voiceover and the animatic preview: done. Text-to-speech is a model kind of its own (MiniMax T2A as a preset); each shot's voiceover and dialogue is read in the story's voice as an audio take, and the animatic is a render of the keyframes as slowly zooming stills held for their shots, with the voice lines over them and captions, played on the phone and saved to the Library. Clips from keyframes and the story render: done. Each shot's keyframe is animated as a video take (the first frame, the shot's description and camera, its length snapped to the clip model, no audio); the shot uses its picked clip, else the newest made from its current keyframe. The phone's fifth step makes the missing clips a few at a time behind a confirmation that names their total price, plays and picks takes per shot, and renders the story: each shot's clip (or its held keyframe while it has none) with its voice line and captions, saved to the Library. Finishing: done. `continue` shots start from the last frame of the clip before them, `crossfade` shots dissolve in, a story's music plays under it ducked beneath the voice lines, every render is levelled to -16 LUFS, the final can be 1080p, and the render card shows what the story has cost so far and per finished minute. Storyboard on the web: done. In cloud mode the workbench has a Stories page (a built-in page in `apps/web/src/cloud/stories/` rather than a plugin) that lists the user's stories and opens one's Storyboard: every shot's keyframe, voice line and clip with their takes to pick, "Make missing keyframes / lines / clips" behind a price confirmation (started a few at a time while the page is open), the animatic, and the render with music, quality and the cost line. "Lay out on canvas" copies the keyframes, clips and render into the browser's storage and builds a new canvas with a group per scene, linked to the story (`projectId`). Writing the script and cast stays on the phone for now. Timeline on the web: done. A story's second view lays it out as the render will play it (one `storyTimeline` in contracts, which the animatic and render plans are now built from) in video, voice, caption and music tracks under a preview that plays the cut in the browser for free; a shot's clip can be trimmed (kept for that clip), its transition changed and the shot left out, captions turned off and the music made quieter, and the render follows. Next: a 3–5 minute story end to end to measure the real cost per finished minute.
- **Exit:** a 3–5 minute story with consistent characters, rendered and exported from either platform; cost per finished minute measured.

### Phase 4: Launch hardening (≈3–4 weeks)
- Output moderation, abuse limits, store review prep, AI-content labeling, privacy policy and terms, analytics funnels, cost alerts, load test of fan-out, landing page and pricing page.

### Phase 5: Later
- Read-only (then light-edit) canvas on mobile (Skia); templates marketplace; collaboration; caching and reusing shots; **self-hosting open-weight models** once volume justifies GPUs (one source describes H3 as open-weight; check this).

---

## 10. Cost model (rough, from public third-party prices, Dec 2026)

| Item | Approximate provider cost |
|---|---|
| MiniMax H3 video | about $0.08–0.09/s at 768P, about $0.13–0.15/s at 2K (resellers differ; Alibaba lists CNY 0.50/s at 768P and CNY 0.80/s at 2K) |
| FLUX.2 image | Priced per megapixel, about $0.03–0.07/MP depending on tier and host |
| LLM (script, shots, prompts) | Very small compared with video |

- **30 s short:** about $2.40–4.50 per full pass of video, plus about 6 keyframes.
- **10 min long-form:** about 600 s, so **$48–90 per full video pass**, plus about 100 keyframes ($3–7). With realistic retakes (1.5–3×), plan on **$75–270 per finished 10 minutes**. That is why the animatic, draft resolution and per-shot approval are product requirements, not polish.
- Set credit prices from these numbers with margin. Hold credits before submitting a job and settle after it finishes.

---

## 11. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Characters and scenes look different from shot to shot | Reference sheets + multi-reference keyframes + image→video only + last-frame chaining + per-shot retake. Validate in the Phase 0 spike before committing to long-form. |
| Runaway cost or abuse | Credit holds, estimates, approval gates, per-user concurrency and daily caps, moderation, Fast/Quality tiers |
| Provider changes (price, rate limits, deprecations, content rules) | Gateway abstraction, catalog fallbacks, aggregator plus direct, nightly smoke tests per model |
| Upstream churn (no data-compatibility promise, very active) | Pinned fork, scheduled merges, keep changes in new packages and plugins, your own schema version |
| Unsandboxed call scripts (`new Function`) | Hosted mode runs only reviewed adapters; no user scripts or plugin uploads on the server or in the hosted web build |
| Lost writes between background jobs and the client-owned canvas | Story, Shot, Take and Asset are owned by the server; the canvas only references IDs (§4.4) |
| Long waits (minutes per clip) | Run in the background with push and SSE, fan out in parallel with throttling, show progress per shot |
| App Store rejection | Moderation, report/block, account deletion, IAP, EULA, age rating, from Phase 2 on |
| Legal: likeness, copyright, AI labeling (for example EU AI Act transparency rules), privacy for uploaded photos | Rules against real-person likeness, AI-generated labels or metadata, data processing agreements with providers, review by counsel before launch |

---

## 12. Open decisions (needed before Phase 1)

1. **Target market and language:** mainland China, global, or both. This affects providers (MiniMax domestic vs international endpoints), payments, i18n effort (the upstream UI is Chinese-only), and regulation.
2. **Business model:** subscription with monthly credits, pay-as-you-go packs, or both. Is BYOK ever allowed (for example a "Pro: bring your key" tier on web)?
3. **Aggregator vs direct** model contracts at launch.
4. **Which comes first:** short-form (faster to value, cheaper) or long-form (stronger differentiation, higher risk). This plan puts short-form first and long-form in Phase 3.
5. **Branding and credit** for upstream infinite-canvas in the hosted product.

---

### Sources
- infinite-canvas repo, README, AGENTS.md, docs (architecture, license): https://github.com/basketikun/infinite-canvas
- MiniMax H3: Alibaba Model Studio https://help.aliyun.com/en/model-studio/minimax-h3 · Vercel AI Gateway https://vercel.com/ai-gateway/models/minimax-h3 · Atlas Cloud pricing guide https://www.atlascloud.ai/blog/guides/minimax-h3-api-pricing · MindStudio https://www.mindstudio.ai/models/minimax-h3 · getimg https://getimg.ai/developers/minimax-h3
- FLUX.2: BFL docs https://docs.bfl.ai/flux_2/flux2_overview · BFL announcement https://bfl.ai/blog/flux-2 · fal https://fal.ai/flux-2 · Together AI https://www.together.ai/blog/flux-2-multi-reference-image-generation-now-available-on-together-ai
