# Fantasmai

AI creation app (images, short video, long-form "Story" video) built on a fork of
[infinite-canvas](https://github.com/basketikun/infinite-canvas). The product plan is in `PLAN.md`.
`AGENTS.md` holds upstream's rules (in Chinese) and still applies; the rules below take precedence where they conflict.

## Layout
- Upstream (keep diffs small so `git merge upstream/main` stays easy): `apps/web`, `apps/cli`, `apps/desktop`,
  `packages/workbench`, `packages/shared`, `packages/model-runtime`, `packages/server`, `plugins/*`.
- Fantasmai: `packages/i18n`, `packages/contracts`, `packages/model-gateway`, `apps/api`, `apps/mobile`. Prefer adding new
  folders, plugins and adapters over editing upstream files.

## Multilingual from day one
- Every user-facing string goes through `@fantasmai/i18n`. English (`en`) is the source language;
  every other locale (`zh-CN` today) must have the same keys. `pnpm --filter @fantasmai/i18n test` enforces it.
- Namespaces: `common`, `errors` (API error codes), `story` (shared pipeline terms), `workbench` (web), `mobile`.
- Web: `useTranslation(["workbench", "common"])` in components; outside React use `t` from
  `@workbench/lib/i18n`, called when the text is shown (never at module load).
- Mobile: `useTranslation(["mobile", "common"])`; the instance lives in `apps/mobile/src/i18n.ts`.
- API: return an error `code` plus a message localized from `errors:<code>` using the request's locale;
  clients may re-translate the code.
- No new hard-coded CJK text in UI code: `pnpm i18n:check` compares against `scripts/i18n-baseline.json`.
  After translating upstream files, run `pnpm i18n:report` and lower the ceiling with
  `node scripts/i18n-report.mjs --write-baseline`.
- Format numbers, dates and durations with the helpers in `@fantasmai/i18n` (Intl based), not by hand.

## Commands
- Install: `pnpm install` (pnpm switches itself to the version in `packageManager`).
- Web dev: the "web" entry in `.claude/launch.json` (Vite on port 3100; port 3000 is taken locally).
- API dev: `pnpm --filter @fantasmai/api dev` (port 8787). Settings come from `apps/api/.env` (see `.env.example`);
  data lives in `apps/api/.data` (SQLite + files). Without `BFL_API_KEY` image models use a local mock
  (prompts with `mock:moderated` / `mock:fail` / `mock:reject` exercise failures); without `MINIMAX_API_KEY` video is off.
  Sign-in is a dev stub (`Authorization: Bearer dev_<id>`), so the API refuses to start with `NODE_ENV=production`.
- Mobile: `pnpm --filter @fantasmai/mobile start`. It finds the API on the dev machine at port 8787, or `EXPO_PUBLIC_API_URL`.
- Tests: `pnpm test` (runs every package's `test`). Type check a package with `npx tsc --noEmit -p <dir>`.
  `packages/workbench` already has upstream type errors; only make sure you add no new ones.
