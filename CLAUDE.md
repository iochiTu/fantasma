# Fantasmai

AI creation app (images, short video, long-form "Story" video) built on a fork of
[infinite-canvas](https://github.com/basketikun/infinite-canvas). The product plan is in `PLAN.md`.
`AGENTS.md` holds upstream's rules (in Chinese) and still applies; the rules below take precedence where they conflict.

## Layout
- Upstream (keep diffs small so `git merge upstream/main` stays easy): `apps/web`, `apps/cli`, `apps/desktop`,
  `packages/workbench`, `packages/shared`, `packages/model-runtime`, `packages/server`, `plugins/*`.
- Fantasmai: `packages/i18n`, `packages/contracts`, `packages/model-gateway`, `packages/story-render`, `packages/transcribe`, `apps/api`, `apps/local-agent`, `apps/mobile`, `apps/admin`,
  `apps/web/src/cloud` (web sign-in and sync), and `deploy/` (hosting). Prefer adding new
  folders, plugins and adapters over editing upstream files.
- `apps/docs` is now ours: the user tutorial (infinite canvas, AI agents & MCP) in every app locale, under
  `content/tutorial/<lang>/` (sections `videos`, `agents`, `canvas`) with the same files in each (English is the source; "docs" in `.claude/launch.json`, port 3300).
  Name buttons with `<UI k="…" />`, which the build replaces with the app's label from `packages/i18n/locales`;
  `pnpm --dir apps/docs test` keeps the translations in step (see `apps/docs/README.md`). Upstream's Chinese site is gone and
  `apps/docs/index.md` no longer exists; `apps/docs/content/docs/` (the todo, pending-test, features and development notes
  `AGENTS.md` asks for) is kept but not published. When merging upstream, keep our side of `apps/docs`.

## Multilingual from day one
- Every user-facing string goes through `@fantasmai/i18n`. English (`en`) is the source language;
  every other locale (`es`, `ja`, `pt-BR`, `zh-CN` today) must have the same keys. `pnpm --filter @fantasmai/i18n test` enforces it.
- Namespaces: `common`, `errors` (API error codes), `story` (shared pipeline terms), `workbench` (web), `mobile`, `admin` (staff portal),
  `legal` (privacy policy and terms: text with `{{operator}}`/`{{email}}`/`{{minAge}}` from `LEGAL_DETAILS` in contracts).
- Web: `useTranslation(["workbench", "common"])` in components; outside React use `t` from
  `@workbench/lib/i18n`, called when the text is shown (never at module load).
- Mobile: `useTranslation(["mobile", "common"])`; the instance lives in `apps/mobile/src/i18n.ts`.
- Both apps follow the system/browser language until the user picks one (mobile: Profile → Language; web: the
  language menu on the sign-in page and top bar, or Settings → Preferences). "Device/Browser language" clears the choice.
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
  data lives in Postgres at `DATABASE_URL` (local Supabase: `postgresql://postgres:postgres@127.0.0.1:54322/postgres`), or without it
  in an embedded PGlite under `apps/api/.data/pglite`; files live in `apps/api/.data/files` (with `S3_ENDPOINT`/`S3_BUCKET`/
  `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` they go to R2 or another S3-compatible bucket and links are presigned).
  Schema changes are new entries in `MIGRATIONS` (`apps/api/src/db.ts`); never edit one that shipped, and enable row-level security on new tables. Image and video providers are
  settings, not code (PLAN.md §4.3): a key turns on a preset (`COMPSHARE_H3_API_KEY`, `MINIMAX_API_KEY`, `BFL_API_KEY`, `FAL_KEY`,
  and `OPENAI_API_KEY` for OpenAI images), `PROVIDER_<NAME>="<protocol> <base URL> [name=value…]"` adds any provider that speaks a
  gateway protocol (`minimax-v2`, `minimax-speech`, `openai-speech`, `openai-image` for OpenAI-style `/images/generations`+`/edits`
  relays such as new-api, `fal` for fal.ai's queue, `compshare-image`, `compshare-speech`, `bfl`), and `MODEL_<ID>` (the id uppercased, `-`/`.` as `_`)
  picks which provider serves a model. An API setting of its own that starts with `PROVIDER_` (`PROVIDER_FAILOVER`…) must be listed in
  `NOT_PROVIDER_SETTINGS` (`packages/model-gateway/src/providers.ts`), or the API reads it as a provider and won't start. A model's routes are in order of preference: new jobs go to the first one set up, and a task its
  provider can't serve moves to the next (`JobRunner.failOver`, `movesToNextRoute`; `PROVIDER_FAILOVER=0` turns it off): at once for
  our key or balance refused there or the model missing, after a second try for errors that may pass, and when the provider says
  the generation failed; never for moderation or bad input, nor once a provider took the task and is still working on it.
  Each task tries a provider once; `job_tasks.failovers` records the ones it left, `jobs.provider` follows it, and the admin
  System page counts each move as a failure of the provider left. Staff (permission `providers`: admins and operators) can do both
  in the portal's Providers page (`/v1/admin/providers`, `apps/api/src/provider-settings.ts`): a key saved there (`provider_keys`,
  AES-256-GCM under `PROVIDER_KEYS_SECRET`, never sent back or logged) stands in for the setting of the same name, and a model's
  order there (`model_routes`) replaces `MODEL_<ID>`; `catalog.refresh()` rereads both and sets providers up again
  (`providerSetupFromEnv`), so every instance follows within seconds. A queued task whose provider lost its key moves on
  (`NOT_SET_UP`); one a provider took waits for the key to return. Models themselves can be settings too: `CATALOG_MODELS` (JSON array) or `CATALOG_MODELS_FILE`
  (`modelDefinitionSchema` in `apps/api/src/catalog.ts`: id, kind, capabilities, tier, lengths, resolutions, price, routes as
  `"provider:model"` or `{provider, model, params}`) adds models or redefines a built-in one (its price, say); route `params` are extra
  request fields for that model (`null` removes one), laid over the protocol's own by `openai-image` and `fal`. New formats are new
  protocol adapters in `packages/model-gateway`, registered in `PROTOCOLS`. Without `BFL_API_KEY` image models use a local mock,
  and without a video provider `minimax-h3` answers with a mock 2-second placeholder clip after ~8 s, both in
  development only (prompts with `mock:moderated` / `mock:fail` / `mock:reject` exercise failures; `MOCK_PROVIDERS=0` turns mocks off).
  Text models (`text-fast`, `text-quality`) and prompt moderation run on any OpenAI Chat Completions provider
  (`OPENROUTER_API_KEY`, `OPENAI_API_KEY` or `OPENAI_COMPATIBLE_BASE_URL`); without a key they answer from a mock
  ("Mock reply: …"; prompts with `mock:unsafe` are blocked). The API serves them at `POST /v1/chat/completions` (OpenAI format).
  Speech (`minimax-speech`, jobs of kind `audio`, `{kind:"audio", modelId, text, voice}` with voices from `SPEECH_VOICES`):
  MiniMax T2A v2 (protocol `minimax-speech`, preset on `MINIMAX_API_KEY`, which also turns on MiniMax video), or an OpenAI-style
  `POST {base}/audio/speech` gateway such as new-api resellers (protocol `openai-speech`, base including `/v1`, MiniMax voice names unless
  `voices=openai`; e.g. `PROVIDER_INFISTAR="openai-speech https://infistar.ai/v1"` with `MODEL_MINIMAX_SPEECH="infistar:speech-2.8-turbo"`;
  its answer has no length, so the runner measures the file). Compshare sells MiniMax speech on ModelVerse in MiniMax's own format:
  `PROVIDER_MODELVERSE="minimax-speech https://api.modelverse.cn"` with a ModelVerse key (console.compshare.cn → API keys, not the
  `sk-ml-` video key) and `MODEL_MINIMAX_SPEECH="modelverse:speech-2.8-turbo"`. That video key reads lines itself with `indextts-2.5` (protocol `compshare-speech`, IndexTTS 2.5):
  Chinese, English, Japanese, Spanish and Arabic; any other language, Portuguese included, is refused with `NOT_FOUND`, so another route may take it. Its preset voices' ids are in `COMPSHARE_VOICES`. Stories read with
  `minimax-speech` (quality) while that is enabled, so turn it off in the portal when its provider can't serve our voices (infistar's has two Chinese ones). Both cost 15 credits per 1,000 characters. Without the key
  development answers from a mock WAV of beeps (about 15 characters a second, after ~1.5 s).
  Renders (`POST /v1/renders`, render worker v1; used for agent/MCP renders and phones that can't render themselves): a job of kind `render` that joins the user's clips in order with FFmpeg,
  burns in captions and mixes a music bed (an uploaded audio asset), saving a video whose lineage is its clips. A clip may also be
  a still image held for its `durationSec` (`motion` `zoom_in` or `none`), and any clip may lay a voice line (`voiceAssetId`, an
  audio asset) over its own sound. Captions need FFmpeg built with libass (Homebrew's `ffmpeg` has none; renders with captions are
  then refused with `captions: unsupported`). It is followed and
  stopped with the `/v1/generations/:id` routes and costs 1 credit per started 10 s when the user's device makes it (`renderCredits`:
  browser, phone, an agent's render a web app makes) and twice that on our server (`serverRenderCredits`); an `auto` render a tab is
  offered holds the server's price and moves its task to it if the server takes over (`requeueDeviceTask`). It runs inside the job runner (`apps/api/src/render.ts`)
  and needs `ffmpeg`/`ffprobe` on PATH (`brew install ffmpeg`; the API image installs it); without them renders are refused
  and the FFmpeg tests skip. API tests use a fake renderer (`setup({ renderer })`). Media moderation checks a finished render, and a generated clip (`clipModerationFrameTimes`, one still a second), on up to 12
  JPEG stills taken across it (renders: `moderationFrameTimes`, one per 5 s; `Renderer.sampleFrames`) in one request (`Moderator.checkFrames`), not
  the whole file; a render no stills can be read from fails. Production won't start without
  `MEDIA_MODERATION_MODEL` (a `provider:model` on a text provider that reads images; staging: `openrouter:deepseek/deepseek-v4.1-flash-1017`).
  `pnpm --filter @fantasmai/api render-bench`
  (in the API image `node /app/dist/render-bench.js`) measures renders' time, CPU, memory and temporary disk on made-up stories;
  results and what they mean for staging are in `IMPROVEMENT_PLAN.md` ("Render load measurements").
  A generated video's `durationSec` is its file's real length, measured with `ffprobe` when the runner stores it
  (`Renderer.measure`), since providers report the length that was asked for (the mock's clip is always 2 s); renders,
  captions and render prices rely on it. Without FFmpeg, or when the file can't be read, the provider's number is kept.
  Short Story (mobile `short-story.tsx`): `POST /v1/shorts/draft` has `text-quality` draft 3–8 shots as JSON (`apps/api/src/shorts.ts`;
  with the mock text provider it returns a free draft made from the idea); the phone keeps the shot list (`src/shortStory.ts`,
  AsyncStorage) and hands its waiting clips to a server batch (`POST /v1/shorts/batches`, `ShortBatchService`, table
  `short_batches`): the job runner starts them as the running-job limit allows and pushes when all have finished, so the phone
  may close. Each clip's Idempotency-Key is the shot's `pendingKey` and the batch has its own (saved as `submission` first),
  so resending never pays twice; `GET /v1/shorts/batches?key=` finds a batch whose answer was lost, and `…/cancel`
  drops waiting clips (`stopStarted` also stops running ones). The render stays the user's tap (`/v1/renders`, `shortRenderRequest`).
  Shorts Studio (web, `/shorts`, `apps/web/src/cloud/shorts/`): projects live in this browser (`store.ts`; a change made while typing must be
  applied synchronously, or React puts the field's old text back). With own keys, Home defaults to the Shorts launcher (`defaultHomeMode: "shorts"`,
  `homeModesFirst: true` on `HostFeatures`, `widgets.tsx`) and `apps/web/src/navigation.ts` orders its sidebar; Cloud mode has its own Home and menu ("The shell" below).
  `/shorts` defaults to a 3-step Easy Mode ("Simple" in the app; the other is "Full"; `components/easy-studio.tsx`: Idea & Style → Story & Cast → Preview & Export, with `CAPTION_PRESETS`,
  quick templates with animated 9:16 preview cards in `components/template-preview.tsx`, built-in royalty-free PCM WAV BGM & SFX (`audio-library.ts`, `components/builtin-audio-picker.tsx`), a toggleable 9:16 TikTok/Reels safe-zone overlay (`components/safe-zone-overlay.tsx`), multi-episode series continuation carrying over cast/style/BGM (`series.ts`, `components/series-controls.tsx`), native dialogue lip-sync speaking mode (`shot.speaking` in `pipeline.ts`), 3-hook A/B opening generator (`components/hook-variants.tsx`), 1-click TikTok draft handoff (`sendToTikTokDraft` in `publish.ts`), and `?autodraft=1` auto-drafting from Home) with a 1-click toggle to the 3-column Pro Studio persisted in
  `localStorage["fantasmai:shorts-studio-mode"]`. A script comes from the AI draft or is written by hand
  (`scriptMode`, `splitScript` in `script.ts`, pure and tested; no text request), and both run the same voice, visual and render steps.
  The user's own footage: "Add my video" (both modes, at the start or end, `components/own-footage.tsx`), Upload and Library videos put
  `footage: {assetId, sound}` on the shot, which counts only while that file is the shot's clip (`footage.ts`, pure and tested; ask it, not
  `voiceoverEnabled`, whether a clip is heard or the AI voice reads a line). "Keep original sound" is on for them, off when the shot already has a
  narrated line. AI rewrites (redraft, director, hooks, retention tips) leave such a scene alone (`isOwnScene`). A render clip's `sound` goes
  before the render's `clipAudio` (`clipSoundOn` in contracts, used by the browser, phone and server renders and `render_video`).
  Paid Cloud requests there go through `runPaidJob` (`paid-jobs.ts`): what was sent is kept in localStorage with its Idempotency-Key until the
  result is saved, so trying again after a lost answer picks up the same job. A new paid call needs it too, with a `request` that is the
  same on every try (local file ids, never the uploads').
  "Ideas for today" on Create shows what staff publish (table `feed_items`, `apps/api/src/feed.ts`, types in contracts `feed.ts`): `GET /v1/feed` (session only)
  gives the items live now in the reader's language, newest first (at most 50), reread every 5 minutes (`FEED_REFRESH_MS`). Admins
  (permission `feed`; operators only look) write them in the portal's Topics & news page (`/v1/admin/feed`, actions `feed.*`), with an optional
  publish time, end time, language and genre (`FEED_GENRES`, names in `common:feed.genres`; an item has one type and at most one genre). The web's
  sheet of all ideas (`Ideas` in `create/page.tsx`, `shorts/components/feed-panel.tsx`) and the phone's drawer (`apps/mobile/src/components/newsSidebar.tsx`) have one
  filter over types and genres, offering only those with items (`feedFilters` in contracts `feed.ts`); a new type or genre also needs its icon and
  color in `LOOKS` in both. Own-key mode shows no ideas and asks for nothing.
  Drafts for it come from the feed collector (`pnpm feed:collect`, `apps/api/scripts/collect-feed.ts`, `src/feed-collector.ts`), run on a staff
  member's computer, never by the API: it reads `FEED_SOURCES`, has the local Claude Code (`claude -p`, no tools or connectors, since feed text is
  untrusted) pick and write items in every language, saves them under `apps/api/.data/feed-collector` and uploads them to `POST /v1/feed/drafts`, signed with
  `FEED_UPLOAD_TOKEN` (the same on the API; it can only add drafts) at `FEED_UPLOAD_URL`. Modes: `manual` (default, once now), `review` (save only, then
  `--upload latest`), `daily` and `weekly` (while the window stays open). Drafts wait in `feed_drafts` (a page is drafted once, even if discarded) until an admin
  publishes or discards them in Topics & news → Drafts; publishing makes one `feed_items` row per language. Each run also asks for original
  ideas across genres (`--ideas`, default 6, 0 for none; drafts without a `url`, source "Claude"), since the feeds are mostly about AI. Read a site's terms and robots.txt before
  adding it to `FEED_SOURCES`: many publishers forbid this use (the ones found so far are listed there).
  Stories (long-form, `apps/api/src/stories.ts`, types in contracts `story.ts`): the server keeps them in `stories` (style, cast and
  locations as JSONB; `POST /v1/stories` and MCP `create_story` also accept `previousStoryId` to inherit cast, locations, aspect ratio, and style into a continuation episode), `story_scenes` and `story_shots` (`GET`/`POST /v1/stories`, `script/draft`, `shots/draft`, `sheets`, and take/render routes are open to
  sessions and agent keys/OAuth apps via `KEY_ROUTES`, while the REST edits `PATCH`, `PUT /script`, `DELETE`, `batches`, and `drafts/*` stay session-only; agents edit through MCP tools instead, below). Every change sends the story's `version`; a stale one gets
  `STORY_CHANGED` (409). `text-quality` drafts in two steps so each call stays small: `POST /v1/stories/:id/script/draft` writes the
  logline, cast and scenes (replacing the scenes, keeping an existing cast), and `POST /v1/stories/:id/scenes/:sceneId/shots/draft`
  writes one scene's shots; `PUT /v1/stories/:id/script` saves the edited script, keeping the scene and shot ids it names.
  `POST /v1/stories/drafts/script` and `/drafts/shots` (session only) draft the same way from a story sent in the body
  (`storyDraftContextSchema`) and save nothing: the web keeps its stories itself. The prompt builders (`sheetPrompt`,
  `keyframeTake`, `clipPrompt`, `resolveScript`…) live in contracts `story-prompts.ts` so both sides build the same takes.
  Locations are the apps' "backgrounds": each scene names one (`locationId`), and characters and locations carry reference
  images (`refAssetIds`, the user's own image assets; ids of deleted files drop out when a story is read). The script PUT also
  takes `cast` and `locations`, so new ones (a temporary id) can be named by scenes in the same request; drafts keep existing
  locations and the shot prompt describes the scene's place. The phone picks images from the Library or uploads a photo
  (expo-image-picker, `src/components/storyRefs.tsx`). With the
  mock text provider both drafts are free and made from the idea.
  Cast & Look (phone step 3, `src/components/storyCast.tsx`): `POST /v1/stories/:id/sheets` (`{target, targetId, note?}`, no
  `version`, 202) starts a normal credit-charged image job for a character or location sheet, built by `sheetPrompt` from its look,
  its references and the style bible (`styleLine`; style images go in as references too), on `storyImageModel()` (the best enabled
  model that takes several references). Each run is a take in `story_takes` (`target_kind`, `target_id`, `job_id`); a story read
  lists the newest takes per target with their job's status and image, `selected` when the image is in the target's `refAssetIds`.
  Picking a take is an ordinary story PATCH of `refAssetIds`. `locked` on a character or location (kept when an update leaves it out)
  refuses new sheets and makes the phone read-only; the phone polls the story while a take runs.
  Storyboard (phone step 4, `src/components/storyBoard.tsx`): `POST /v1/stories/:id/shots/:shotId/keyframes` (`{modelId?, note?}`,
  no `version`, 202) starts a keyframe take (target `shot`) built by `keyframeTake` from the shot, its scene's place, its cast and the
  style, in the story's aspect. Its `refs` are each character's and the place's first image, the scene's main picture, then the style, then
  second images…, up to the model's limit, and the prompt names each by its number in that order, so never reorder or add references apart from it.
  Say what a picture is for only when it is there, and where the camera is now rather than what not to copy: told to keep a place that had no image of its own, a real model copied the scene's picture with its camera view.
  A scene's main picture is that of its first shown shot that has one (`pictureToFollow`): the others keep its place, light and look, or only the
  look where the scene has no `locationId`; the main one follows none, so drawing it again, then the others, gives a scene another look. Whatever
  starts several pictures (story batches, productions, the web's queue, `run_app_project`) asks `pictureToWaitFor`, so the main one is made first; when it
  fails the next leads, and after two failures none waits. Never followed: a video's closing card, pictures about to be made again (`outdated`), and,
  on a user's own channel (`mayTakeNone`, it may take no images), the scene's picture alone. Black Forest Labs charges us for each reference image. A shot's `keyframeAssetId` is the picked one (`story_shots.keyframe_asset_id`, set with
  `PATCH /v1/stories/:id/shots/:shotId` `{version, keyframeAssetId}`; a script PUT keeps it) while that file exists, else the newest
  finished take. "Make missing keyframes" starts them from the phone 3 at a time (the server allows 4 active jobs per user;
  `RATE_LIMITED` waits and retries), so the batch stops if the screen closes.
  Voice lines and the animatic (Storyboard step, `src/components/storyVoice.tsx`): a shot's line is its voiceover, then its
  dialogue without the speakers' names (`shotVoiceLine`). `POST /v1/stories/:id/shots/:shotId/voice` (202) reads it in the story's
  voice (`style.voice`, default `calm-woman`) as an audio take (target `voice`); a shot's `voiceAssetId`/`voiceSec` are the newest
  finished take whose text and voice still match, so editing the line or changing the voice asks for a new one, and changing back
  reuses the old one. `POST /v1/stories/:id/animatic` (`{resolution?}`, 202) renders `animaticPlan`: each shot with a keyframe as a
  zooming still held for its length (longer if its line runs over), its line laid over it and captioned; shots without a keyframe
  are left out. It is an ordinary render (take target `animatic`, costed like `/v1/renders`) and lands in the Library. Without
  caption support the server makes it without captions. "Read missing lines" shares the keyframes' start queue on the phone.
  Clips & export (phone step 5, `src/components/storyClips.tsx`): `POST /v1/stories/:id/shots/:shotId/clip` (`{modelId?, note?}`, 202)
  animates the shot from its keyframe (`firstFrameAssetId`) as a video take (target `clip`) on `storyVideoModel()` (an enabled
  `image_to_video_first` model, fast tier first; the script snaps shot lengths to it), `clipPrompt` from the shot, at the shot's length
  snapped to the model's and its first resolution (`shotClipCredits` prices it), without audio. A shot's `clipAssetId`/`clipSec` are the
  picked clip (`story_shots.clip_asset_id`, `PATCH …/shots/:shotId` `{version, clipAssetId}`) while it exists, else the newest finished
  clip made from the current keyframe; picking another keyframe lets go of a picked clip. `POST /v1/stories/:id/render` renders
  `storyRenderPlan`: like the animatic, but shots with a clip play it at its own length (take target `render`, `story.render`).
  "Make missing clips" names the total price before starting a server-managed Story batch.
  Finishing: a shot whose `transition` is `continue` starts from the last frame of the clip before it: once that clip exists,
  the clip route reads its last frame with FFmpeg (`JobService.lastFrame`, saved once per clip as the user's image, `model_id`
  `last-frame`) and picks it as the shot's keyframe, so the phone queues it after that clip (`ready` in the start queue). A
  `crossfade` shot dissolves into the render (`crossfade` on a render clip, overlapping by up to `CROSSFADE_SEC`; `renderTimeline`
  keeps captions and prices on the shorter timeline). `style.musicAssetId` (the user's audio upload) plays under the animatic and
  render, ducked under the voice lines (`music.duck`, a sidechain compressor). Every render is levelled to `LOUDNESS_LUFS` (-16) in
  two passes: a measuring run (`loudnorm` print only), then a fixed gain (`loudnessGainDb`; silence stays as it is). Peaks that then pass `TRUE_PEAK_DB` are turned down for a moment,
  by `MAX_LIMIT_DB` at most, so one bang doesn't keep a whole video quiet (server: `alimiter`; browser and phone: `limiterCurve` in story-render, worked out from the whole sound so that its chapters fit). The render card
  offers 1080p and shows `spentCredits` (every charged take of the story) and the cost per finished minute (`storyMinuteCredits`).
  Credit packs (`/v1/billing/*`) sell through Stripe Checkout with `STRIPE_SECRET_KEY` (use an `sk_test_` key; payments that
  clear later need the webhook: `stripe listen --forward-to localhost:8787/v1/billing/webhook` and its `STRIPE_WEBHOOK_SECRET`);
  without a key a mock adds the credits without paying. Refunds and disputes take credits back in proportion to the money
  (`purchases.refunded_credits`, `disputed_credits`; `refundPurchase(id, share)`, `disputePurchase(id, share)`, where a won dispute is
  share 0 and returns them), so the webhook also needs `charge.refunded`, `charge.dispute.created` and `charge.dispute.closed`. A purchase
  stays `paid` until all its credits are taken. Signup credits are given once per address, `+tag` ignored (`signup_grants`, `emailHash`).
  In the phone apps the same packs sell as in-app products `credits_<credits>` through RevenueCat (`apps/api/src/iap.ts`,
  mobile `src/purchases.ts`, Profile → Buy credits): credits arrive only by RevenueCat's HMAC-signed webhook
  (`REVENUECAT_WEBHOOK_SECRET`, `POST /v1/billing/store/webhook`), and a refund takes them back. Without the secret, development
  sells through a mock (`POST /v1/billing/store/mock`). Only a development or store build with `EXPO_PUBLIC_REVENUECAT_IOS_KEY`/
  `_ANDROID_KEY` can buy from a store; Expo Go and the web can only buy from the mock. API tests: `setup({ storeBilling })`.
  Sign-in: Supabase Auth when `SUPABASE_URL` is set (API) and `EXPO_PUBLIC_SUPABASE_URL` + `_PUBLISHABLE_KEY` (mobile `.env`);
  otherwise a dev stub (`Authorization: Bearer dev_<id>`) that production refuses. The email OTP template is in `supabase/templates/`.
  Account deletion (`DELETE /v1/me` with `{"confirm":true}`, session only; `apps/api/src/account.ts`) stops open jobs, deletes the
  user's rows and files, and keeps a tombstone `users` row (`deleted_at`, `email_hash`; paid purchases stay). It deletes the
  Supabase sign-in only with `SUPABASE_SECRET_KEY` (local: `SECRET_KEY` from `supabase status -o env`); without it the sign-in
  stays and signing in again is refused. One file goes with `DELETE /v1/assets/:id` (mobile: Library item → Delete; MCP
  `delete_asset`): the row first, then the bytes; `ASSET_IN_USE` while an unfinished job uses it. Files made from it keep its id in
  `parentAssetIds`. API keys and connected apps may delete only files they made (`assets.api_key_id`). Reports (`POST /v1/reports`, mobile Library item → Report this) land in `content_reports`;
  review them with `SELECT * FROM content_reports WHERE status = 'open'`.
  Stored files are cleaned up through `blob_cleanup` (`apps/api/src/cleanup.ts`): `services.blobs` notes every key before
  writing it (reason `write`, due after `WRITE_GRACE_MS`; saving an asset or sync row clears the note), and deleting an asset,
  an account or a replaced sync file records its keys in the same transaction (reason `delete`). A sweep every minute removes
  due keys that no `assets`/`sync_objects` row names, retrying failures with backoff (timings are the `CLEANUP_*` settings in
  `.env.example`); the System page shows the backlog. Any new
  table that stores keys must be added to `referencedBlobKeys`, or the sweep would remove its files. `baseBlobStore()` unwraps the storage.
  Storage credits (`apps/api/src/storage-billing.ts`, contracts `storage.ts`): files an account keeps past `STORAGE_FREE_MB` (2048) cost
  `STORAGE_CREDITS_PER_GB_MONTH` (5), off unless `STORAGE_BILLING_STARTS` (an ISO date) is set; before that date the apps only announce it.
  Hourly, `meterStorage` adds a day's use to `storage_meters` (each file from when it was saved; temporary files never) and every 30 days takes the
  whole credits (ledger reason `storage`), at most what the account has: the rest isn't owed, and files are never deleted for it. Without credits,
  new files past the free amount get `STORAGE_NEEDS_CREDITS`. Every route that saves a user's file asks `StorageBilling.checkRoom` first; results of
  paid jobs are always saved. `GET /v1/storage` gives use, limit and price (web: Library → In my account, `cloud-files.tsx`, which also deletes
  files; phone: Profile; agents: `get_account`). The limits (`ASSET_QUOTA_MB`, `ASSET_QUOTA_PAID_MB`) still apply.
  Temporary files: a generation with `keep: false`, or an upload to `POST /v1/assets?keep=false`, gets `assets.expires_at`
  (now + `TEMPORARY_FILE_TTL_HOURS`, default a week). It stays out of `GET /v1/assets` (the Library), its client deletes it once
  it has it, and the sweep deletes any left (`deleteExpiredAssets`, skipping files an unfinished job uses). The web app sends both.
  `PUT /v1/sync/*` streams the body to storage (`putStream`: 1 MiB disk writes, or S3 multipart in `S3_PART_BYTES` parts), so it
  must stay off `bodyLimit`, which buffers bodies without a length; asset uploads are still read whole (moderation, previews).
  Backups and restore drills: `deploy/RESTORE.md`; `pnpm --filter @fantasmai/api restore-check <url> [--source <url>] [--files [N]]`
  checks a restored database without changing it (`apps/api/src/restore.ts`). Never run a full API on a drill copy of live data.
  Push notifications: a job asks for one with `notify: true` (the phone sets it for Quick Clip and the Short Story render); when the
  runner finishes it, `apps/api/src/push.ts` sends one per phone through Expo's push service, in that phone's language
  (`common:push.*`), opening `/asset/<id>` (canceled jobs send nothing). Phones register at `PUT /v1/push/devices` (`push_devices`
  table, session only). The phone needs the EAS project id (`eas init` writes `extra.eas.projectId` to `app.json`); without it, on the
  web, and in Expo Go on Android (no push since SDK 53) push is off and Profile hides it. iOS Expo Go works: test taps with
  `xcrun simctl push <udid> host.exp.Exponent file.apns` (payload `aps.alert`, `body` = the data, `scopeKey` = the project's
  `extra.scopeKey` from the Metro manifest). API tests use a fake sender (`setup({ pushSender })`).
- Admin portal (`apps/admin`, Vite + React, the "admin" entry in `.claude/launch.json` on port 3200; types in contracts `admin.ts`):
  staff read and act through `/v1/admin/*` (`apps/api/src/admin.ts`, `AdminStore` queries apart from `Store`). Only a session
  (never an API key or connected app) of a staff account gets in: `ADMINS` (comma-separated emails or sign-in ids, e.g.
  `dev:admin01`) are always admins; admins give others `users.role` `admin` or `operator` (`ROLE_PERMISSIONS`: operators read,
  suspend, stop jobs and close reports; admins also adjust credits and name staff). Every text request is logged with its tokens in
  `text_requests` (written by `settleHold` with the charge); media usage comes from `jobs`/`job_tasks`. Dashboards bucket days in
  the browser's time zone (`?tz=`). A suspended account (`users.suspended_at`) gets `ACCOUNT_SUSPENDED` on every route, keys
  included. Staff changes (credit `adjustment` entries, suspensions, roles, stopped jobs, closed reports, removed files) go to
  `admin_actions` in the same transaction. Admins can turn a configured model off (`disabled_models`, permission `models`,
  action `model.toggle`); the catalog rereads it at most every 5 s (`catalog.refresh()`), so other instances follow within
  seconds. Log routes filter by `from`/`to` (dates in `tz`) and export CSV with `?format=csv` (ids only, at most 5,000 rows).
  Jobs and text requests keep `provider_cost_microusd`; `apps/api/src/spend.ts` logs an error when the last 24 h of it runs above
  `SPEND_ALERT_RATIO` × the 7-day daily average and `SPEND_ALERT_MIN_USD`. Without `VITE_SUPABASE_*` in `apps/admin/.env` the portal uses the dev sign-in; the
  "api-dev-sign-in" + "admin-dev-sign-in" launch entries run both against a throwaway PGlite with `ADMINS=dev:admin01`. "web-dev-sign-in"
  (port 3103) is the Cloud-mode web against the same API; it has no Supabase to sign in with, so put a session whose `access_token` is
  `dev_<id>` in `localStorage["fantasmai:auth"]`. "mobile-web-dev-sign-in" (port 8091) is the phone app in a browser against it, signed in by itself.
  Production needs the portal's origin in the API's `CORS_ORIGINS` and `VITE_API_URL` at build time.
- Local Supabase (Auth only; Docker + `brew install supabase/tap/supabase`): `supabase start` / `supabase stop` from the repo root.
  Its `site_url` is the web dev server (`http://localhost:3100`), where OAuth consent happens. After `supabase link` (staging), the
  CLI starts the linked project's service versions from `supabase/.temp/*-version`; if an image tag there doesn't exist
  locally, move `postgres-version`, `rest-version` and `storage-version` aside for `supabase start`, then put them back.
  Config is `supabase/config.jsonc`; tokens are ES256-signed with the git-ignored `supabase/signing_keys.json`
  (first time: `echo '[]' > supabase/signing_keys.json && (cd supabase && supabase gen signing-key)`).
  API `http://127.0.0.1:54321` (publishable key: `supabase status`), Studio :54323, sign-in emails land in Mailpit :54324.
- Web cloud mode: with `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY` in `apps/web/.env` (see `.env.example`) the web
  asks for sign-in and adds a "Fantasmai" model
  channel whose image/video models run on the API with credits (`/v1/generations`; references go up via `POST /v1/assets`;
  Stop calls `/cancel`; pictures and voice lines on the canvas and the Create page survive a reload: the item or record keeps a task id, also the job's
  Idempotency-Key, and `canvas-jobs.ts` follows it as `ModelAdapter.mediaTasks`) and whose text models go to `/v1/chat/completions` (chat and the Create agent through the cloud
  model adapter's `fetchText`). It is the only channel in that mode: own channels and keys aren't loaded, and Settings →
  Channels shows the Fantasmai models instead (`provideChannelSettings()`). Plugin installs are off too. Account menu →
  Add credits opens Checkout, which returns with `?purchase=<id>` (confirmed at startup). Without those
  variables it is upstream's local-only workbench.
  Signed out, `/` shows the landing page (`apps/web/src/cloud/landing/`, texts in `workbench:cloud.landing`) with sign-in one step behind it
  (`PagesThenSignIn` in `sign-in.tsx`); the Recipes page (`/recipes`) is public too, and every other address goes straight to sign-in. An idea typed there waits in sessionStorage and, after sign-in, in the box on Home (Cloud mode),
  or opens as a new Short of zooming still pictures (own keys; `openPendingIdea`, `ideaProject`). The page runs before the workbench starts, so it may import no stores but the theme's. Keep its claims
  true: no invented numbers or reviews, no posting by itself (the app opens the upload page), no promised income. The assistant examples
  (`landing/demo.ts`) name the MCP tools really called, tested against the agent guide; clipping runs only on the user's computer.
  The workspace stays in the browser (upstream's IndexedDB), the only copy: nothing syncs to the account (videos asked for in the box are the account's, not the workspace's). Generations and
  reference uploads are temporary on the server (`keep: false`), and `models.ts` deletes each result's server copy once
  downloaded. Signing out keeps the work; another account signing in is asked to sign in as its owner or remove it
  (`local-data.ts`, `other-account.tsx`). Startup asks for persistent storage (`storage.ts`); Account menu → Back up and
  restore exports canvases and assets in upstream's archive formats (`backup.tsx`). A workspace copy synced before this
  (`/v1/sync/*`) is brought down once per account and browser (`pullCloudCopyOnce`, `sync.ts`) and deleted on request
  (`DELETE /v1/sync`; `GET /v1/sync` gives its size).
  The web's stories (available in both Cloud mode and Own-key mode, `apps/web/src/cloud/stories/`): a page under Tools (`/stories/<id>`; `registerStoriesPage()` keeps the old address
  `/extensions/builtin%3Afantasmai-stories?story=<id>` going) with the script, cast, Storyboard and Clips steps: takes to pick,
  "Make missing keyframes / lines / clips" (one start queue, 3 at a time, `useStartQueue` in `state.ts`), the animatic and the render.
  The web's stories live only in this browser, apart from the phone's: IndexedDB `fantasmai-stories` (`local-store.ts`; other tabs
  hear changes on a BroadcastChannel), as `LocalStory` documents whose files are the workbench Library's assets (`files.ts`).
  `local-model.ts` (pure, tested in `tests/story-local.test.ts`) applies changes and derives the `StoryRecord` the screens read the way
  the server's `toStory` does; `storiesApi` (`api.ts`) keeps the server API's shape over it. Takes (`takes.ts`) are ordinary
  `/v1/generations` jobs with `keep: false` built with the contracts builders; the tab that holds a take's Web Lock follows it, saves
  its file to the Library ("Stories" source) and deletes the server copy, and a take left running is finished on the next visit.
  A "continue" shot's first frame is read in the browser (`lastFrame`, a seeked video drawn on a canvas, saved once per clip).
  The animatic and final render run directly in the browser (`apps/web/src/cloud/stories/render/`, a wrapper around `renderMedia` in `packages/story-render`, which the phone's render page shares): `renderInBrowser` renders in a Web Worker on an `OffscreenCanvas` via Mediabunny/WebCodecs (`H.264` High, else Main, else Baseline, whichever `pickAvcCodec` sees encoding frames; `AAC`; 30 fps; `comment=AI-generated with Fantasmai`), mixing clip sound, voice lines and ducked music on the main thread in `OfflineAudioContext`, burning static or word-by-word animated captions (`captionWordSpans`, `CAPTION_ANIMATIONS` shared from contracts, mirrored by server `captionsToAss` and live `Preview`), and levelling to -16 LUFS (`loudnessGainDb` shared from contracts). Credits are held and settled via session-only `POST /v1/renders/browser` (`Idempotency-Key`, 2 h hold), `/finish` and `/cancel`, recorded in `jobs`/`job_tasks` with `provider = "browser"`; finished MP4s save locally to the Library without uploading clips or results (agent/MCP renders, unless the user lets this browser make them, and phones that can't render, stay on `/v1/renders`). Unavailable browsers (`checkBrowserRenderSupport`) show a notice naming Chrome, Safari and Edge; active tabs hold a `fantasmai-browser-render:<takeId>` Web Lock, screen wake lock, and `beforeunload` guard.
  "From your phone and assistants" (`phone.tsx`, `import.ts`) and unified Cloud Sync (`cloud-sync.ts`: `syncStoryToCloud`, `pullStoryFromCloud`, `syncShortToCloud`, `importCloudStoryAsShort`, `useCloudStories`) synchronize Web Stories and Web Shorts with `/v1/stories` in Cloud mode so Mobile and Codex/Claude MCP projects flow seamlessly between devices; linked copies remember their server source (`importedFrom`, `cloudStoryId`, `cloudSyncedAt`, `metadata.serverAssetId`) without duplicating assets. Back up and restore
  exports stories with their files (`backup.ts`, `stories.json` in a .zip). "Lay out on canvas" builds a canvas from the story's
  Library files with a group per scene (`storyCanvasGraph`, pure, tested) and keeps its `projectId`.
  Timeline (`?view=timeline`, `timeline.tsx`, `preview.tsx`): the story as `storyTimeline` (contracts) lays it out, the one function the
  animatic and render plans are built from, in tracks under an in-browser preview (cuts instead of crossfades). A shot PATCH also takes
  `transition`, `clipTrim` (`{startSec, endSec}` of the clip it has now, null to clear; `story_shots.clip_trim` keeps the clip's id, so
  another clip plays whole) and `hidden` (left out of the animatic and render); `style.captions: false` and `style.musicVolume` (0–1) shape the render.
  `startBrowser()` takes adapter wrappers for this (`packages/workbench/src/startup/browser.ts`), and generate buttons show
  a cost the host provides (`provideGenerationCost()`); keep new cloud behavior in `apps/web/src/cloud/`. To try two devices in one browser, also open `http://device-b.localhost:3100` (separate storage).
- Own-key mode (`apps/web/src/cloud/mode.ts`, `apps/web/src/cloud/stories/own-key.ts`): selectable from the Sign-in screen
  ("Use your own API keys") or top-bar account/mode menus (`localStorage["fantasmai:mode"] === "own-key"`, reloads on switch).
  Runs Canvas, Create, and full Stories creation/drafting/takes/free browser renders directly against the user's configured
  workbench channels (`createBrowserChannels`, `createBrowserModels`) using shared prompt builders in `@fantasmai/contracts`
  (`story-prompts.ts`), with zero credit charges and zero requests to the Fantasmai API or Supabase Auth (no eager top-level
  import of `auth.ts`). Upstream's sponsor list is removed (don't bring it back when merging upstream): a channel without models shows
  a plain form (base URL, key, fetch or type a model name) plus `HostFeatures.channelSetupNotice`, here the button back to Fantasmai's models;
  Cloud mode's Settings → Models & Pricing has the reverse button and Buy credits (`model-settings.tsx`). Shares the browser IndexedDB workspace and local storage config with Cloud mode; if a cached Cloud
  session exists in `localStorage["fantasmai:auth"]`, third-party plugins (`cloudPlugins`, `builtin:plugins`) stay locked until
  the user explicitly signs out locally or via Cloud mode.
- Agents (Codex, Claude, ChatGPT, Cursor, scripts) use an account through personal API keys (`fm_…`, Assistants → keys;
  `/v1/api-keys`, managed from a session only) with an optional credit cap per key and an optional expiry (`expiresInDays`,
  1–365; none when left out, while the web form preselects 90; `API_KEY_EXPIRED` after it, and a PATCH renews it). A key reaches
  only the agent routes (`KEY_ROUTES`/`apiKeyMayUse` in `apps/api/src/agents.ts`): agents can make media/speech/renders, create and draft
  stories (`POST /v1/stories`, `script/draft`, `shots/draft`), generate character/location sheets (`sheets`), and start takes (keyframes, voice
  lines, clips, animatic, render), while the REST edits/deletes (`PATCH`, `PUT /script`, `DELETE`, `batches`) stay session-only. The MCP
  server is `POST /mcp` (stateless Streamable HTTP): `apps/api/src/mcp.ts` (instructions, account, generation, shorts, render, jobs, prompts),
  `mcp-files.ts` (find, look at and add files) and `mcp-stories.ts` (everything a story needs), over `mcp-common.ts`: every result says what to do
  `next` and every refusal carries a `hint` (`errorHint`), so add both to a new tool. Agents can do in MCP what people do in the Stories pages, except delete a story:
  `save_story_script`, `update_story`, `update_story_cast` and `update_story_shot` go through `StoryEdits` (`story-edits.ts`), which reads the story, applies the change and
  tries again if someone else changed it meanwhile (so agents never handle `version`), keeping the ids, and so the takes, of what isn't named; removing or
  changing something locked needs `locked: false`. `make_story_takes` makes all missing takes of one kind as an ordinary story batch, charged to the key
  (`story_batches.api_key_id`), and `get_generation`/`cancel_generation` take its `sb_…` id. A sheet counts only once `update_story_cast` puts it in `refAssetIds`.
  `get_story` answers a compact view (`story-view.ts`) with what is missing, its price (`missingCredits`), what is wrong with a shot (`problem`) and the next step; changes to one shot
  or person answer only that (`viewChange`), and jobs only what an agent needs (`agentJob`). `storyRenderWarnings` (contracts) names lines without a voice or cut off.
  Whole videos (`productions`, part 2 of `AGENT_PLATFORM_PLAN.md`): `plan_video`, `start_video`, `get_video`, `change_video`, `stop_video` (`apps/api/src/mcp-productions.ts` over `productions.ts`, `production-store.ts`; kinds and
  defaults in contracts `productions.ts`). A production is an ordinary story that the job runner makes by itself (`advanceAll`: cast, pictures, voice, clips, render, check), so nothing depends on the chat. All its state is in the table; a server works on one
  only while it holds its lease, and each part's idempotency key names the run and the try, so two servers never pay for a part twice. Its limit counts from the plan's first start (`state.base`): jobs, holds and credit entries carry `production_id`, and
  `Store.productionAllows` refuses a hold that would pass it. What doesn't fit becomes a moving picture; a failed part gets one more try, a refused shot new words once. Above `ASK_AGAIN_ABOVE_CREDITS` it waits once with the pictures. Plans take ids an assistant made up and places only a scene names (`withOwnNames`); `scriptWarnings` says which shots can't be shorter and why (a shot lasts at least the video model's shortest clip). Anything new it pays for must carry the `productionId`.
  The web's box (release 1 of `REDESIGN_PLAN.md`): one sentence on Home becomes a production, through session-only `/v1/videos` (`apps/api/src/videos.ts`, `VideoService`; shapes in contracts `videos.ts`). `POST /v1/videos` needs an `Idempotency-Key` and answers at once with status `writing`: the job runner writes the plan
  under the same lease (`ProductionService`, `state.writing`), charged like any draft; nothing else is made before `/start` names a `maxCredits`. `GET /v1/videos/:id` takes a `pv_…` or `st_…` id and holds with `?since=<updatedAt>&wait=`, so `updated_at` moves only when something changed. `marks` keeps what the user posted where. What had to change is a code
  (`warnings`, texts in `common:videoWarnings`), not a sentence. Web: `apps/web/src/cloud/create/` (the box and "Your videos", Cloud mode's Home; `wish.ts` pure) and `cloud/video/` (`/made/<st_…>`: `page.tsx`, `strip.tsx`, `post.tsx`, `state.ts` pure and tested, `api.ts` follows it). `fm.css` holds the new look, only inside `.fm`.
  Changing a finished video: `POST /v1/videos/:id/change` (`changeVideoRequestSchema`, with an `Idempotency-Key`; `video/change.tsx`, `waysToChange` and `changeRequest` in `state.ts`) makes a new version, an ordinary production with `plan.versionOf` and `versionNumber`, and answers its price; the version before stays and keeps playing. `copy()` in `productions.ts`
  takes over every take that still fits (`story_takes.copied`: pictures, clips, voice lines with the same words and voice), so only what changed is paid for. Lists show one row for all versions (`asOne`: the one that waits for an answer, else the newest that wasn't stopped and didn't fail).
  Again and better (release 5): everything a text model writes for a video beside its plan is in `apps/api/src/video-writer.ts` (`VideoWriter`; prompts and forgiving parsers in contracts `video-writer.ts`, tested), charged like any text and paid once per `Idempotency-Key` (`sendOnce` in `wish.ts` keeps it until answered). Session-only routes under `/v1/videos`:
  `ideas`, `like`, `finish`, `:id/rewrite|openings|understand|format|translate`; `create` takes `after` (the next episode) and `format`. `understand` changes nothing: its answer is filled into the page's own choices (`understoodAs`) for the user to check before the price. A translation is a version (`plan.inLanguage`) with the old pictures and clips.
  Covers (`video/cover.tsx`, `POST /v1/videos/:id/cover`, free): `BrandService.cover`, the same as `make_cover`, over the picture of one shot and in the look that is on the video (`plan.brand`), never simply the usual one. The newest is noted in `marks.coverAssetId` and answered as `cover`, an assistant's too. `covers` in the list says whether the server can draw words (FFmpeg with libass).
  A plan much like another video of the user says so before it is paid for (`like` on a video, `resemblance` in contracts `formats.ts`). Web: `video/again.tsx`, `video/plan-parts.tsx`, `create/formats.tsx`. "Make one like this" needs FFmpeg on the server and judges by pictures and cuts only; the uploaded file is deleted afterwards.
  Several looks: an account has named looks, one of them `usual` (`/v1/looks`, session only; web `/looks`, `cloud/looks/`); `save_brand` takes `name` and `usual`, `plan_video` `brandName`.
  Browser notifications: `WEB_PUSH_*` (pair from `pnpm --filter @fantasmai/api web-push-keys`; `apps/api/src/web-push.ts`, table `web_push_browsers`), sent from `push.ts` when a video is done or waits. In the browser `cloud/push.ts` and `packages/workbench/public/push-sw.js`, whose scope is `/push/` so that it never handles pages. Signing out turns them off.
  Photos in the box (`create/photos.tsx`, up to `MAX_VIDEO_PHOTOS`): uploaded as they are added, named in `photos`, and put on a cast member that every picture is drawn after. New pictures are drawn, so the page says to compare them. Off in production unless `VIDEO_PHOTOS=1`; `GET /v1/videos` tells the web.
  A script from another chat (`create/paste.tsx`): `splitScript` (contracts `script-split.ts`, labels per language in `script-labels.json`, shared with Shorts) reads it in the browser, and `script` in `createVideoSchema` makes the plan from exactly those words, without a text request or a charge.
  The shell (web, Cloud mode, `apps/web/src/cloud/shell/`; release 4 of `REDESIGN_PLAN.md`): `HostFeatures.shell` replaces the workbench's sidebar and top bar (`user-layout.tsx`), and own-key mode keeps those and its Home. The menu is Create, Projects, Library, Assistants, Learn and Tools; on a phone four tabs, with the rest under Profile (`/profile`).
  `state.ts` (pure, tested in `tests/shell.test.ts`) says which entry an address lights up and what Create shows: a new page needs its address there and in that test. The editors are under `/tools`, which is in the menu only for those who made something by hand or opened one (`tools-shown.ts`), else in the account menu. An open canvas fills the screen, with the credits and account in its own bar.
  Create (`create/page.tsx`): what needs an answer, the box, what is being made, what is ready to post, the last projects, ideas. The list of videos is asked for once for the whole app (`video/api.ts`). `theme.css` puts the `.fm` colors on the workbench's own tokens, so use tokens, never fixed colors; `startTheme()` follows the device until the user picks one, as the inline script in `index.html` does before.
  Say Library, never Assets, and Create, Projects, Tools… as `nav.*` and `cloud.tools.names.*` name them, in tool texts, the guide and the skills too.
  Projects (web, `/projects`, both modes, `apps/web/src/cloud/projects/`): one list of everything, in the account and in this browser. `merge.ts` (pure, tested) joins copies and versions into a row; `state.ts` reads the stores and renames, deletes and copies. With own keys it asks the server nothing. A new kind of project needs an entry there and in the backup.
  Backup: "Back up everything" (`backup-all.ts`, `packEverything`/`restoreEverything`; `backup-records.ts` pure, tested; `zip.ts` stores without compressing, over 4 GB too) puts every store and its files in one .zip. Restoring puts back what is missing under its old id and changes nothing that is there, so doing it twice is harmless.
  After something the user did, call the hook's `show`: it starts following afresh. A story that isn't a production falls back to the old `/made` page. An idea from the landing page waits in the box; with own keys it still opens as a Short.
  Extras of a plan (part 5): `template` (contracts `video-templates.ts`, the web's eight), `openings` (kept in the plan with the script's own as number 1; `start_video` `opening` puts one in shot 1 before the price is set), `season`/`episode`/`previousVideoId` (contracts `seasons.ts`) and
  `change_video` `copy` (same pictures, another version; shot ids are mapped to the copy's). `check_video` is `retentionReport` in contracts `retention.ts`, the web's retention coach too: change the rules there. The web's Shorts take templates, season prompt and rules from contracts and keep only their texts and stores.
  The user's look (`save_brand`, table `brands`, `apps/api/src/brand.ts`, `mcp-brand.ts`; shapes and `brandMark` in contracts `brand.ts`): what the user asks for goes first, then the brand, then format or template, then the kind. Handle and logo become the story's `style.watermark` and `style.logoAssetId` and the render request's `logoAssetId`, drawn where
  `brandMark` says in server, browser and preview alike. The closing card is an ordinary last shot of 2.5 s with a drawn picture, named by the plan's `cardShotId`, so that it never becomes a clip or counts as a slow shot. Pictures with words (cards, `make_cover`) are laid out in `cards.ts` (pure, tested) and drawn by FFmpeg with libass
  (`Renderer.drawPicture`); without libass (Homebrew's FFmpeg) there is no card, a warning says so, and `make_cover` is refused. Online tools may be at most 63 (tested).
  "Make one like this" (part 3): a *study* is what was measured of a video, a *format* what the assistant says about it in general words, both in contracts `formats.ts` (schemas, `makeFormat`, `formatOutline`, `formatWarnings`); neither holds a word or picture of the original, only
  fingerprints of its word runs (`copiedWords`: 8 words, 16 characters in Chinese and Japanese) and marks of its pictures (`isSamePicture`), kept only when `whose` is `someone_else`. `CutFinder` (contracts `cuts.ts`, fed 32x18 frames) finds the cuts in the browser and with FFmpeg alike;
  its ten made videos are in `packages/contracts/tests/helpers/cut-videos.ts` (run them after any change there). On the computer: `study_video` (`apps/local-agent/src/study.ts`, any length; over 30 minutes the pictures are looked at in parts), kept with formats in `~/Fantasmai/formats` (`formats.ts`; ids `st_…`, `f_…`).
  In the account: `study_upload` (`apps/api/src/formats.ts`, `mcp-formats.ts`, table `video_formats`, where a row without `format` is a bare study), hidden in the local app. `save_format` there passes the local study along (`study`, hidden from assistants). `plan_video`'s `formatId` sets length, shape, captions and music.
  The rules are in the tools: `refuseCopies` (words; and `Moderator.checkCopying` for real people, characters, songs and logos, only when following someone else's video, open when the check fails), `refuseOthersPicture` (every picture a key uploads), `refuseOthersVideo` (`useClip`). Without an account only words, files and pictures are checked.
  A caption's `spokenSec` is how long its voice takes, so the lit word follows the voice in browser, server and phone renders alike. New tools are MCP-only where they can be: GPT Actions allow 30 REST operations.
  Long videos (part 6): `RENDER_LIMITS` (25 min, 300 clips) is what a user's computer joins, `SERVER_RENDER_LIMITS` (5 min, 60 clips) what our server, phones and Shorts do, `MAX_CLIP_SEC` the longest file for uploads, server studies and code clips, `STORY_LIMITS.maxTargetSec` (20 min) what may be planned. Ask `fitsServer`, never a number.
  A render that doesn't fit is a device job that never falls back (`createRender`, issue `needs_computer`); a production then waits with `"computer"` until a web app is connected. The picture is one encode from start to end, never parts put together. Only the sound comes in 30 s chapters (`mixSound` in `packages/story-render/src/audio.ts`,
  volume measured over the whole first); anything new in the mix must give the same sound whichever chapter it falls in (`tests/browser/sound.test.ts` in the local agent compares them). In the web app long renders are written to disk (`stories/render/disk-file.ts`), so call the result's `discard` once it is saved. `apps/local-agent/bench/long-render.ts` measures time and memory.
  Shared with the apps, in contracts: `CAPTION_LOOKS` (named caption styles) and `builtin-audio.ts` (the built-in music and sound effects, synthesized; `add_music`, `add_local_music`,
  the web's Shorts). `agent-prompts.ts` holds the MCP prompts (`make_short`, `make_story`, `clip_long_video`…), which some assistants show as commands.
  Tests keep instructions under 4,000 characters and descriptions under 2,000 (clients cut them), and check that prompts and the guide name only tools that exist where they are read.
  `GET /v1/openapi.json` describes the REST side for GPT Actions, and a test keeps its operations equal to `KEY_ROUTES`. `POST /v1/generations` takes an
  `Idempotency-Key`, `GET /v1/generations/:id?wait=50` long-polls, and `POST /v1/assets` also takes JSON `{url}` (public
  addresses only, `remote.ts`) or `{data}` (base64). The platform only makes media; agents post to social networks themselves.
  Assistants (web, `/assistants`, `apps/web/src/cloud/assistants/`; `state.ts` pure and tested) is where they are connected, asked and limited: `?connect=<claude|chatgpt|gemini|grok|other>` shows one path, and `#this-browser` (`APP_PAGES.assistants`) the switches. Claude's form opens filled in (`claudeConnectorLink`). An assistant is "connected"
  only after its first request; the page asks every few seconds until then. A new one starts with a limit of 100 credits, also on the consent page. Disconnecting stops the videos it is making (`openOfKey`). "Ask in Claude" on Home copies the request and opens the chat, never putting the user's words in an address; the slip on Home goes once that assistant's plan is there.
  Notes for an assistant (`marks.notes`, `video/notes.tsx`): the user leaves changes on a video's page, `get_video` answers them as `userNotes`, and `change_video` with `notesDone` clears them. `show_video` keeps its caption and hashtags as the video's post text (`marks.post.by`), never over what the user wrote.
  Lessons (web, `/learn` and one `LessonSlot` a screen, `apps/web/src/cloud/learn/`): `LESSONS` in contracts `lessons.ts`, texts in `workbench:cloud.lessons`, which name buttons with `$t(…)` so that they follow the app. Three drawn steps each (`pictures.tsx`, no words in them) until a film is added to `lesson-films.json` in contracts (data only, checked by `lessonFilmsSchema`: address, length, chapters), with captions in its language and English under `/lesson-films/`. Without a film nothing says one is coming.
  `VITE_DOCS_URL` adds the link to the tutorial.
  `apps/web/src/cloud/agent-setup.tsx` has the paths of assistants that live in a terminal or an editor, each ending with a question that costs nothing; what people paste comes from
  `agent-setup-commands.ts` (pure, tested). `Fantasmai.mcpb` stays under Advanced on Claude's own path with its warning explained, since Claude Desktop
  warns before installing any extension from a file. Buttons in other companies' apps are named in English, as those apps show them; check their docs before changing a step. The example sentences under it
  (`cloud.agents.promptPresets`) are plain requests, the same in the tutorial.
  `agent-plugins/fantasmai/` is one plugin for Claude, Codex and ChatGPT: `plugin.json` (the only manifest written by hand; its version is everyone's) and eight skills with examples. `pnpm agents:skills` writes
  `skills/fantasmai/references/tools.md` from the real tools; `apps/agent-evals/tests/skills.test.ts` checks that every tool, input and example call in the skills is valid, so run both after changing a tool.
  Gemini, Grok and Muse are set up in the same places: `ASSISTANT_PAGES` (contracts) has the pages where chats take the address, also for the phone's card (`agentPrompts.tsx`). Gemini passes on no `structuredContent` and documents no path-style `$ref`,
  so `listWithoutRefs` (`mcp.ts`, `withoutRefs` in contracts) writes every tool input out in full, and all of an answer must be in its text. The Gemini app takes one skill per upload (`geminiSkill` in `pack.mjs`: the other skills become `<name>/guide.md`);
  Antigravity and Gemini CLI install the unpacked plugin (`gemini-extension.json`); Grok Build doesn't fill in `${PLUGIN_ROOT}`, so it gets commands; Muse has no form for an address and is asked in its chat.
  Money rule, in the guide, the instructions, the prompts and the skills alike: at most one question, with the price; none when the user named a budget and the plan fits; once more above `ASK_AGAIN_ABOVE_CREDITS` before clips.
  The card in the chat (part 7): `apps/api/src/video-card.ts` with its page in `video-card/` (`card.js`, plain script that may import nothing, checked by `tsc -p src/video-card`; texts from `common:card`). An MCP Apps page for Claude and ChatGPT alike, shown by `plan_video`, `change_video`,
  `start_video` and `show_video`, not by `get_video`, which is polled. What only the card needs goes in the result's `_meta` (`runForCard`). It may load files only from where `sign` points. Its address holds a hash of the page. It never offers credits, and no tool text may either (tested). See every state with the "card-preview" launch entry
  (port 8795, against "api-dev-sign-in"; `?state=`, `?locale=`, `?theme=`, `?width=`). The local app takes the card, `show_video` and `show_files` out. Every online tool declares an `outputSchema` (`declareAnswers`) except the guide and those that answer with pictures.
  Showing results: whatever a tool finishes carries `link`, its page in the web app (`madeAddress` in contracts, `/made/<a_…|job_…|st_…>`, `apps/web/src/cloud/made/`; `made.ts` is pure, tested), which goes on working while a file's signed `url` runs out; it shows only the signed-in owner's things. A started video has it from the beginning.
  `show_files` puts single pictures, clips and voices in the same card. The card's follow-up buttons (`choicesAfter`, texts `card.after`) say a sentence in the chat with `ui/message`. The last message ends with one question with choices (`askWhatNext`, part of `agentHandOver`): add both to a new tool that finishes something.
  On the computer `open_app` also opens a file in the user's own player (`file`, only names in `PLAYED`, since the system goes by the extension) or such a page (`made`), and `adviceHere` turns the server's advice about cards into that.
  ChatGPT's directory: `pnpm agents:pack --recording-url …` also writes `chatgpt-directory.zip` from `agent-plugins/chatgpt-directory.json` and `common:chatgptDirectory`; steps in `deploy/fly/README.md`. `VITE_REVIEW_EMAIL` signs in with a password on the web, as on the phone.
  `apps/local-agent/pack.mjs` (`pnpm agents:pack --api-url … --web-url …`) makes what people install: `Fantasmai.mcpb` (Claude Desktop, which brings Node; texts from `common:desktopFile`), `fantasmai-plugin.zip`,
  `claude-plugins.json` (the list Claude Code installs that zip from by its checksum; needs `VITE_WEB_URL`) and `dist/plugin-repo/` (for a public repository, which Codex and claude.ai's marketplace need; name it in
  `VITE_AGENT_PLUGIN_REPO`). The web build runs it and serves the first three. An empty key field arrives from Claude Desktop as `${user_config.api_key}`, which `Cloud.fromEnv` reads as no key.
  `apps/agent-evals` says 12 everyday prompts to a real assistant against a practice server and scores what it made: `pnpm agents:eval [--agent codex|claude] [--only 1,5] [--no-skills]`. No credits, but it uses the
  assistant's own plan and takes about 10 minutes. The skills and the guide may not mention the prompts' subjects (tested), or the score would mean nothing.
  What Fantasmai can do, for agents, is one text: `agentGuide(topic, mode)` in contracts `agent-guide.ts` (hosted and local `get_guide`,
  `GET /v1/agent-guide`, the site's `/llms.txt`). Tests check it names every tool, so a new tool or app feature needs a line there.
  Local agent (`apps/local-agent`): a stdio MCP server the user's assistant starts on their computer, built into one file
  (`pnpm --filter @fantasmai/local-agent build` → `dist/fantasmai-local.mjs`) that the web build serves at `/fantasmai-local.mjs`
  (`apps/web/vite.config.ts`) and Assistants → On this computer explains. It notes the user's files where they are (`library.ts`, media only, by
  their bytes; `~/Fantasmai` or `FANTASMAI_HOME` holds the list, downloads and videos), downloads direct public links (`download.ts`, the API's address
  checks in `apps/api/src/public-address.ts`), and renders with `renderMedia` in the computer's Chrome or Edge, headless with an empty profile
  (`browser.ts`, page in `host/`, served on 127.0.0.1 under a random path). `plan.ts` (pure, tested) turns an agent's edit into a render request.
  Local renders cost no credits and need no account. With `FANTASMAI_API_KEY` and `FANTASMAI_API_URL` the hosted tools are passed through
  (`cloud.ts`) and cloud files can be saved and rendered here. Nothing may write to stdout but MCP. `test:browser` runs the built file with
  the real browser (Windows, macOS; not in CI: Chrome on Linux has no AAC encoder). In commands shown to users quote `"--"`: PowerShell drops a bare one.
  What runs here is the user's choice (`performance.ts`, `computer-tools.ts`, kept in `~/Fantasmai/performance.json`): `index.ts` tests the computer once in the background after connecting (half a second of the processor in worker threads,
  then the render page's `measure` job, in line with the renders through `LocalJobs.quietly`), `adviseServices` (pure, tested) turns that into options for `captions`, `clips` and `videos`, and real work replaces the estimates (`Computer.measured`). The first long job
  answers `started: false` with the question instead of starting (`chosenOr`); a plan carries it as `thisComputer`. A new long-running tool must call `chosenOr` and follow the choice. Never keep an answer waiting for the test (`testSoon`; assistants give up after a minute). Raise `TEST_VERSION` when the test changes.
  Only finished videos have an online version; say so rather than offer one for captions or clips. Tests save a choice first.
  AI clips on the user's graphics card (`generate_local_video`, a shot's `ai` in `own-videos.ts`; service `aiClips`, asked about only where the card is strong enough): `graphics.ts` finds the card, `comfy.ts` talks to the ComfyUI the user installed and opened (127.0.0.1:8188/8000, or `FANTASMAI_COMFYUI_URL`),
  `video-models.ts` (pure, tested) has the models with their files, needs and graphs, which are ComfyUI's own templates, and `ai-clips.ts` the steps. We never install it or download models: the answer (`started: false`) tells the user how. MiniMax H3's licence excludes the US, the EU, the UK and South Korea, so it is never recommended by itself and refused
  until the user has accepted it (`acceptsLicence`, kept in `performance.json`); a new model with conditions sets `notIn`. `SaveVideo` must be asked for `mp4` and `h264`, which old and new ComfyUI versions both take.
  The five whole-video tools are here too, listed first. With an account (`account-videos.ts`) they wrap the hosted ones: local videos stay here (`videoOnComputer`), photos and sounds are uploaded once and named in `uploaded`, and a follower joins the finished
  parts at `joinOn: "computer"` in the size the user chose (`joinsAt` picks the server for those who prefer it), says so every minute (`joiningOnComputer`) and reports it (`joinedOnComputerSec`); if this app is gone the server joins it, unless it plays the user's own files. These inputs are hidden from assistants (`describe`). `view_files` is wrapped as well, so it shows files that are here (`m_…`).
  Without one (`own-videos.ts`, ids `v_…`, plans in `~/Fantasmai/video-plans`) an assistant writes shots of local files, `find` (Wikimedia Commons) or `html`. A search that wasn't answered (`SearchUnavailable`) is never reported as nothing found.
  The app link (part 4 of `AGENT_PLATFORM_PLAN.md`): assistants work in the user's open web app, on canvases, Shorts, Stories and clips (ids `canvas/…`, `short/…`, `story/…`, `clips/…`, files `file/…`). Shapes, limits and addresses in contracts `app-link.ts`; on the server `app-link.ts` (tables `app_links`,
  `app_commands`) and `mcp-app.ts` (`list_app_projects`, `read_app_project`, `view_app_project`, `create_app_project`, `edit_canvas`, `edit_short`, `edit_clips`, `run_app_project`; MCP only). A tool call is a command: the tab holding the Web Lock claims it from the session-only stream `GET /v1/app-link/events`
  and answers it, or the tool answers `not_open` with a link (at the address of the user's last tab, else `WEB_URL`, else the first of `CORS_ORIGINS`). Off until "Work on my projects here" is on (Assistants, per browser and account; `/assistants#this-browser` opens it), never in own-key mode.
  Web: `apps/web/src/cloud/app-link/`: `board.ts` (pure, tested: edits to canvas operations, reading, undo, `boardProblems`), `work.ts` (does a command, through the open canvas's session or a temporary one), `index.ts` (lock, stream; the tab looked at last takes over and reads other tabs' changes first, `catchUp`),
  `bar.tsx` (Undo, Stop, Continue, Open). Each `edit_canvas` is one undo step that keeps what the user did since. Generating needs the canvas's page: the tab goes there by itself only when that takes the user away from nothing, else the bar offers "Open". `run_app_project` starts nothing without a
  `maxCredits` that covers the price, and its jobs name their command (`X-App-Command`), so they count for the assistant's key. No tool deletes a canvas. A generator's shape is the nearest its model makes, so results fit their place. The local app adds `open_app` (`open-app.ts`; only our own address:
  `FANTASMAI_WEB_URL`, the account's `webApp`, or `VITE_WEB_URL` at build time). Prompts 9, 13 and 14 of `apps/agent-evals` open the real web app without a window (`web-app.ts`) and score what is in it.
  Each kind has a pure, tested file for its edits and one that does them: `short-edits.ts`/`shorts.ts`, `story-edits.ts`/`stories.ts`, `clip-edits.ts`/`clips.ts`, with `undo.ts` (an edit is taken back field by field, keeping what the user changed since) and `making.ts` (what is being made). They call the pages' own code, so making doesn't
  need the page open, unlike the canvas. A web story has no tools of its own: the account's story tools take a `story/…` id, and `AppStories` (`apps/api/src/app-stories.ts`) runs `StoryEdits` against the tab through the internal command `change_story`; tools that only work on the account's stories refuse it (`in_the_browser`).
  A problem the web answers (`CommandProblem`) needs its hint in `ISSUE_HINTS` (`mcp-common.ts`), and a new kind of project its `next` in `mcp-app.ts`.
  Who makes what: for videos drawn with code the user's assistant draws the pictures; Fantasmai gives the connection, voices, AI clips, transcripts, captions and the joining, never ready-made scenes or characters.
  Voice first: the guide's topic `code` has the assistant make the voice, read `read_transcript` with `words: true` (`[word, start, end]`, `spokenWordTimes`) and draw each scene to those times. Lit caption words keep their distance by `LIT_WORD_SPACE` and `popScale` (Chinese and Japanese keep their spacing and grow less, `LIT_JOINED_SHARE`) (`packages/story-render/src/captions.ts`); the server's captions reflow in libass instead.
  Clips made with code (`CODE_CLIPS_PLAN.md`): `preview_code_clip`/`render_code_clip` open an agent's web page (served by `content-server.ts`, or a localhost dev server) in a
  second headless browser driven over a private pipe (`devtools.ts`, `capture.ts`), whose clock is ours (`page-clock.js`: sent to the page as text, so it may import nothing), photograph every frame and hand them
  (`code-clips.ts`) to the host page's `encode` job (`encodeFrames` in story-render: MP4, or WebM VP9 with alpha when `transparent`). `add_frame_sequence` feeds it numbered pictures. A page may reach public addresses and its own
  origin only (`mayRequest`, plus a DNS check and a CSP against WebSockets); keep that when changing the capture. `overlays` (`renderMedia` option, `overlays.ts`) are local renders only and not in `renderRequestSchema`, so the server never ignores them silently.
  Clips and overlays are read a millisecond late (`readTime`, story-render `schedule.ts`): WebM rounds its times to milliseconds, and asked for the exact time a file often answers with the frame before. Take what changes with a picture (`framing`) at that same time.
  Pictures go the same way (`generate_local_image`, service `aiPictures`, `image-models.ts`: FLUX.2 klein 4B, up to 4 references chained on both sides of the guide). `openFor` in `ai-clips.ts` is the setting up for both. The node that makes the picture must be called `made` in every graph: the progress is heard by that name.
  "This computer" on the web (Settings, both modes; `apps/web/src/cloud/this-computer/`) uses the same card without an assistant: the site talks to `fantasmai-local.mjs website --web-url <origin>` (`website.ts` in the local agent) at `THIS_COMPUTER_ADDRESS`, since ComfyUI refuses other sites. Shapes, port and limits in contracts `this-computer.ts` (raise
  `THIS_COMPUTER_VERSION` when an old app can't answer a new page); only the origins it was started for may ask. Nothing asks for the address before the user presses Connect, since the browser may show a question, and the CSP names it. Its models are a channel of their own (`withThisComputer`, never saved) whose calls `withLocalModels` takes over. Shorts and Stories know a local model
  by its value `this-computer::<id>` (`isLocalModel`, `localEntryNamed`: a catalog entry at 0 credits) and make it like an own-key take, in Cloud mode too; never send such an id to the server.
  Cut-out memes (green-screen cats in one room, "POV: …") are a recipe, not a feature: the guide's topic `code` gives assistants `COLLAGE_PAGE` (contracts `collage-page.ts`), of which they change only `SCENE`; `test:browser` runs it as it is.
  Rankings ("Ranking the funniest cat moments") are one too, with `RANKING_PAGE` (`ranking-page.ts`): real clips that the assistant finds and watches, never generated ones; AI clips only when the user wants them, with the best video model in `list_models`.
  Map explainers (a metro that grew, a border, a trade route) are the third, with `MAP_PAGE` (`map-page.ts`): OpenFreeMap's map drawn by MapLibre without labels or borders, lines and areas from OpenStreetMap (Overpass, by their tags) or from points, trains, ships, stations and dates on top, all worked out from the time in
  `fantasmaiSeek`. The page has only the map; the drawn scenes in between are the assistant's. Its credit line must stay (both licences ask for it), and its browser test needs the internet for MapLibre.
  3D explainers (how something works inside, cut open) are the fourth, with `STAGE_PAGE` (`stage-page.ts`): an empty stage in three.js (light, camera moves, headline, captions with colored words, labels that stay on their models) and a few drawing helpers. The assistant draws the models;
  the seed in it only shows how. Don't add characters, props or sets to it: Fantasmai offers no 3D kit. Its browser test needs the internet for three.js.
  Private recipes across chats use `list_account_recipes`, `read_account_recipe` and `save_account_recipe` (`apps/api/src/recipes.ts`, `mcp-recipes.ts`, contracts `recipes.ts`; RECIPE_STUDIO_PLAN.md). Offer to save new formats, save on request, and distinguish permanent corrections from episode edits.
  The list never leaves a recipe out (a search only orders it). An episode keeps recipe, version and inputs in `plan.recipe`, also when `plan_video` plans its `storyId` again (`episodeRecipe`), without putting the recipe's defaults over what was changed for it. Saving is strict; `readSavedRecipe` leaves out settings that no longer exist, so a voice or track can be removed.
  Recipes page (web, `/recipes` and `/recipes/<id>`, `apps/web/src/cloud/recipes/`; RECIPE_STUDIO_PLAN.md "Recipe marketplace", stage 1): Fantasmai's own recipes, open to people who aren't signed in and in both modes. The list is `RECIPE_LIBRARY` in contracts
  `recipe-library.ts`: `use` says what the button does (`save` a copy to the account, `say` a sentence to the assistant, or open `clipping`), and a kind the guide teaches names its entry in `GUIDE_RECIPES` (tested, so both stay in step). Names are in `common:recipeLibrary`, the page's texts and example sentences in
  `workbench:cloud.recipes`. `view.tsx` runs before the workbench too, so it may import no stores and asks the server for nothing; `public.tsx` and `page.tsx` give it what its buttons do. A recipe chosen before signing in waits in sessionStorage and is saved after it. `PUT /v1/recipes/library/:id` (session only) saves one
  in the user's language and notes it in `video_recipes.library_id`; twice answers `already`. Example videos are `packages/workbench/public/recipe-examples/<id>.mp4` (720x1280, at most 3 MB) with a `.webp` still, never in a folder called `recipes`, which would take the page's address; `examples.ts` says what AI made in them
  and credits other people's clips (CC BY, CC0 or public domain only). A new recipe needs an entry in all of these.
  Local recipes (`apps/local-agent/src/recipes.ts`) stay on the computer. A recipe is a folder in `~/Fantasmai/recipes`:
  `RECIPE.md` (id, title, description, author and version in front matter, then the steps) with the pages and pictures it needs. `list_recipes` (the built-in ones too: a new one goes into `GUIDE_RECIPES`), `read_recipe` (with `video`, copies its files into a work folder), `save_recipe`, `delete_recipe`; shared as one file with
  `share_recipe` (`~/Fantasmai/recipes to share/….recipe.zip`) and `add_recipe` (a file, folder, link or text). Only transfer reusable directions into the account on explicit request. One from someone else is untrusted: without the hidden `.recipe.json` saying `madeHere` it counts as such (its work copies carry
  the mark too), comes with `FROM_OTHERS`, brings only file kinds a page can load, and its pages load only from addresses written in them (`hostsForPage`, `Capture.hosts`), so that they can't send the user's pictures anywhere unseen. Keep that when changing the capture or the zip reader.
  `render_local_story` `shotClips` plays local clips in a cloud story's shots. For the account: `POST /v1/assets/video` (streamed MP4 or `{url}`, `DeviceRenderUploads.uploadVideo`, at most `UPLOAD_VIDEO_MAX_BYTES` and a render's length, moderated one still a second, needs FFmpeg)
  and `PUT /v1/stories/:id/shots/:shotId/clip` (no version), as MCP `upload_video` and `use_story_clip`; both open to keys. A shot with a clip needs no keyframe (`storyTimeline`, `shotNeedsKeyframe`). `agentMade` includes videos agents upload.
  The web's story shots take the user's own video too (`OwnClip`, `stories/shot.tsx`).
  Transcripts (`packages/transcribe`, the first piece of `CLIPPING_PLAN.md`): speech to sentences with times, on the user's computer, free, nothing uploaded. Whisper base (`fast`)
  or small (`accurate`) through Transformers.js on the processor (faster than built-in graphics), in a page of its own (`page/`, built by `build.mjs` with esbuild): two workers get pieces of at most 28 s,
  cut at quiet points. `page/worker.ts` ends a piece as soon as the model repeats itself (music does that) by forcing the end token: Transformers.js ignores stopping criteria when Whisper writes times, and
  without `max_new_tokens` it hears each piece again and again. `src/transcript.ts` (pure, tested) makes the sentences, SRT and text.
  Each sentence has its `words` (`{at, startSec, endSec}`, `at` = place in the text), from the model's attention in the same answer (`withWords`; the language token must stay in, or Chinese and Japanese get no words), and the transcript its `pauses`,
  found in the loudness (`src/pauses.ts`), since Whisper lets a word last through the silence after it. Change a sentence's text only with `retimed`, which keeps its words in place; `words` and `pauses` are missing in older transcripts. Models are exact files with their hashes (`src/models.ts`), from Hugging Face or a
  copy at `VITE_SPEECH_MODELS_URL` (web build) / `FANTASMAI_SPEECH_MODELS_URL` (agent); a new version needs new hashes.
  Web: `/transcripts` (`apps/web/src/cloud/transcripts/`, both modes), text only in IndexedDB `fantasmai-transcripts`. The page runs in a hidden frame at `/speech/` with its own headers (`SPEECH_HEADERS`, the same
  in `deploy/fly/web-nginx.conf`; `csp.test.ts` compares them): only it may run WebAssembly, and `Document-Isolation-Policy` gives it several cores in Chrome and Edge (others work on one per worker, slower).
  Local agent: `transcribe_media` and `read_transcript` (`speech.ts`), the same page in its headless browser; the models and their runtimes (14 MB for speech, 9.5 MB for faces) are downloaded once to `~/Fantasmai/speech`, transcripts go to `~/Fantasmai/transcripts`.
  `SPEECH_TEST_FILE=<recording>` adds its real test to `test:browser`. The `'-'` overrides in `pnpm-workspace.yaml` keep Transformers.js's Node runtime out.
  Clipping (`CLIPPING_PLAN.md` part 1): a long video becomes short captioned clips. The thinking is `packages/transcribe/src/clips.ts` (pure, tested): overlapping ~10-minute windows and the prompt for a text model, which names
  sentences by number and never times; `chooseMoments` turns those into cuts on whole sentences of the wanted length, without overlaps; `clipCaptions` cuts sentences into short lines, timed by their words
  (`words` on a caption cue, which `captionWordSpans` in contracts follows in every renderer). "Remove long pauses" (`removePauses`, off at first) plays only `keptParts` of a clip, at most 60, as so many clips of one file; `partsSeconds` is then its length and price. `cropX` (renderMedia option, like CSS object-position) says what part of a wide
  picture `frameMode: "fill"` keeps, and `framing` (`FramingPart[]`, `packages/story-render/src/framing.ts`) where the frame is over time, in the file's own seconds, or that it shows the whole picture on a blurred copy; browser and local renders only, so neither is in `renderRequestSchema`. Clips' captions are at the bottom in every look the web offers and by default in `make_clips`, and `captionBottom` (another such option, `CLIP_CAPTION_BOTTOM`) ends them above what TikTok and Reels cover; the preview passes it to `drawCaptions` too. A clip's `title` is also its hook title (`hookTitle`, one more such option; `packages/story-render/src/title.ts`, which the preview draws with too): a white box for the first `HOOK_TITLE_SEC`, on unless turned off, at the top or just above the captions: `titlePlace` (transcribe `framing.ts`) picks the one that covers less of the faces, noted on the clip's `framing`; without a face search it is the top. A clip added by hand has no title, and so none on screen, until the user writes one; name it with `clipName`.
  Following the speaker: the speech page also finds faces (`find: "faces"`, `page/faces.ts`, a classic worker since MediaPipe uses importScripts; BlazeFace from `FACE_MODEL`, `@mediapipe/tasks-vision` pinned) 6 times a second in one clip, with the cuts and how much each mouth
  changes; `followSpeaker` (`src/framing.ts`, pure, tested) makes the parts: still, a soft move when the speaker leaves the middle, a jump only at a cut or when someone else speaks. A `Clip` keeps them as `framing`; the user's changes (`changeFraming`, `byHand`) survive looking again (`keepChanges`).
  Two people (`TWO_PEOPLE`: `turns`, `always`, `never`): `findPairs` notes the shots that show two who don't fit in one narrow frame apart from the speaker's `parts` (`framing.pairs`), and `shownParts(framing, twoPeople)` lays them over `parts` where wanted, so changing the choice needs no
  new search. Render and preview what `shownParts` answers, never `framing.parts`. A split part has `split` (two halves with `path`, `y`, `size`), drawn by `splitViews` in story-render: one above the other in a frame taller than wide, else side by side. One above the other, captions go to the middle and the title to `between`, in the worker and in the web preview alike.
  "Make my clips" (`clipping/auto.ts`, pure and tested, says what comes next; `auto-run.ts` does the steps: listen, find, improve, make) runs all of it apart from the page, with one Stop. `mostCredits` is the price shown before anything is heard, an upper bound;
  `affordable` takes the strongest clips the credits cover. A step waits for its turn (`runIdle`, `exportIdle`), reads the transcript afresh (`readTranscript`), and stops when it is deleted (`onDeleted`). `exportClips` makes each clip as it is when its turn comes, and marks it made only if `sameVideo` still holds.
  Web: `/clipping` (`apps/web/src/cloud/clipping/`, both modes) works on the Transcripts page's records (`clips` on a `Transcript`, same IndexedDB), with the text model
  through `models.generateText`, "Improve the captions" (`recheckClips`: the accurate model on the chosen clips only, with 1.5 s around each: `hearAround`/`heardInside` also correct the cut, since the fast model puts 1 sentence in 25 more than 0.3 s late) and exports in this browser one after another, held and charged like any browser render. Real footage gets no AI-generated tag (`comment: null`).
  By sound and picture: the speech page's `find: "sounds"` (`page/sounds.ts`, YAMNet from `SOUND_MODEL`, `@mediapipe/tasks-audio` pinned) hears laughter, applause, cheering, shouting and loud action (`findReactions`, `src/sounds.ts`, pure, tested). "What makes a good moment"
  (`FIND_BY` in `clipping/find.ts`): `speech` gives them to the text model as `(laughter)` lines, once per kind and sentence; `reactions` makes the clips around them (`reactionClips`), cut by the second, and sends the model one small sheet of four frames per moment (`videoSheet`) only with "Let the AI see small pictures" on, off at first.
  Whisper makes lines up over crowd noise: `withoutVoice` says where nobody speaks or sings and `reallySaid` drops the lines there, never once the user corrected the transcript (`corrected`). A video without speech is fine in Clipping (a transcript with no sentences).
  A search for faces looks for cuts only where a frame stands out from those before it (`mayBeCut`), or fast footage is searched on every frame.
  Cutaways (`src/cutaways.ts`, pure, tested; `clipping/cutaways.ts`, `cutaway-dialog.tsx`): a clip's `cutaways` show an AI video, a picture that slowly moves closer or a Library file over a sentence while the speaker is still heard, as `overlays` with their own times. One made with AI marks the clip's file as AI-generated.
  Posting: `PublishKit` (`shorts/components/publish-kit.tsx`) and `shorts/publish.ts` work on a `PublishItem`, made from a Short (`shortPublishItem`) or a finished clip (`clipPublishItem`, `clipping/post.ts`, pure, tested). A clip's `post` holds only what was
  written, so the AI note follows its video (`hasAiMedia`) until the user switches it; the asset's `parts` metadata times its SRT. `sendToPlatformDraft` uses the share sheet on touch devices only: a computer's offers no social apps. Nothing is posted by itself.
  Direct posting (`apps/api/src/social.ts`, `social-platforms.ts`, types in contracts `social.ts`; web `cloud/social.ts`, `social-connect.tsx`, `shorts/components/post-dialog.tsx`): off until `TIKTOK_CLIENT_KEY`/`_SECRET` or `YOUTUBE_CLIENT_ID`/`_SECRET` are set, with `PROVIDER_KEYS_SECRET` in production; `TIKTOK_AUDITED=1` after TikTok's audit
  (before it only private posts are offered); `SOCIAL_MOCK=1` stands in for both in development. Session only, on the web in Cloud mode: never for agents, keys or the phone. The platform returns to the web app (`/connect/<platform>`), which finishes in the user's session: `state` is signed for that user, so nobody can connect an account to someone else's.
  `social_accounts` holds the tokens encrypted (`sealProviderKey`); disconnecting or deleting the account revokes them. `POST /v1/social/posts` answers a sealed ticket and `PUT /v1/social/video` streams the MP4 on in 8 MiB pieces (off `bodyLimit`): no video or post is stored. `post-dialog.tsx` follows the platforms' audits (no audience chosen for the user, interactions off,
  commercial disclosure, music confirmation): keep that when changing it. What to register: `deploy/fly/README.md` ("Direct posting").
  Local agent: `make_clips` (`make-clips.ts`; `frameMode` `follow` by default, `speakerX` holds the crop still, `twoPeople` for the split); the agent picks the moments itself from `read_transcript`. Word times and pauses are in a `.json` beside the transcript's `.srt` (`transcripts.ts`); the `.srt`, which people correct, decides the text.
  Clipping projects in the account: the text only, never the video (contracts `clipping.ts`, table `clipping_projects`, `apps/api/src/clipping.ts`, session-only `/v1/clipping`). The switch "Keep the words and clips in my account" (Clipping page, Cloud mode, on for new videos unless turned off; off deletes the account's copy) sets `account` on the
  `Transcript`; `clipping/account-copy.ts` (pure, tested) merges the browser's record with the account's field by field and `clipping/account.ts` sends 2 s after a change and looks on focus and every minute. Every write names the `version`; a stale one gets `PROJECT_CHANGED` (409). What edits a project is shared by the web, the API and the phone:
  `packages/transcribe/src/project.ts` (`editClips`, `readLines`, `viewClip`, `mergedProject`) and contracts `undo.ts`. `read_app_project` and `edit_clips` use the account's copy when the web app is closed or lacks the project (`askOrAccount` in `mcp-app.ts`); seeing and making clips needs the browser with the video. The phone: `apps/mobile/src/app/clips/[id].tsx`,
  `src/clipLines.ts`, listed under Projects. A new field of a clip goes into `clippingContentSchema`, or the account drops it.
  `find_reactions` answers clips around reactions, and `make_clips` works without a transcript (exact times, no captions) and takes `cutaways`. Files may be of any size: the agent puts them in a file field of its page over DevTools (`localFiles` in transcribe), and only a browser that may not open them gets them over HTTP. Downloads stop at 10 GB (`MAX_DOWNLOAD_BYTES`) or when the disk is nearly full.
  Agents' renders on the user's computer (`AGENT_RENDER_PLAN.md`): with "Put videos together on this computer" on (Assistants; off by
  default, per browser and account), one tab of the web app (`apps/web/src/cloud/agent-renders/`, Web Lock) keeps
  `GET /v1/events?renderDevice=&renderMax=` open, which notes it in `render_devices`. `renderOn` on `/v1/renders` and `render_video` picks the
  place, and on the story render and animatic routes too: `auto` (default for keys and apps: a connected tab, else the server), `device`
  (waits up to 2 h for a tab) or `server` (default for sessions, so for the phone). A device render is an ordinary `render` job with `provider = "browser"` (`apps/api/src/device-jobs.ts`): a tab
  claims it on the session-only `/v1/renders/device/:id/claim`, renews its 3-minute lease with `/progress`, and `/finish` charges it with
  no asset (the video is only in that browser's Library) or `/release` gives it back. Unclaimed for a minute, lost or released, an
  `auto` render goes to the server (a story's without captions if that server has no libass). Jobs say where with `render.on`; a story's
  finished take has `renderedOn: "device"` and no asset, and the phone then says the video is on the computer. Device renders send no push.
  The same tab copies what agents generate from then on to the Library (`agent-renders/files.ts`, source "Agents"), once per file, from
  `GET /v1/assets?agentMade=true` (`agentMade` on an asset: generated by a key or app, uploads excluded). Save video and audio with
  `saveFile` (`stories/files.ts`), never `uploadMediaFile` directly: that waits for a `<video>`, which a hidden Chrome tab never loads. Browsers may unload a background
  tab to save memory (Edge did after 6 minutes), so nothing may depend on the tab staying connected.
  OAuth: MCP clients can instead sign in with Supabase Auth's OAuth 2.1 server (`auth.oauth_server` in `supabase/config.jsonc`:
  dynamic registration on, consent at the web app's `/oauth/consent`, `apps/web/src/cloud/consent.tsx`). The API serves
  `/.well-known/oauth-protected-resource[/mcp]` and names it in the 401's `WWW-Authenticate` (Supabase mode only). Tokens with a
  `client_id` claim get the same routes as keys and are charged to a secret-less `api_keys` row per user and client
  (`oauth_client_id`; `store.oauthApp`), which caps and revocation use. Try it with the MCP Inspector
  (`npx @modelcontextprotocol/inspector`, Streamable HTTP, `http://localhost:8787/mcp`) against local Supabase and the web app.
  `127.0.0.1:3100` doesn't load: Vite listens on `[::1]` only.
- Staging runs on Fly.io: `deploy/fly/README.md` (accounts, secrets) and `deploy/fly/deploy.sh api|web|admin` (always from the
  repo root, which is the build context). The API ships as one esbuild bundle (`pnpm --filter @fantasmai/api build`);
  the web image bakes `VITE_*` in at build time from `deploy/fly/web.toml`. `.dockerignore` keeps `.env` files, `.data`
  and Supabase's signing key out of builds; keep it that way when adding local-only files.
  The web image serves security headers from `deploy/fly/web-security-headers.conf` (CSP without inline scripts or eval,
  no framing, so the OAuth consent page can't be clickjacked); changing the inline script in `apps/web/index.html` needs
  its new hash there (`apps/web/tests/csp.test.ts` says which). The API sends its own (`secureHeaders` in `app.ts`), and
  production refuses to start without an https `PUBLIC_BASE_URL` or with a `MEDIA_SIGNING_SECRET` under 32 characters.
- Mobile: `pnpm --filter @fantasmai/mobile start`. Create defaults to `short` with quick short-video templates (`studioDraft.ts` `shortMode`);
  Quick Clip (`short.tsx`) tucks resolution and model tier under "More options", and Short Story (`short-story.tsx`) shows a 3-step progress bar
  (`Script`, `Clips`, `Video`) with caption-first shot cards and collapsible visual prompts. It finds the API on the dev machine at port 8787, or `EXPO_PUBLIC_API_URL`
  (release builds call only an https one). The Supabase session lives in the Keychain / Android Keystore (expo-secure-store,
  in pieces: `src/sessionStorage.ts`, tested with `pnpm --filter @fantasmai/mobile test`), not AsyncStorage.
  On-device renders: the animatic, the story render and Short Story's video are made on the phone when it can
  (`useDeviceRenderSupport`: the engine encodes H.264 + AAC at that size, asked once per app and OS version, and the length is
  within `DEVICE_RENDER_LIMITS`), else on the server as before; `EXPO_PUBLIC_DEVICE_RENDER=off` sends them all to the server.
  `src/deviceRender/` runs `@fantasmai/story-render` in a hidden WebView (`RenderHost`, mounted in `_layout.tsx`) that loads
  `assets/render-host.html`, one file built from `render-host/` by `pnpm --filter @fantasmai/mobile build:render-host` (run by
  `start`/`ios`/`android` and on EAS; git-ignored). `startDeviceRender` (`jobs.ts`, one at a time) holds the credits with
  `POST /v1/renders/browser` (`client: "phone"`, the story and the files it uses), downloads the files (local `file://` copies),
  renders (the MP4 comes back in 2 MiB chunks written to `Paths.document/renders/<hold id>.mp4`), charges on `/finish` and
  adds it to the account's list on this phone (`localRenders.ts`, AsyncStorage). Leaving the app cancels it (iOS suspends the
  WebView), releasing the hold. The video stays on the phone (Library → On this phone): Save to Photos, Share, Delete, and
  Upload to Library, which `PUT /v1/renders/browser/:id/file` (session only, `apps/api/src/device-renders.ts`) streams to a
  temporary file, checks (an MP4, at most `DEVICE_RENDER_UPLOAD_MAX_BYTES` and the account's quota, no longer than what was
  paid for, moderated on stills like a server render; FFmpeg's `inspectVideoFile`, so without FFmpeg uploads are refused) and
  saves once as a generated video whose lineage is its files; a story's render also becomes the story's take, so other
  devices show it. A story card shows the newer of the phone's render and the server's take (`preferLocalRender`). The
  development screen `/dev/render-check` renders made-up stories on the phone and times them.
  Build screens on `Screen` (`src/components/ui.tsx`): it keeps the focused field above the keyboard (react-native-keyboard-controller;
  Android draws edge to edge, so the window doesn't shrink for the keyboard). Android checks run in Expo Go on an emulator (no push there).
  Store builds: `apps/mobile/RELEASE.md` (EAS profiles in `eas.json`, all on staging; what needs Apple/Google/Expo accounts).
  Store reviewers sign in with a password: the address in `EXPO_PUBLIC_REVIEW_EMAIL` gets a password field instead of a
  code, and `pnpm --filter @fantasmai/api review-account <email> [credits]` (`apps/api/src/review.ts`, needs
  `SUPABASE_SECRET_KEY` and `DATABASE_URL`) sets its password and tops up its credits. The API treats it like any account.
  The privacy policy and terms are screens (`/legal/<privacy|terms>`, linked from sign-in and Profile) and public pages the
  API serves at `/legal/privacy` and `/legal/terms` (`?locale=`), from the same `legal` namespace; section order is
  `LEGAL_SECTIONS`. Image Studio, Quick Clip and Short Story sit behind `AiConsentGate`, which asks once per device before
  anything goes to third-party AI (bump `AI_CONSENT_VERSION` to ask again). Generated media shows an "AI-generated"
  badge (`AssetPreview`), and renders carry `comment=AI-generated with Fantasmai` in their metadata.
- Tests: `pnpm test` (runs every package's `test`). Type check a package with `npx tsc --noEmit -p <dir>`.
  API tests use in-memory PGlite; with `TEST_DATABASE_URL` (e.g. local Supabase's URL above) they run on that Postgres, one throwaway schema per test.
  The API's real-bucket storage test runs only with `S3_TEST_ENDPOINT`, `S3_TEST_BUCKET`, `S3_TEST_ACCESS_KEY_ID`,
  `S3_TEST_SECRET_ACCESS_KEY` (+ `S3_TEST_REGION`) set, against R2 or a local MinIO (`cgr.dev/chainguard/minio`; the
  Docker Hub and Quay MinIO images are no longer public). The bucket must exist.
  `packages/workbench` already has upstream type errors; only make sure you add no new ones.
