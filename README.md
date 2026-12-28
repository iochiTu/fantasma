# Fantasmai

AI creative studio for **images**, **short-form videos**, and **long-form multi-shot stories** across **Web** (infinite canvas + storyboard/timeline) and **Mobile** (guided Expo React Native studio), backed by a hosted TypeScript platform API, multi-provider model gateway, and staff admin portal.

Built on a fork of [infinite-canvas](https://github.com/basketikun/infinite-canvas) (MIT). See [PLAN.md](PLAN.md) for product architecture and [CLAUDE.md](CLAUDE.md) for detailed developer reference.

## Monorepo Architecture

### Fantasmai Platform & Clients
- `apps/api` — Hono + Node 22 platform API: Supabase Auth + OAuth 2.1, Postgres (or embedded PGlite in dev), append-only credit ledger, Stripe & RevenueCat billing, S3/R2 presigned media storage, job runner, FFmpeg render pipeline, Story API, and stateless Streamable HTTP MCP (`/mcp`, including short-video and vertical drama creation/drafting tools for Codex, Claude, ChatGPT, Gemini, Grok and Muse).
- `apps/web` — Hosted Web app (Vite + React 19 + Tailwind) combining a video-first Home, Shorts Studio (default 3-step Easy Mode for non-technical TikTok/Reels/短剧 creators + 1-click Pro Studio toggle), Stories & Timeline, and the infinite-canvas workbench (`apps/web/src/cloud/`).
- `apps/mobile` — Expo (React Native + Expo Router) iOS/Android app with video-first Create + quick templates, Quick Clip, 3-step Short Story, 5-step Long-form Story, Image Studio, Library, Push Notifications, and RevenueCat in-app purchases.
- `agent-plugins/fantasmai` — one plugin for Claude, Codex, ChatGPT, Antigravity and Gemini CLI: eight skills with examples for shorts, stories, remakes, clips, edits, ads and mood boards. `pnpm agents:pack` packs it with the local agent (also as `Fantasmai.mcpb` for Claude Desktop, and its skills as one skill for the Gemini app).
- `apps/agent-evals` — twelve everyday requests given to a real assistant, scored on what it made (`pnpm agents:eval`).
- `apps/admin` — Staff operations portal (Vite + React 19) for usage/token analytics, user management, credit adjustments, job/text logs, audit trails, and content report moderation.
- `packages/contracts` — Shared Zod schemas and pure domain logic (generations, stories, timelines, renders, billing, safety, admin) shared across Web, Mobile, Admin, and API.
- `packages/model-gateway` — Typed server-side provider protocol adapters (`bfl`, `minimax-v2`, `compshare-image`, `openai-image`, `fal`, `minimax-speech`, `openai-speech`, OpenAI-compatible chat).
- `packages/i18n` — Shared 4-locale (`en`, `es`, `pt-BR`, `zh-CN`) i18next catalogs and `Intl` formatting helpers.
- `deploy/fly` — Fly.io Dockerfiles, security headers, and deployment configs for API, Web, and Admin.

### Upstream Workbench & Local Tools
- `packages/workbench`, `packages/shared`, `packages/plugin-sdk`, `packages/model-runtime`, `packages/server` — Shared canvas workbench, pure canvas schema, Plugin API v3, and local BYOK runtime.
- `apps/cli`, `apps/desktop`, `apps/docs`, `apps/proxy`, `plugins/*` — Upstream CLI, Electron desktop wrapper, docs site, and workbench plugins.

## Quick Start

Requires **Node.js 22+** and **pnpm** (`corepack enable`).

```bash
pnpm install --frozen-lockfile
```

### Run Platform API (dev mode, embedded PGlite + mock providers)
```bash
pnpm --filter @fantasmai/api dev
# Listening on http://localhost:8787
```

### Run Web App
```bash
pnpm dev:web
```

### Run Admin Portal
```bash
pnpm --filter @fantasmai/admin dev
# Listening on http://localhost:3200
```

### Run Mobile App (Expo)
```bash
pnpm --filter @fantasmai/mobile start
```

### Tests, Typechecks & i18n
```bash
pnpm --filter @fantasmai/contracts test
pnpm --filter @fantasmai/i18n test
pnpm --filter @fantasmai/model-gateway test
pnpm --filter @fantasmai/api test
pnpm --filter @infinite-canvas/web test
pnpm --filter @fantasmai/mobile test
pnpm i18n:check
```

## Deployment

Staging and production deployments on Fly.io (API + Fly Managed Postgres + Tigris/R2 + Supabase Auth + Web + Admin) are documented in [deploy/fly/README.md](deploy/fly/README.md). Mobile TestFlight / Google Play release instructions are in [apps/mobile/RELEASE.md](apps/mobile/RELEASE.md).

## License & Attribution

Licensed under the [MIT License](LICENSE). Built on upstream [infinite-canvas](https://github.com/basketikun/infinite-canvas) by basketikun.
