# Fantasmai Recipe Studio

**Current checkpoint** — Phases 1A through 2C are implemented on `feat/recipe-studio`, which is on GitHub. A full review at `0973f996` found the cross-device journey working against a local mock server, one test failing because of this branch, and seven other gaps to close. No deployment, merge or live assistant trial has been performed. Staging still runs a build without the recipe tools.

The goal is for a creator to teach Fantasmai a reusable video format in one chat and make a new episode from another device. The creator should be able to do this without learning a schema, writing code or re-explaining a previous conversation.

## Next session

**First milestone** — Save a recipe on a phone, then find it and preview a new episode in a fresh chat with a different assistant. The creator should never have to paste the recipe again. The credit balance should stay unchanged.

Do these in order. Steps 1–3 need no accounts or credits. Steps 4–6 need the owner.

1. [ ] **Get the owner's decision on the tool limit** ([finding 1](#findings-to-fix)). The API suite fails until it is settled.
2. [ ] **Fix findings 2–5**, one commit each. They decide whether a second assistant finds the recipe and whether the episode stays linked to it.
3. [ ] **Fix findings 6–8** and update the tutorial. Ask the owner whether to keep the journey check as `apps/api/tests/recipes.test.ts`: `AGENTS.md` limits new tests to plugins and model protocols, while the rest of `apps/api` is covered by tests.
4. [ ] **Deploy to staging, with the owner's approval.** API first (the migration runs when it starts), then web (`/made/upload` and the plugin files). See `deploy/fly/README.md`. Confirm with `curl https://fantasmai-api-staging.fly.dev/v1/agent-guide?topic=recipes`, which must name `list_account_recipes`.
5. [ ] **Run steps 1–3 of the [creator trial](#creator-trial-to-run-next)** with the clients in [What each assistant allows](#what-each-assistant-allows). Record results in the [trial log](#trial-log).
6. [ ] Run trial steps 4, 5 and 7 with disposable data. Step 6 waits for an approved budget. Then review with the owner before Phase 3.

## Review of the branch

Reviewed at `0973f996` by reading all the recipe code, running the tests, and playing the first milestone against an in-memory server with mock providers. Two API keys on one account stood in for two assistants, and a second account for a stranger. No assistant chose the calls, so this proves the server, not how well an assistant follows the guide.

### Status by evidence

| Journey step | Locally verified | Real assistant | Real device |
| --- | --- | --- | --- |
| Design and save a recipe, no charge | Yes | No | No |
| A second connection lists and reads it | Yes, by exact words only ([finding 2](#findings-to-fix)) | No | No |
| Original script, timing and price from `plan_video` | Yes (22 s, 51 credits, balance unchanged) | No | No |
| One-time change leaves the recipe at version 1 | Yes | No | No |
| Permanent change makes version 2, history kept | Yes | No | No |
| An edit from an old chat is refused, not overwritten | Yes | No | No |
| An episode keeps the version it was planned with | Yes, also after the recipe is deleted | No | No |
| Another account can't list, read or plan with it | Yes | No | No |
| No credits before `start_video`, then exactly the quote | Yes (0, then 51 of 51 with mock media) | No | No |
| MP4 upload page | Not in this review (no FFmpeg here). Earlier with a mock only | No | No |

Nothing has owner acceptance yet.

### Tests

| Suite | Result |
| --- | --- |
| `apps/agent-evals` | 13 passed |
| `packages/contracts` | 51 passed, 1 skipped |
| `apps/web` | 155 passed |
| `apps/api` | 399 passed, 3 failed, 12 skipped |
| `apps/local-agent` | 73 passed, 2 failed |
| `pnpm i18n:check` | Passed |

- **Caused by this branch:** `agents.test.ts`, "an agent makes media over MCP with an API key", stops at `65 tools`. It passes on `e58d8073`.
- **Already failing on `e58d8073` on the same Windows computer:** two in `apps/api` ("FFmpeg and ffprobe only get local files…", "previews are made two at a time…") and two in `apps/local-agent` ("Gemini's app gets all skills as one…", "with an account: videos stay here…"). The first starts a fake `ffprobe` that Windows can't run. The causes of the others weren't confirmed. Run these on macOS or Linux before reading anything into them.
- Not run: type check, build, the paid assistant evaluation (`pnpm agents:eval --only 19,20,21,22`), and everything that needs FFmpeg.
- No test covers recipes in `apps/api`. The earlier checks were temporary scripts.

### Findings to fix

"Seen" means it happened in the local run. "Read" means it follows from the code and wasn't tried.

1. **Too many tools (seen, needs a decision).** The six recipe tools bring the hosted server from 59 to 65. The project's own limit is 60, because assistants choose badly with more, and the tool list is now about 137 KB of JSON. Recommended: fold history into `read_account_recipe` and restore into `save_account_recipe`, which leaves 63, then either raise the limit to 63 with a reason or drop three older tools. Whichever is chosen, update the test's list, `references/tools.md` (`pnpm agents:skills`), the guide and `CLAUDE.md`.
2. **A recipe is easily missed (seen, most important for the milestone).** `list_account_recipes` needs every word of the query in the title, description or category. For "City in Three Clues", the searches "city guessing game", "guessing", "geography", "my usual city" and "ciudad" all found nothing. The answer looks the same as for an account without recipes, so an assistant may invent a new format. Return every recipe, best matches first, and say how many there are and whether any matched. Accounts have few recipes.
3. **An episode can lose its recipe (seen).** `change_video` tells assistants to add or reorder shots with `save_story_script` and then `plan_video` with `storyId`. The new plan has no recipe. Passing `recipeId` as well is refused with `recipe_script`. The finished video then offers to save "this new format" again, and `produced` stays false. Keep the recipe when a story is planned again, and accept `recipeId` with `storyId` without a script.
4. **A one-time language becomes permanent (seen).** Saving from a finished video copies its language. A recipe saved from a one-off Spanish episode makes every later episode Spanish. Leave `language` out of `recipeSettings` unless the user asks for it, or have the answer name it so the assistant checks.
5. **Input names must match exactly (seen).** `City` instead of `city` is refused, and the hint doesn't name the expected inputs. Ignore case and list the names in the hint.
6. **The private-text check is both too strict and too loose (seen).** "Compare work/home/school life" is refused as a private path, and the answer doesn't say which words were the problem. An email address and a phone number are saved without a word. The local recipes already warn about email addresses. Say what was found, tighten the path rule, and warn about contact details.
7. **Deleted sources block later edits (read).** Once an example video or a studied format is gone, saving or restoring a recipe that names it is refused. Restoring can't drop the link. Drop a missing `exampleVideoId` by itself. For a missing `formatId` explain it, since originality checks depend on it.
8. **Old versions may stop opening (read).** `read` checks saved content against today's strict schema. If a voice, music track or field is ever removed, recipes that use it can't be read. Ignore unknown settings when reading, and stay strict when saving.

Smaller points:

- The tutorial's tool table (`apps/docs/content/tutorial/*/agents/tools.mdx`) doesn't mention account recipes, and neither do the example sentences in Agents & API. `agents/local.mdx` still says "recipes aren't stored in your account" just above the new line on saving one there.
- People can't see their recipes in the web or phone app. Until Phase 3, an assistant is the only way to check what was saved.
- Recipes are MCP only. A custom GPT built on the REST actions can't use them.
- `plan_video` with `previousVideoId` alone doesn't carry the recipe over. The assistant has to pass `recipeId` again.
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

> Continue Fantasmai Recipe Studio from RECIPE_STUDIO_PLAN.md. Read AGENTS.md and inspect the branch and current changes before editing. Phases 1A–2C are implemented and reviewed. Start with "Next session" and "Findings to fix", tell me which checks you can actually perform, and record results here. Keep local and account recipes separate. Work on one stage at a time. Ask before spending credits, publishing, merging or starting Phase 3. If you only have the Markdown, walk me through the creator trial and mark anything you cannot verify.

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
| ChatGPT connection | Pending, needs a staging deploy | Device, sign-in method, test revision and available recipe tools |
| Claude connection | Pending, needs a staging deploy | Device, sign-in method, test revision and available recipe tools |
| Phone to second assistant | Pending | Source and destination, recipe version, preview language and credit change |
| Episode edits and permanent changes | Pending | Version after each edit, restore outcome and stale edit behavior |
| Phone upload and web review | Pending | iOS and Android results, sign-in, file lookup, theme and accessibility |
| Missing media and privacy | Pending | Alternative offered, original recipe preserved, second account denied and revoked session blocked |
| Real generation and billing | Pending owner approval | Quote, actual credits, sample reuse, render quality and creator feedback |

## Where the code lives

- `packages/contracts/src/recipes.ts`, `apps/api/src/db.ts` and `apps/api/src/recipes.ts` define content and enforce account ownership. `video_recipes` holds the current title and revision. `video_recipe_versions` holds snapshots. Duplicate names, common secret patterns and private references are checked. Free text still needs review.
- `apps/api/src/mcp-recipes.ts` registers `list_account_recipes`, `read_account_recipe`, `save_account_recipe`, `recipe_history`, `restore_recipe` and `delete_account_recipe`. For edits send complete content and `edit` with the id and current version as `expectedVersion`. A restore creates a new version. Omit `edit` and use a new title for an independent copy.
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

## Deferred roadmap

After the creator trial, reassess Phase 3 mobile management and interactive cards. Phase 4 is a playable recipe gallery. Phase 5 adds reusable graphics. Phase 6 explores isolated custom rendering. Phase 7 covers community sharing. These are future proposals. The owner has prioritized conversational reuse first.
