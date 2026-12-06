# Staging on Fly.io

| Piece | Where | Notes |
|---|---|---|
| API and job runner | Fly app `fantasmai-api-staging` ([api.toml](api.toml)) | One machine, always on (jobs run between requests). |
| Web app | Fly app `fantasmai-web-staging` ([web.toml](web.toml)) | Static files (nginx); stops when idle. |
| Sign-in and database | A Supabase project | Auth plus its Postgres. |
| Files | A Cloudflare R2 bucket | Private; the API hands out presigned links. |
| Optional features | OpenRouter, BFL, MiniMax, Stripe (test mode) | Each is off until its key is set. |

Both images build from the repository root with [deploy.sh](deploy.sh), which passes the right config and
Dockerfile. Secrets never go in these files: you set them with `fly secrets set`. Values in `<…>` are yours to fill in.

## 1. Tools

```bash
brew install flyctl
```

```bash
fly auth login
```

## 2. Supabase project

1. Create a project in the region closest to the Fly region in the configs (`iad` is next to AWS `us-east-1`).
2. **Authentication → Emails → Templates:** paste [`supabase/templates/sign-in-code.html`](../../supabase/templates/sign-in-code.html)
   into both "Magic link" and "Confirm signup" (subject `Your Fantasmai code · 你的 Fantasmai 验证码`). The apps sign in
   with the 6-digit code the template sends.
3. **Authentication → URL Configuration:** Site URL `https://fantasmai-web-staging.fly.dev`.
4. **Email delivery:** Supabase's built-in mailer only sends to your project team's addresses, a few per hour. Before
   anyone else signs in, set up custom SMTP (Authentication → Emails → SMTP settings).
5. Collect:
   - the project URL (`https://<project-ref>.supabase.co`) and the **publishable** key (`sb_publishable_…`), under
     Project Settings → API keys. Never the secret key.
   - the database's **Session pooler** connection string (Connect button, port 5432), with your database password. It
     works over IPv4 and IPv6; the direct connection may be IPv6 only.
   - the database's CA certificate (Database settings → SSL configuration → download). Supabase signs its database
     certificates with its own CA, so the API needs it to verify the connection (`DATABASE_CA_CERT`).

The API creates its tables in the `public` schema on first start, with row-level security on, so Supabase's Data API
can't read them.

## 3. R2 bucket

1. Create a bucket, e.g. `fantasmai-staging`. Keep public access off.
2. **CORS policy** (the web app downloads results with fetch):

   ```json
   [{ "AllowedOrigins": ["https://fantasmai-web-staging.fly.dev"], "AllowedMethods": ["GET", "HEAD"], "AllowedHeaders": ["*"], "MaxAgeSeconds": 3600 }]
   ```

3. **API token** (R2 → Manage API tokens): Object Read & Write, limited to this bucket. Note its access key ID, secret
   access key, and the S3 endpoint `https://<account-id>.r2.cloudflarestorage.com`.

## 4. Fly apps

```bash
fly apps create fantasmai-api-staging
```

```bash
fly apps create fantasmai-web-staging
```

App names are global. If one is taken, use another and change it everywhere it appears: `app` in both toml files,
`CORS_ORIGINS` in api.toml, `VITE_API_URL` in web.toml, the R2 CORS rule, the Supabase Site URL and the Stripe webhook.

## 5. API secrets

Required. `--stage` stores them without restarting anything; the first deploy picks them up.

```bash
fly secrets set --app fantasmai-api-staging --stage \
  DATABASE_URL='<session pooler connection string>' \
  DATABASE_CA_CERT="$(cat <path to the downloaded certificate>)" \
  SUPABASE_URL='https://<project-ref>.supabase.co' \
  MEDIA_SIGNING_SECRET="$(openssl rand -hex 32)" \
  S3_ENDPOINT='https://<account-id>.r2.cloudflarestorage.com' \
  S3_BUCKET='fantasmai-staging' \
  S3_ACCESS_KEY_ID='<R2 access key id>' \
  S3_SECRET_ACCESS_KEY='<R2 secret access key>'
```

Features, each off without its key (the API logs which are on when it starts):

| Secret | Turns on |
|---|---|
| `OPENROUTER_API_KEY` | Text models (chat, the Create agent) and prompt moderation. Without it, prompts are only checked by the image and video providers. |
| `BFL_API_KEY` | Image models (FLUX.2). |
| `MINIMAX_API_KEY` | Video models. |
| `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` | Buy credits. Use a test-mode key (`sk_test_…`). With the key set, the API won't start without the webhook secret. |

Stripe webhook (test mode, Developers → Webhooks): endpoint `https://fantasmai-api-staging.fly.dev/v1/billing/webhook`,
events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`
and `checkout.session.expired`. Its signing secret (`whsec_…`) is `STRIPE_WEBHOOK_SECRET`.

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

Then fill in the Supabase values in [web.toml](web.toml) (`[build.args]`; they're public) and deploy the web app:

```bash
deploy/fly/deploy.sh web
```

## 7. Check it

- Open `https://fantasmai-web-staging.fly.dev`, sign in with the emailed code, and draw something on a canvas.
- Generate an image (needs `BFL_API_KEY`), and press Stop on a second one: its credits come back.
- Account menu → Buy credits, with Stripe's test card `4242 4242 4242 4242`.
- Sign in on another browser or device: the canvas and results are there.
- Mobile: in `apps/mobile/.env`, set `EXPO_PUBLIC_API_URL=https://fantasmai-api-staging.fly.dev` and the project's
  `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.

## Day to day

- Deploy again with the same two commands. With one API machine, the API is unavailable for a few seconds while the
  new one starts; jobs in progress carry on afterwards.
- `fly secrets set` restarts the app's machines; add `--stage` to batch changes until the next deploy.
- Changing a `[build.args]` value in web.toml needs a web deploy.
- More API machines (`fly scale count 2 --app fantasmai-api-staging`) can share the database: each task runs on one
  machine at a time. The live job stream (`/v1/events`) only reports jobs run on the machine the page is
  connected to; the web and mobile apps poll instead, but move the stream to Postgres LISTEN/NOTIFY before a client
  depends on it.
- Run both images locally before deploying:

  ```bash
  docker build -f deploy/fly/api.Dockerfile -t fantasmai-api .
  ```

  ```bash
  docker build -f deploy/fly/web.Dockerfile -t fantasmai-web --build-arg VITE_API_URL=http://localhost:8788 --build-arg VITE_SUPABASE_URL=http://127.0.0.1:54321 --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=<local publishable key> .
  ```
