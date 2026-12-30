# Fantasmai Recipe Studio

**Current checkpoint** — Phases 1A through 2C are implemented on `feat/recipe-studio`, and all eight findings of the review at `0973f996` are fixed (`7e179bc4` to `7ebaec5e`). `main` with its 3D explainers is merged in (`eb8dd4e8`). Every test suite passes on macOS, and the first milestone works between two connections to a local server. Staging runs this branch (`cc7d47ed`) since 2026-12-30. The branch was merged into `main` on GitHub (`0fdb5dc5`). It has not been tried with a live assistant. Stage 1 of the [recipe marketplace](#recipe-marketplace), the Recipes page, is built but not deployed.

The goal is for a creator to teach Fantasmai a reusable video format in one chat and make a new episode from another device. The creator should be able to do this without learning a schema, writing code or re-explaining a previous conversation.

## Next session

**First milestone** — Save a recipe on a phone, then find it and preview a new episode in a fresh chat with a different assistant. The creator should never have to paste the recipe again. The credit balance should stay unchanged.

Steps 1–5 are done. The rest needs the owner.

1. [x] **Tool limit.** The owner chose to raise it to 63 on 2026-12-30.
2. [x] **Findings 2–5**, one commit each.
3. [x] **Findings 6–8**, the tutorial and the example sentences. The owner agreed to keep `apps/api/tests/recipes.test.ts`.
4. [x] **Bring in `main`** (`eb8dd4e8`). Its 3D explainers are kept as they were, and a new recipe is still offered and saved only on request, where `main` kept it without asking. If `main` moves again before a deploy, merge it again first.
5. [x] **Deploy to staging** (`cc7d47ed`, 2026-12-30): API release v19, then web release v10. A deploy of `main` before this branch is merged would take the recipe tools off again. To go back, deploy the image of API v18 or web v9 (`fly releases --image`); the new tables can stay.
   - Checked: health, the migration, the guide's four recipe tools, sign-in details for assistants, the plugin files, and in a signed-in browser the home page and `/made/upload` (opened, nothing uploaded). No errors in the API's log.
   - Not checked: the tools through a signed-in assistant, which is step 6.
   - The plugin's version is still 0.5.0 although its skills changed. Anyone who installed it earlier should install it again before the trial, or may keep the old skills.
6. [ ] **Run steps 1–3 of the [creator trial](#creator-trial-to-run-next)** with the clients in [What each assistant allows](#what-each-assistant-allows). Record results in the [trial log](#trial-log).
7. [ ] Run trial steps 4, 5 and 7 with disposable data. Step 6 waits for an approved budget. Then review with the owner before Phase 3.

## Review of the branch

Reviewed at `0973f996` by reading all the recipe code, running the tests, and playing the first milestone against an in-memory server with mock providers. Two API keys on one account stood in for two assistants, and a second account for a stranger. No assistant chose the calls, so this proves the server, not how well an assistant follows the guide.

### Status by evidence

| Journey step | Locally verified | Real assistant | Real device |
| --- | --- | --- | --- |
| Design and save a recipe, no charge | Yes | No | No |
| A second connection lists and reads it | Yes, whatever the user calls it | No | No |
| Original script, timing and price from `plan_video` | Yes (22 s, 51 credits, balance unchanged) | No | No |
| One-time change leaves the recipe at version 1 | Yes | No | No |
| Permanent change makes version 2, history kept | Yes | No | No |
| An edit from an old chat is refused, not overwritten | Yes | No | No |
| An episode keeps the version it was planned with | Yes, also after the recipe is deleted | No | No |
| Another account can't list, read or plan with it | Yes | No | No |
| No credits before `start_video`, then exactly the quote | Yes (0, then 51 of 51 with mock media) | No | No |
| MP4 upload page | Yes, with FFmpeg on macOS: previewed first, sent only on the tap, found by a name in Cyrillic and Chinese | No | No |
| An episode planned again keeps recipe, version, inputs and language | Yes | No | No |

Nothing has owner acceptance yet.

### Tests

On macOS with FFmpeg, after merging `main` (`eb8dd4e8`):

| Suite | Result |
| --- | --- |
| `apps/api` | 422 passed, 1 skipped (needs a real bucket) |
| `apps/web` | 155 passed |
| `apps/local-agent` | 75 passed |
| `packages/contracts` | 52 passed |
| `packages/i18n` | 44 passed |
| `apps/docs` | 19 passed |
| `apps/agent-evals` | 13 passed |
| `apps/mobile` | 13 passed |
| `pnpm i18n:check` | Passed |
| `pnpm typecheck`, `pnpm lint:boundaries`, `pnpm lint:apps` | No errors |
| Builds: API, admin, web, the phone's render page | Built |
| Local agent in a real browser (`test:browser`) | 16 passed, 1 skipped (needs a voice recording) |

- `apps/api/tests/recipes.test.ts` has nine tests: versions and restoring, finding, other accounts, planning again, missing material, saving from a video, inputs, private text, and deleted sources and old settings.
- The four failures the review saw on Windows, besides the tool limit, don't happen on macOS.
- `test:browser` renders the pages for memes, rankings, maps and 3D explainers. Some of its tests use files that earlier ones make, so keep their order.
- Not run: Docker images, phone builds, and the assistant evaluation, which uses the assistant's plan (`pnpm agents:eval --only 19,20,21,22`).

### Findings to fix

All fixed. What the review found, and what happens now:

1. **Too many tools** (`7e179bc4`). `read_account_recipe` lists the versions, and `save_account_recipe` restores one with `restoreVersion`. That leaves four recipe tools and 63 in all; the owner raised the limit from 60 to 63. The guide's overview didn't name the tools for saving and deleting either, which the same test would have refused next.
2. **A recipe was easily missed** (`bb5d79a0`). The list always has every recipe, best matches first, with `total` and `matching`. Accents don't count, and Chinese and Japanese are taken apart into words.
3. **An episode could lose its recipe** (`3417faef`). Planned again with `storyId`, it keeps recipe, version, inputs, the originality check and how much moves. The recipe's defaults aren't put over what was changed for the episode. Another version is used only when `recipeVersion` asks for it. `recipeId` works with `storyId` without a script when the story has shots.
4. **A one-time language became permanent** (`b6bb144b`). The language isn't taken from a video, and the answer names the `defaults` every new episode begins with.
5. **Input names had to match exactly** (`c1edd8c6`). Case and spaces don't count, and a refusal names what is missing and what the recipe asks for.
6. **The private-text check** (`e5c53bb5`). It says which field has what ("a file path (/home/anna)"), and never repeats a key. "work/home/school" passes. An email address or phone number is saved with a warning to ask the user. The local app uses the same patterns.
7. **Deleted sources blocked later edits** (`e08f8f41`). A missing example video is dropped with a warning when a recipe is edited or restored. A missing studied format is still refused, with an explanation and the way out, since originality checks depend on it.
8. **Old versions might stop opening** (`e08f8f41`). Settings that no longer exist are left out and named in `leftOut`. Saving stays strict.

Smaller points:

- Done (`7ebaec5e`): the tutorial has a section on account recipes in five languages, and Agents & API and the phone app have an example sentence for them.
- People can't see their recipes in the web or phone app. Until Phase 3, an assistant is the only way to check what was saved.
- Recipes are MCP only. A custom GPT built on the REST actions can't use them.
- `plan_video` with `previousVideoId` alone doesn't carry the recipe over, since the next episode needs inputs of its own. `nextEpisode` now names the `recipeId` to pass.
- The upload page takes only `video/mp4`. iPhones record `.mov`, so test early whether iOS converts the file when it is picked.
- The number of recipes, versions, inputs and the length of a summary have no limit. Discuss before adding one, as `AGENTS.md` asks.

### What each assistant allows

From the companies' help pages, read during this review. Check them again before a trial, and never promise a user more than was tried.

| | ChatGPT | Claude | Gemini |
| --- | --- | --- | --- |
| Who can add Fantasmai by its address | Business, Enterprise and Edu. Plus and Pro aren't mentioned | Free (one custom connector), Pro, Max, Ultra, Team, Enterprise | Personal accounts, 18 or over, in the US, in English, with History on |
| Where it is added | Web only | Web or desktop. On phones it is in beta | Web only |
| Works on a phone afterwards | Not stated | Stated for connected services in general, not for custom ones by name | Yes |
| How a chat uses it | Type `@` and choose it for each message | Switch it on for the chat under "+", Connectors | `@`, or name it. It then stays in the session |
| Asks before saving | Yes by default, again in each new chat | Depends on settings. Not described for personal accounts | Yes, for every change |
| New tools appear | Automatically, or after an admin's refresh when dynamic tools are off | Not stated | Not stated |

Sources: [ChatGPT help](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt), [ChatGPT developer guide](https://developers.openai.com/api/docs/guides/developer-mode.md), [Claude help](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities), [Gemini help](https://support.google.com/gemini/answer/17209137?hl=en), [Gemini developer guide](https://developers.google.com/connected-apps/mcp?hl=en).

What this means for the product:

- "Open an assistant on the phone" really starts with one setup on a computer. The first-time instructions should say so.
- For the first trial use **Claude on the phone** (added on the web first) and **a different assistant on a computer**: ChatGPT on the web with a Business plan, or Codex with an API key. Gemini on the phone is the second choice, for someone in the US.
- Ordinary ChatGPT users probably need the ChatGPT directory listing (`deploy/fly/README.md`), since adding a server by hand is only documented for work plans.
- Reconnect or refresh after the staging deploy, or an assistant may keep the old list without recipes.

## Continue with ChatGPT, Gemini or Claude

Give a new assistant this file first. For a code review, it can also read `git diff e58d8073..HEAD`. To edit or run the project it needs access to the repository and this branch. It does not need personal chat history, passwords, provider keys or uploads. A coding assistant working on the repo and a chat app connected to Fantasmai are two different setups.

**Starter prompt**

> Continue Fantasmai Recipe Studio from RECIPE_STUDIO_PLAN.md. Read AGENTS.md and inspect the branch and current changes before editing. Phases 1A–2C are implemented, reviewed and corrected. Start with "Next session", tell me which checks you can actually perform, and record results here. Keep local and account recipes separate. Work on one stage at a time. Ask before spending credits, publishing, merging or starting Phase 3. If you only have the Markdown, walk me through the creator trial and mark anything you cannot verify.

### Getting the branch

The branch is on GitHub and starts from `e58d8073`. The earlier Git bundle and patch are no longer needed.

```sh
git fetch origin
git switch feat/recipe-studio
git log --oneline e58d8073..HEAD
```

Keep the code private. `RECIPE_STUDIO_PROMPT.md` is the owner's full brief. Where the two differ, this file is newer.

## Product decisions

- Conversation comes first. Use the existing production tools for supported work. Add interactive controls and reusable graphics later. Saved account recipes contain data and creative directions. They cannot run code.
- When a creator likes a new format, offer to save it. Save only on request.
- A creator can design, revise and save a recipe without generating media or spending credits.
- Accept changes in everyday language. Default to this episode. Revise a recipe only for future-facing requests. Clarify ambiguous scope.
- Use a clear personal match automatically and say which one. If several fit, ask. A recipe grants no permission to spend, upload, post or share. The usual explicit production budget still applies.
- Episode choices override recipe defaults, followed by applicable brand preferences and production defaults. Keep originality checks for studied references. Keep computer recipes and files local unless the creator explicitly asks for a transfer.

## Implementation ledger

| Stage | What shipped on the branch | Local evidence |
| --- | --- | --- |
| 1A · `f0bee810` | Private account storage, immutable revisions, ownership and account deletion | Temporary database exercised by management and deletion checks |
| 1B · `4167a418` | Six hosted MCP tools for finding, reading, saving, history, restoring and deleting | Mock clients discovered and used authenticated tools |
| 1C · `1f06fdaf` | Cross-chat guidance, local separation, plugin and tutorials | Two sessions on one account, other user denied, revocation, stale edits and restoration checked |
| 2A · `cf92fffe` | Original episode scripts, named inputs, inherited defaults, quote and saved version | Preview and validation charged zero. A plan survived recipe changes and deletion |
| 2B · `3d7f508f` | Extract settings from a finished video, optional example, refine, copy and combine via the assistant | Mock production completed at its 40-credit quote. Unfinished source rejected |
| 2C · `b0cead36` | Signed-in MP4 upload fallback for phones in five languages | Mock upload, cross-origin headers and non-English filename lookup checked |
| 2C · `40373529` | Preview and sample guidance, required media checks, one-episode alternatives, plugin cases 19–22 | Missing footage, local files and graphics blocked. Agreed alternatives left saved recipes unchanged |
| Fixes · `7e179bc4` to `7ebaec5e` | The review's eight findings, four tools instead of six, tutorial and example sentences | Nine tests in `apps/api`, and the first milestone over HTTP between two connections: 63 tools, balance unchanged at 200 |
| Merge · `eb8dd4e8` | `main` with its 3D explainers | All suites, lint, type checks, builds and the real-browser tests |

Find the commits with `git log --oneline -- RECIPE_STUDIO_PLAN.md`. Keep future changes separately reviewable. Update the ledger, `apps/docs/content/docs/progress/todo.mdx`, `pending-test.mdx` and the Chinese changelog as appropriate. Move accepted features into the feature documentation after owner review.

## Creator trial to run next

Use a test environment with the updated API, database migration, web app and hosted MCP connection. Use the same Fantasmai account in two independent clients. Verify actual tool availability in each client before claiming support. Record the client, device, result and any credit change below. Keep credentials and personal content out of this file.

1. **Design on a phone.** “Design and save a recipe called City in Three Clues. Start with a mystery, show three clues and reveal the city at the end. Vertical, about 20 seconds. Don't make media.” Expect a name and a short explanation, one stored revision and no charge.
2. **Change clients.** Open a fresh chat elsewhere. “Use my city guessing game for Lisbon. Spanish just this time. Show me the script and cost only.” Expect an original script, timing, quote, recipe name and no production. Ask for a missing city, then try two similarly named recipes. The assistant should ask only when needed.
3. **Refine.** “Shorten the opening for this episode.” Then “From now on, end with a question.” Check only the second request changes the saved version. Try restoring the old version and editing from a stale chat. Copy or combine under a fresh title and verify the originals.
4. **Try a reference.** With consent, choose an MP4 at the signed-in upload link. Confirm the preview is local until upload. Check sign-in return, light and dark themes, keyboard focus, file replacement, failure and retry on iOS and Android. Find the file by name, resolve duplicate names and verify reference originality checks.
5. **Test capability limits.** Request an animated route map without a computer, then a recipe requiring local footage. Expect options before spending. Approve a simpler version for this episode only. Check the stored recipe still requires the original technique.
6. **Only with an approved budget.** Try a paid sample, reuse its asset and compare the remaining quote with actual charges. Produce one episode, close the chat and retrieve it on another device. Review visuals, pacing, captions and audio. Save the method from the finished episode, explicitly choosing whether to link the example. Check the next episode uses fresh facts and wording.
7. **Check privacy with disposable data.** A second account cannot read or edit the recipe. Revoking access stops that connection. Deleting a recipe keeps prior videos. Local files never transfer in the background.

### Trial log

| Live check | Status | Evidence to add |
| --- | --- | --- |
| ChatGPT connection | Pending | Device, sign-in method, test revision and available recipe tools |
| Claude connection | Pending | Device, sign-in method, test revision and available recipe tools |
| Phone to second assistant | Pending | Source and destination, recipe version, preview language and credit change |
| Episode edits and permanent changes | Pending | Version after each edit, restore outcome and stale edit behavior |
| Phone upload and web review | Pending | iOS and Android results, sign-in, file lookup, theme and accessibility |
| Missing media and privacy | Pending | Alternative offered, original recipe preserved, second account denied and revoked session blocked |
| Real generation and billing | Pending owner approval | Quote, actual credits, sample reuse, render quality and creator feedback |

## Where the code lives

- `packages/contracts/src/recipes.ts`, `apps/api/src/db.ts` and `apps/api/src/recipes.ts` define content and enforce account ownership. `video_recipes` holds the current title and revision. `video_recipe_versions` holds snapshots. Duplicate names, common secret patterns and private references are refused, contact details pointed out. Free text still needs review. `readSavedRecipe` opens versions with settings that no longer exist.
- `apps/api/src/mcp-recipes.ts` registers `list_account_recipes`, `read_account_recipe` (with the versions), `save_account_recipe` (also restores one with `restoreVersion`) and `delete_account_recipe`. For edits send complete content and `edit` with the id and current version as `expectedVersion`. A restore creates a new version. Omit `edit` and use a new title for an independent copy.
- `apps/api/src/productions.ts` and `mcp-productions.ts` connect a recipe to `plan_video`. The assistant writes the original `script` from the creative steps and supplies `brief`, `recipeId`, `recipeVersion` and string-valued `inputs`. The server checks fields and supported settings. The production retains its title, recipe identity, revision, inputs and agreed `recipeAdaptation`. A duration target is approximate.
- With `get_video` and `script` enabled, the assistant can generalize shot order and timing. `save_account_recipe` with `fromVideoId` inherits supported defaults from a finished video. Only set `exampleVideoId` on request. Creative interpretation, choosing a match, merging and confirming intent are assistant responsibilities.
- `get_account` and `list_account_recipes` return `uploadVideo`. The signed-in web page in `apps/web/src/cloud/made/page.tsx` uses the existing video upload API. Use `list_files` after the user confirms. A computer's `save_recipe` writes locally. To move a method, get consent and write portable directions into a new account recipe.
- `packages/contracts/src/agent-guide.ts` and `agent-plugins/fantasmai/skills/fantasmai/examples/recipes.md` contain the assistant workflow and example calls. A written preview is free. Media samples use existing paid generation tools. Approval and sample reuse depend on the assistant following the guide.

## Verification record

From the sessions that built the branch. The newer results are under [Review of the branch](#review-of-the-branch).

- `pnpm --filter @fantasmai/agent-evals test` passed all 13 plugin and scoring checks, including validation of example calls. `pnpm i18n:check` passed with no increase in the existing baseline.
- Local practice checks used temporary PGlite databases, separate MCP connections and mock providers. Simulated renders returned placeholder bytes. The upload check used a mock video inspector. Both new practice seeds were exercised. No real media quality or client behavior was verified.
- The four new assistant scenarios are defined in `apps/agent-evals/src/cases.ts`. To run them with a signed-in coding assistant after the owner agrees to use that plan, see `apps/agent-evals/README.md` and `pnpm agents:eval --only 19,20,21,22`. The optional Claude Code flag is `--agent claude`. A live assistant run is separate from the 13 local checks.
- No build, type check, live assistant evaluation, production deployment or real paid generation was run.

## Recipe marketplace

**Status:** the owner approved Stage 1 and all six recommendations on 2026-12-30, with up to about 200 credits for example videos. Stage 1 is built, and the owner approved all nine example videos on 2026-12-30. It isn't deployed. Still to try after a deploy: a real sign-in on a phone, and a live assistant finding a saved recipe. Stages 2 and 3 are proposals. Each starts only when the owner says so. It replaces Phases 4 and 7 of the roadmap.

**Goal:** a creator sees a video they like, taps "Use this recipe", and makes one about their own subject. Later, they can share the formats they invented.

**Main limit:** a recipe is followed by an assistant, so someone without ChatGPT, Claude or another connected assistant can't use one yet. The page has to say this early and link to the setup.

### Decisions for the owner

All six were decided as recommended on 2026-12-30.

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Where does it live? | A Recipes page in the web app at `/recipes`, open to people who aren't signed in |
| 2 | What is in it at first? | The six built-in recipes and three new ones that work on a phone |
| 3 | May we spend credits on example videos? | Yes, with a limit the owner sets. About four examples need paid pictures and voices. A 22-second test episode was quoted at 51 credits, so expect roughly 200 in all. The others are made on the computer, and only an AI voice in them would cost credits |
| 4 | What may people do with a shared recipe? | Use it, change it and share their version, naming the original. Videos belong to whoever makes them. A lawyer should check the wording |
| 5 | Who approves shared recipes? | Admins. Operators can look, as with Topics & news |
| 6 | Can recipes be sold? | Not in these stages |

### Two kinds of recipe

| | Directions | With files |
| --- | --- | --- |
| What it is | Written steps and settings, no code | A `RECIPE.md` with pages, code and pictures |
| Where it works | Any connected assistant, also on a phone | An assistant on a computer with the Fantasmai app |
| "Use this recipe" | Saves a copy to the account | Gives a sentence with a link for the assistant |
| Exists today | Account recipes, with versions | `share_recipe` and `add_recipe`, which also takes a link |

"Clips of a long video" is a third case. It opens the Clipping page, which works in a computer's browser without the app.

### Stage 1: Browse

Only Fantasmai's own recipes. This shows whether people want recipes before we take on other people's content.

**What people see**

- A page of cards. Each has an example video that plays, a name, and "Works on a phone" or "Needs a computer". Search and that one filter are enough for nine recipes.
- A page for each recipe (`/recipes/<name>`) with the video, what it makes, what you need, whether it costs credits, and the button.
- For directions, the button signs the person in if needed, saves the recipe and shows a sentence to say to their assistant. For the rest it shows the sentence at once, or opens Clipping.
- Links to it from the landing page and the sidebar.

**What to build**

- [x] The list, in a new `packages/contracts/src/recipe-library.ts`: id, kind, needs, example, and the full content of the three new recipes. `GUIDE_RECIPES` stays what assistants read, and a test keeps the two in step. Names and descriptions go through `@fantasmai/i18n` in all five languages.
- [x] The page, in `apps/web/src/cloud/recipes/`. Today every address except `/` goes to sign-in, so `startCloud` has to let `/recipes` through. Like the landing page, it runs before the workbench starts and may import no stores but the theme's.
- [x] In own-key mode the page asks our API for nothing, and marks the recipes that need an account.
- [x] Saving: a session-only route that copies a listed recipe with `RecipeService.save`, under its name in the user's language. A new column on `video_recipes` notes which one it came from. Saving it twice says that it is already there.
- [x] Nine example videos, 12–25 seconds and at most 3 MB each, with a still picture. They go in `packages/workbench/public/recipe-examples/`. A folder called `recipes` would clash with the page's address on the web server.
- [x] The ranking example uses freely licensed clips and shows their credits. The map keeps its credit line. AI-made examples are marked.
- [x] A section in the tutorial and a line in the agent guide. No new MCP tool: we are at the limit of 63.

**Done when**

- Someone who isn't signed in opens a recipe's link on a phone, watches the example, signs in, saves it, and a new chat with a connected assistant finds it by name. The credit balance doesn't change.
- It works in five languages, in light and dark, and with the keyboard.
- The owner has watched all nine examples and approved them.

**What we can learn:** how many recipes are saved and how many videos are planned with them. Visits aren't counted, because the web app has no analytics and the privacy policy names none. Recipes used on the computer aren't counted either.

### Stage 2: Share

**Before it starts**

- [ ] Steps 1–3 of the [creator trial](#creator-trial-to-run-next) work with two real assistants.
- [ ] The owner has looked at the numbers from Stage 1.
- [ ] The new terms are written and checked by a lawyer.

#### 2A: Recipes made of directions

**What people do**

1. Open "My recipes" on the Recipes page. This list is new: today only an assistant can show what was saved.
2. Choose Share, and see exactly what others will see.
3. Choose a public name. It is never filled in from the email or the sign-in name.
4. Choose a finished video of up to 60 seconds as the example.
5. Confirm that they may share it, and send it.
6. See the answer there: waiting, listed, changes needed (with the reason), or taken down.

**What to build**

- [ ] Tables for shared recipes, their versions and reports, with row-level security. A version is a snapshot and never changes after it is sent. A newer version is reviewed again while the approved one stays listed.
- [ ] Our own copy of the example video and its still, so that the listing survives if the creator deletes the original. Their keys must be added to `Store.referencedBlobKeys` and to `FILE_COLUMNS` in `restore.ts`, or the cleanup would delete them. `Store.deleteAccount` has a list of tables that needs the new ones too.
- [ ] Automatic checks on sending. Keys, links, file paths and file ids are refused, as when saving. Email addresses and phone numbers, which only give a warning when saving, are refused too. `checkPrompt` and `checkCopying` look for unsafe text and for real people, characters and brands.
- [ ] A person always decides. Both of those checks let text through when the moderation service doesn't answer, so the reviewer has to see whether they ran.
- [ ] A Shared recipes page in the admin portal, built like the Topics & news drafts: approve, ask for changes, refuse, take down. It needs a new permission, `recipes`, and every action goes into `admin_actions`.
- [ ] Public read routes, limited per address like the others, with signed links for the videos. `PUBLIC_PATHS` compares whole paths, so a recipe's own address needs a rule of its own. Keep these routes apart from the private ones, for example under `/v1/recipe-library`.
- [ ] A Report button. `/v1/reports` accepts only the user's own files, so shared recipes need their own reports, shown on the portal's Reports page. People who aren't signed in get the support address.
- [ ] A way to stop one account from sharing without suspending it.
- [ ] Terms and privacy in five languages: what sharing allows, what becomes public, and how to ask for removal. This is a significant change, so users are told before it takes effect.

**Rules**

- Only a person shares, on the web page. Assistants, keys and connected apps can't.
- Recipes that follow a studied video (`formatId`) can't be shared. The check against copying the original belongs to the study in the creator's account and wouldn't travel with the recipe.
- Someone who saved a recipe keeps their copy when the creator changes or deletes it. They are offered the newer version. If we took it down, their assistant is told so and why.
- An assistant reading a stranger's recipe is told that someone else wrote it, and that it can't allow spending, uploading or running anything. The local app already does this (`FROM_OTHERS`).
- Deleting an account removes its shared recipes and their files. Copies other people saved stay, without the name.

**Done when:** one account shares a recipe, an admin approves it, and a second account saves it and plans a video with it. Also: a refused recipe is never public, a reported one can be taken down in the portal, and deleting the first account removes the listing and its files.

#### 2B: Recipes with files

These contain code written by strangers, so they come after 2A has run for a while.

- [ ] The creator uploads the `.recipe.zip` that `share_recipe` already makes.
- [ ] The server reads it with the same code as the local app. Move the parts that only read and check out of `apps/local-agent/src/recipes.ts` into a shared package. The limits stay at 60 files and 20 MB, counted while unpacking.
- [ ] The server and the portal never open its pages. The reviewer sees the steps, the files, every site the pages load from and every command, and plays the recipe in the local app's closed browser.
- [ ] Recipes that ask to install or run programs are refused.
- [ ] A fixed download address that forwards to a signed link. `add_recipe` follows redirects, so the sentence keeps working.
- [ ] The creator confirms that they may pass on the pictures, sounds and fonts in it.

**Remaining risk:** a shared recipe's pages can load only from sites written in them, but they could still send something to one of those sites. The reviewer has to check every site, not only the look of the video.

**Done when:** a second computer adds the recipe from the page and makes a video. A test recipe that hides an unlisted address, a program file or an oversized zip is stopped.

### Stage 3: Grow

Choose from this list after Stage 2 has real use. The order is a suggestion.

1. **Remixes.** A changed copy can be shared and names the original, also after the original is gone.
2. **Creator pages.** All recipes by one public name.
3. **"Most used".** Counted from saves and finished videos, without the creator's own. Videos made on a computer send us nothing and can't be counted. Show no numbers until they mean something.
4. **Previews for shared links.** Every address of the web app sends the same page today, so a link in a chat shows no picture of the recipe. This needs a page made on the server.
5. **Recipes in the phone app.** Check Apple's and Google's current rules for user content first: filtering, reporting, blocking people and a contact.
6. **Finding shared recipes in a chat.** An option on `list_account_recipes`, not a new tool, and only when the user asks for it.
7. **A public GitHub repository** with the recipe format and Fantasmai's own computer recipes. Developers could suggest recipes there, and those go through the same review.

### Left out on purpose

- Listing recipes automatically from GitHub, as dsh-plugin.org does.
- Star ratings and comments, which would need moderation of their own.
- Adverts.
- Paid recipes. They would need payouts to creators, tax, refunds and a way to settle disputes.

### What could go wrong

| Risk | What we do |
| --- | --- |
| Few people have an assistant connected | Say so on the page and link to the setup. Look at saves against planned videos after Stage 1 |
| A recipe tries to steer someone's assistant | A person reviews every version, assistants are told who wrote it, and spending still needs the user's yes |
| Someone shares another creator's format or characters | Checks before review, a rights confirmation, reports and removal |
| Reviews pile up | Start with directions only. If the queue grows, limit how many each person can have waiting |
| The page looks empty | Open with nine good examples, and add our own before asking others |

## Deferred roadmap

After the creator trial, reassess Phase 3 mobile management and interactive cards. Phase 5 adds reusable graphics. Phase 6 explores isolated custom rendering. Phases 4 (gallery) and 7 (community sharing) are now the [Recipe marketplace](#recipe-marketplace), whose first stage is built. The rest are future proposals. The owner has prioritized conversational reuse first.
