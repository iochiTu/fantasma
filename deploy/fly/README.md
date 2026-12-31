# Staging on Fly.io

| Piece | Where | Notes |
|---|---|---|
| API and job runner | Fly app `fantasmai-api-staging` ([api.toml](api.toml)) | One machine, always on (jobs run between requests). |
| Web app | Fly app `fantasmai-web-staging` ([web.toml](web.toml)) | Static files (nginx); stops when idle. |
| Admin portal | Fly app `fantasmai-admin-staging` ([admin.toml](admin.toml)) | `apps/admin`, static files (nginx); stops when idle. Staff only: see step 6. |
| Database | Fly Managed Postgres `fantasmai-db` (iad, Developer plan) | Reached over Fly's private network only. |
| Files | Tigris bucket `fantasmai-staging-files`, attached to the API app | Private; the API hands out presigned links. |
| Sign-in | Supabase project `fantasmai-staging` (us-east-1) | Auth only; its own database is unused. Settings in [`deploy/supabase-staging`](../supabase-staging). |
| Sign-in email | A custom SMTP provider, set in the Supabase project | Required: see step 4. |
| Optional features | Image/video providers (Compshare, MiniMax, BFL, any other), OpenRouter, Stripe (test mode) | Each is off until its key is set. |

All three images build from the repository root with [deploy.sh](deploy.sh), which passes the right config and
Dockerfile. Secrets never go in these files: Fly's own commands set them on the API app, or you do with
`fly secrets set`. The Supabase URL and publishable key in the toml files are public.

## 1. Tools and accounts

```bash
brew install flyctl supabase/tap/supabase
```

```bash
fly auth login
```

```bash
supabase login
```

The Fly organization needs the Pay As You Go plan (Billing in the Fly dashboard): Tigris isn't part of the Free plan.

## 2. Fly apps and database

```bash
fly apps create fantasmai-api-staging --org personal
```

```bash
fly apps create fantasmai-web-staging --org personal
```

```bash
fly apps create fantasmai-admin-staging --org personal
```

```bash
fly mpg create --plan developer --name fantasmai-db --region iad --org personal
```

```bash
fly mpg attach <cluster id> -a fantasmai-api-staging
```

`attach` sets the API's `DATABASE_URL`. App names are global: if one is taken, use another and change it everywhere it
appears (`app` in the toml files, `CORS_ORIGINS` in api.toml, `VITE_API_URL` in web.toml and admin.toml, the Supabase settings in
[`config.toml`](../supabase-staging/supabase/config.toml), the Stripe webhook).

The API creates its tables on first start, with row-level security on. Another Postgres works too (a Supabase
database, say): set `DATABASE_URL` yourself, and if its certificate comes from a private CA (Supabase's does), its CA
certificate as `DATABASE_CA_CERT`.

## 3. Files

```bash
fly storage create --app fantasmai-api-staging --name fantasmai-staging-files
```

This sets `BUCKET_NAME`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_REGION` on the
API app, which the API uses when no `S3_*` settings are set. (For R2 or another bucket, set `S3_ENDPOINT`, `S3_BUCKET`,
`S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` instead.)

The web app downloads results with `fetch`, so the bucket must answer cross-origin `GET`s. Tigris does by default
(any origin; the links are private through their signatures). Another provider may need a CORS rule allowing `GET`
from `https://fantasmai-web-staging.fly.dev`.

## 4. Sign-in (Supabase)

```bash
supabase projects create fantasmai-staging --org-id <org id> --region us-east-1 --db-password "$(openssl rand -base64 32)"
```

`supabase projects api-keys --project-ref <ref>` lists the publishable key (`sb_publishable_…`). It and the project URL
go in api.toml (`[env]`), web.toml and admin.toml (`[build.args]`). Never the secret key: it goes on the API as a secret, so that
deleting an account also deletes its sign-in (without it the API logs an error and the sign-in stays):

```bash
fly secrets set --app fantasmai-api-staging SUPABASE_SECRET_KEY=sb_secret_…
```

**Email.** The apps sign in with a 6-digit code, which needs the project's email templates changed. Supabase only
allows that with custom SMTP (or a paid plan), and its built-in mailer only sends to the project team anyway. So first
set up an SMTP provider (Resend, Postmark, Amazon SES, …) and enter it under Authentication → Emails → SMTP settings in
the Supabase dashboard. Then push the sign-in settings ([`config.toml`](../supabase-staging/supabase/config.toml): Site
URL, code length, the code template from [`supabase/templates`](../../supabase/templates)):

```bash
deploy/supabase-staging/sync.sh diff
```

```bash
deploy/supabase-staging/sync.sh push
```

Only what config.toml declares is pushed; everything else (SMTP included) stays as the project has it.

**Agents (OAuth).** config.toml also turns on Supabase Auth's OAuth 2.1 server with dynamic client registration, and
points its consent screen at the web app's `/oauth/consent`. That is how claude.ai, ChatGPT, Gemini and Grok connectors (and the MCP
Inspector) sign in to `https://fantasmai-api-staging.fly.dev/mcp` without an API key. Check after pushing:
`curl https://<ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1` lists a `registration_endpoint`, and
`curl -i -X POST https://fantasmai-api-staging.fly.dev/mcp` answers 401 with a `resource_metadata` link. The project
should sign tokens with asymmetric keys (Authentication → JWT Keys), as connectors verify them against its JWKS.
If the first check says `OAuth server is disabled`, the setting never reached the project: run `sync.sh push`, or turn it on under
Authentication → OAuth Server. Without it no chat assistant can sign in; API keys still work. Gemini reads
`https://<ref>.supabase.co/auth/v1/.well-known/oauth-authorization-server`, needs the `registration_endpoint` there (it has no
field for an API key), and returns to `https://oauth-redirect.googleusercontent.com/…`. It keeps the tools and the card as they were
when the app was added: after changing them, remove the app in Gemini and add it again.

## 5. API secrets

`DATABASE_URL` and the bucket's settings are already set by steps 2 and 3. Add the media signing secret; `--stage`
stores it without restarting anything, and the first deploy picks it up.

```bash
fly secrets set --app fantasmai-api-staging --stage MEDIA_SIGNING_SECRET="$(openssl rand -hex 32)"
```

To let staff save provider keys in the admin portal (Providers page), also set the secret they're encrypted with. Keep
it: with another one, keys saved there can't be read, and the API uses the secrets' keys until staff save them again.

```bash
fly secrets set --app fantasmai-api-staging --stage PROVIDER_KEYS_SECRET="$(openssl rand -hex 32)"
```

To tell people in their browser when a video is finished, make a key pair once with
`pnpm --filter @fantasmai/api web-push-keys` and set both lines it prints, plus the address push services may write to.
Keep the pair: with a new one everybody is asked again. Without it the web app doesn't offer notifications.

```bash
fly secrets set --app fantasmai-api-staging --stage WEB_PUSH_PUBLIC_KEY=… WEB_PUSH_PRIVATE_KEY=… WEB_PUSH_SUBJECT=https://…
```

The API won't start without a model that checks images, videos and renders before they're saved (one call per file;
videos and renders are checked on up to 12 stills, and a file it can't check is refused). It runs on a text provider, so it also
needs `OPENROUTER_API_KEY` (below), and the model must read images. Staging uses DeepSeek V4.1 Flash 1017:

```bash
fly secrets set --app fantasmai-api-staging --stage MEDIA_MODERATION_MODEL="openrouter:deepseek/deepseek-v4.1-flash-1017"
```

Features, each off without its key (the API logs which are on when it starts):

| Secret | Turns on |
|---|---|
| `OPENROUTER_API_KEY` | Text models (chat, the Create agent) and prompt moderation. Without it, prompts are only checked by the image and video providers. |
| `COMPSHARE_H3_API_KEY` | MiniMax H3 video, H3 Image and IndexTTS 2.5 speech (Chinese, English, Japanese, Spanish and Arabic; no Portuguese) through Compshare (优云智算). The `sk-ml-…` key made with the API button in its video studio; other Compshare keys don't work. |
| `MINIMAX_API_KEY` | MiniMax H3 video from MiniMax itself (international platform; add `MINIMAX_BASE_URL=https://api.minimaxi.com` for a mainland key). |
| `BFL_API_KEY` | FLUX.2 images. |
| `FAL_KEY` | fal.ai, for the models `CATALOG_MODELS` routes to `fal` (no built-in model uses it). |
| `OPENAI_API_KEY` | Text models through OpenAI, and OpenAI images (`openai-image`) for the models `CATALOG_MODELS` routes there. |
| `PROVIDER_<NAME>` and `PROVIDER_<NAME>_API_KEY` | Any other provider that speaks one of the gateway's protocols: `PROVIDER_PACKY="minimax-v2 https://cf.api.fan audio=mute_audio"`; speech from Compshare: `PROVIDER_MODELVERSE="minimax-speech https://api.modelverse.cn"` (a ModelVerse key from console.compshare.cn → API keys); images from a new-api reseller: `PROVIDER_RELAY="openai-image https://relay.example/v1"`. PLAN.md §4.3 lists the protocols and who speaks them. Without its key the provider stays off until the key is set here or saved in the admin portal. |
| `MODEL_<ID>` | Which providers serve a model, in order: `MODEL_MINIMAX_H3="compshare:MiniMax-H3,minimax:MiniMax-H3"`, `MODEL_MINIMAX_SPEECH="modelverse:speech-2.8-turbo"`. The id is uppercased, with `-` and `.` as `_`. Without it, a model uses the first of its built-in providers that has a key. The admin portal's Providers page can set the order instead (it wins over this) and save keys. |
| `CATALOG_MODELS` | Models beyond the built-in ones, or new prices for them: a JSON array (see `modelDefinitionSchema` in `apps/api/src/catalog.ts`). A model is offered once one of its routes' providers is set up. Example below. |

The API logs each provider it set up when it starts.

A model from settings, e.g. Kling through fal with a reseller as fallback (put the JSON in a file and pass
`CATALOG_MODELS="$(cat models.json)"`):

```json
[{
  "id": "kling-2.1", "kind": "video", "displayName": "Kling 2.1", "tier": "fast",
  "capabilities": ["image_to_video_first", "text_to_video"],
  "durationsSec": [5, 10], "resolutions": ["720p"], "aspectRatios": ["16:9", "9:16", "1:1"],
  "pricing": { "unit": "second", "creditsByResolution": { "720p": 6 } },
  "routes": [
    { "provider": "fal", "model": "fal-ai/kling-video/v2.1/standard/image-to-video", "params": { "negative_prompt": "blur, distort" } },
    "relay:kling-v2-1"
  ]
}]
```

Images are priced per image, video per second for each resolution, speech per 1,000 characters. Set the price from
the provider's cost: about 1 credit per US$0.01, with margin.
| `EXPO_ACCESS_TOKEN` | Only if the app's EAS project turns on enhanced push security. Push notifications need no key otherwise; APNs and FCM credentials live in the EAS project. |
| `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` | Buy credits. Use a test-mode key (`sk_test_…`). With the key set, the API won't start without the webhook secret. |
| `REVENUECAT_WEBHOOK_SECRET` | Buy credits in the phone apps. RevenueCat → Integrations → Webhooks: URL `https://fantasmai-api-staging.fly.dev/v1/billing/store/webhook`, HMAC signing on; its signing secret goes here. `STORE_SANDBOX=refuse` ignores sandbox purchases (keep the default on staging). |

Stripe webhook, in test mode: Workbench → Webhooks → Create an event destination → Your account, payload format
**Snapshot** (not Thin: the API reads the Checkout Session from the event), events `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`,
`charge.refunded`, `charge.dispute.created` and `charge.dispute.closed` (without the last three, refunds and disputes in
Stripe leave the credits as they are; a restricted key must be able to read disputes), destination type Webhook endpoint, URL `https://fantasmai-api-staging.fly.dev/v1/billing/webhook`. Its settings page
shows the signing secret (Reveal secret, `whsec_…`): that is `STRIPE_WEBHOOK_SECRET`.

New Stripe accounts have Managed Payments on: Stripe is the merchant of record and handles sales tax, so every
product needs an eligible tax code. Credit packs send `txcd_10105001` (AI as a service, cloud based, personal use).
Tax is added on top of the pack price unless Stripe's Tax settings say prices include it.

## 6. Deploy

```bash
deploy/fly/deploy.sh api
```

The API migrates the database before it starts listening. Check it:

```bash
curl https://fantasmai-api-staging.fly.dev/health
```

```bash
fly logs --app fantasmai-api-staging
```

The log lists the database, file storage and which features are on. If the machine keeps restarting, the log's first
`[api]` error names the missing setting.

```bash
deploy/fly/deploy.sh web
```

**Admin portal.** The API decides who gets in, so set the portal up on the API first:

- `CORS_ORIGINS` (api.toml `[env]`) must include the portal's origin, `https://fantasmai-admin-staging.fly.dev`
  (it does; if you rename the app, change it there too and deploy the API). Without it the browser blocks every call.
- `ADMINS`, comma-separated staff emails (or sign-in ids), is an API secret. These accounts are always admins; they
  name other staff (operators or admins) in the portal. Staff sign in with an email code and need an account already
  (the portal doesn't create one: sign in to the web or phone app once first).

  ```bash
  fly secrets set --app fantasmai-api-staging ADMINS="alice@example.com,bob@example.com"
  ```

- `FEED_UPLOAD_TOKEN` (optional, an API secret of at least 32 characters) lets the feed collector on a staff member's
  computer upload Topics & news drafts. Make one with `openssl rand -hex 32`, set it here and in that computer's
  `apps/api/.env`, with `FEED_UPLOAD_URL=https://fantasmai-api-staging.fly.dev`; then `pnpm feed:collect` there.

### Direct posting (optional)

Lets users post a finished clip or Short to their own TikTok or YouTube account from the web app. It is off until a
platform's keys are set, and needs `PROVIDER_KEYS_SECRET`, which encrypts the permissions users give. Changing that secret
makes everyone connect again. The API's machine passes each video on in 8 MiB pieces and stores none.

**TikTok** (developers.tiktok.com)

1. Create an app with Login Kit and the Content Posting API, and turn on Direct Post. Scopes: `user.info.basic`, `video.publish`.
2. Redirect address: `https://<web app>/connect/tiktok` (https, no query).
3. Set `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`.
4. Apply for the audit. Until it is approved TikTok takes only "Only you" posts, from private accounts, for up to 5 users a
   day. The posting window follows what the audit checks: the account's name, a preview, no audience chosen beforehand,
   interactions off at first, the commercial content choices and the music confirmation. Afterwards set `TIKTOK_AUDITED=1`.

**YouTube** (console.cloud.google.com)

1. Create a project, turn on the YouTube Data API v3, and make an OAuth client of the type Web application.
   Scopes: `youtube.upload`, `youtube.readonly` (it names the channel and says when the video is ready).
2. Redirect address: `https://<web app>/connect/youtube`.
3. Set `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.
4. Apply for Google's app verification (these scopes show a warning without it) and for the YouTube API Services audit. A
   project may upload 100 videos a day. Google's pages disagree on whether videos from a project that hasn't been audited are
   locked to private, so the window shows what YouTube reports back; try it with a test channel first.

```bash
fly secrets set --app fantasmai-api-staging --stage TIKTOK_CLIENT_KEY=… TIKTOK_CLIENT_SECRET=… \
  YOUTUBE_CLIENT_ID=… YOUTUBE_CLIENT_SECRET=…
```

Both reviews look at the privacy policy (`/legal/privacy`, "Posting to TikTok and YouTube"): check it, and `LEGAL_DETAILS`, before applying.

### ChatGPT's directory (optional)

Without a listing, people can add the server to ChatGPT by hand, where their plan allows it. A listing puts it in ChatGPT's own directory.
Claude's directory doesn't take plugins that make pictures or videos with AI, so there it stays with the steps in Assistants.

1. At OpenAI, verify the person or company that publishes (platform settings). Only the owner of the organization can send a plugin.
2. Deploy the API and the web app. They need their final addresses, with `PUBLIC_BASE_URL`: people's sign-ins belong to them.
3. The reviewers' account: `review-account` as in `apps/mobile/RELEASE.md`, with the address in web.toml (`VITE_REVIEW_EMAIL`). The web app asks
   it for a password instead of a code. Make a finished video in it, because two of the test cases show one. The password goes only into
   OpenAI's form.
4. Record the plugin at work in ChatGPT's developer mode, with the prompts in `agent-plugins/chatgpt-directory.json`, and put the video at an https address.
5. `pnpm agents:pack --api-url https://… --web-url https://… --supabase-url https://… --recording-url https://…` writes
   `apps/local-agent/dist/chatgpt-directory.zip`. The texts are in `packages/i18n/locales/*/common.json` (`chatgptDirectory`). Check the category
   against the list in OpenAI's form.
6. Send it in OpenAI's dashboard. It shows a token for the address check: `fly secrets set --app fantasmai-api-staging OPENAI_APPS_CHALLENGE=…`.

The privacy policy and `LEGAL_DETAILS` are read there too. A changed card in the chat is a new page with a new address, which may need another review.

```bash
deploy/fly/deploy.sh admin
```

The portal's page allows API calls only to the origins of `VITE_API_URL` and `VITE_SUPABASE_URL` in admin.toml
(its Content-Security-Policy is built from them, [admin-security-headers.conf](admin-security-headers.conf)), so a
change there needs an admin deploy. It is served with `X-Robots-Tag: noindex` and a `robots.txt` that disallows all.

**What assistants install.** The web build also makes `Fantasmai.mcpb` (Claude Desktop), `fantasmai-plugin.zip`,
`fantasmai-gemini-skill.zip` (the Gemini app) and `claude-plugins.json` (Claude Code), with the addresses in web.toml: keep `VITE_WEB_URL` the site's own address. Codex and
claude.ai's marketplace need the plugin in a public Git repository instead. `pnpm agents:pack --api-url … --web-url …` writes
that repository's files to `apps/local-agent/dist/plugin-repo/`; once they are published, set `VITE_AGENT_PLUGIN_REPO` to
`<owner>/<repo>` in web.toml and the page offers it. Raise the version in `agent-plugins/fantasmai/plugin.json` when the skills
or the local agent change, or installed plugins don't update.

## 7. Check it

- Open `https://fantasmai-web-staging.fly.dev`, sign in with the emailed code, and draw something on a canvas.
- Generate an image (needs an image provider: `COMPSHARE_H3_API_KEY` or `BFL_API_KEY`), and press Stop on a second
  one: its credits come back.
- Account menu → Buy credits, with Stripe's test card `4242 4242 4242 4242`.
- Sign in on another browser or device: the canvas and results are there.
- Open `https://fantasmai-admin-staging.fly.dev` and sign in with an address in `ADMINS`: the overview shows the day's
  usage. Any other account is refused.
- Mobile: in `apps/mobile/.env`, set `EXPO_PUBLIC_API_URL=https://fantasmai-api-staging.fly.dev` and the project's
  `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (the values in web.toml).

## Day to day

- Deploy again with the same two commands. With one API machine, the API is unavailable for a few seconds while the
  new one starts; jobs in progress carry on afterwards.
- `fly secrets set` restarts the app's machines; add `--stage` to batch changes until the next deploy.
- `VIDEO_PHOTOS=1` (API secret) offers "Add photos" in the web's box. Try about ten real products on staging first.
- Changing a `[build.args]` value in web.toml or admin.toml needs a deploy of that app.
- A look at the database: `fly mpg connect` (psql through a proxy; the database is not on the public internet).
- More API machines (`fly scale count 2 --app fantasmai-api-staging`) can share the database: each task runs on one
  machine at a time. The live job stream (`/v1/events`) only reports jobs run on the machine the page is
  connected to; the web and mobile apps poll instead, but move the stream to Postgres LISTEN/NOTIFY before a client
  depends on it.
- Run the images locally before deploying:

  ```bash
  docker build -f deploy/fly/api.Dockerfile -t fantasmai-api .
  ```

  ```bash
  docker build -f deploy/fly/web.Dockerfile -t fantasmai-web --build-arg VITE_API_URL=http://localhost:8788 --build-arg VITE_SUPABASE_URL=http://127.0.0.1:54321 --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=<local publishable key> .
  ```

  ```bash
  docker build -f deploy/fly/admin.Dockerfile -t fantasmai-admin --build-arg VITE_API_URL=http://localhost:8788 --build-arg VITE_SUPABASE_URL=http://127.0.0.1:54321 --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=<local publishable key> .
  ```
