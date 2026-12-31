# Redesign: assistants first, tools second

**Approved on 2026-12-30. Releases 1 to 5 are built on `feat/redesign-one-sentence-video`. No lesson has a film yet, and "Make a cover (free)" on the finished page is not built.**
Decided: videos from the box are kept in the account, the landing page says "You press post.", and the owner applies for direct posting to
TikTok and YouTube now. Not in release 1 as built: timing 20 real plans on staging, the Schibsted Grotesk typeface (the system's is used),
direct posting from the new page, "Add photos" and "See an example" in the box.
Clickable mockup: <https://claude.ai/artifact/9TSjJFbZBanNojmZnF5GNg> (private; the bar at its bottom jumps between situations).

The goal: a person who isn't technical says one sentence, here or in Claude or ChatGPT, agrees to one price, and gets a video they can
post. Today the engine can do that ([AGENT_PLATFORM_PLAN.md](AGENT_PLATFORM_PLAN.md)), but the web app hides it behind the tools.

## What is wrong today

Seen in the running app and read in the code on 2026-12-30.

- **Home is a toolbox.** Nine entries in the menu, four modes on Home, a news column, and words such as "MCP Auto-Pilot".
- **The best path has no screen.** Whole videos (`plan_video`, `start_video`) can only be asked for by an assistant. The web app shows
  such a video only at its link, and can't approve, follow or change it.
- **The first try fails.** Home's Short starts with AI video, about 370 credits, and a new account has 200. A 30-second video of slowly
  moving pictures costs about 61.
- **Leaving the page stops the work** in Shorts. A video made by the server goes on.
- **Work is easy to lose.** Shorts, transcripts and clips are missing from "Back up and restore".
- **Connected isn't shown truthfully.** The green dots beside assistants are decoration.
- **There is no help in the app.** The tutorial site begins with the canvas and has no public address.

## The idea

**Every video is a strip of film on a light table, on one page, whoever asked for it.** The same strip shows the plan, the price, the
pictures arriving, the finished video and what to change. The user says what they want, agrees to one price, points at what is wrong,
and presses post themselves. The editors and the canvas stay, one step behind, under **Tools**.

I compared four directions with three reviewers each: one box that does everything, a crew of helpers, a channel as home, and this one,
a second screen for the user's assistant. This one came first with all three. It is the only one built around working with an outside
assistant, and it asks for what the engine can already do.

| Taken from | What |
|---|---|
| One box | The first visit: one question, one box, one button |
| Crew | "Needs your answer" first on Create; "Who did what"; how stopping is explained |
| Channel | Next episode with "What's new this time?", and a warning when episodes are too alike |

## Decisions only the owner can make

Each comes with what I recommend.

1. **Do videos from the box live in the account?** Today the web promises that work stays in this browser. *Yes:* only then can people close the page, use the phone, or let Claude see the video. The tools keep the old promise. The storage and privacy texts must say so.
2. **The landing headline "AI agents make the videos. You build the income."** This and the menu word "Make money" suggest income, against the rule and the page's own small print. *Change to* "AI agents make the videos. You press post." and "Ways to use it". Also reword "You see the cost before anything starts": writing already costs a little.
3. **Submit to ChatGPT's directory?** I found no official word that personal plans can add us otherwise. *Yes, after release 3,* when the pages it links to are ready. Credits may not be offered there.
4. **Apply now for direct posting to TikTok and YouTube?** The code exists; their reviews take time we don't control. *Yes, apply now,* and ship with saving and opening the platform. Every post still needs the user's press.
5. **How long does own-key mode keep the old look?** *Keep it unchanged until release 5 is out,* then decide by its use. Rebuilding it now doubles release 4.
6. **Where do the guide and the films live, and who records?** *A public bucket or CDN and a docs address before release 4.* Record the screen yourself on staging and let Fantasmai add the voice and captions. English first, then films 1, 4 and 5 in the other languages.

## Where everything goes

**Desktop (900 px and wider; planned as 640, but Spanish and Portuguese don't fit there): one top bar, 56 px, no sidebar.**

`Fantasmai` · **Create · Projects · Library · Assistants · Learn** · *(Tools)* — right: *(2 being made)* · **195 credits** · account circle

- *Tools* appears by itself in any browser that already holds Shorts, Stories, clips, transcripts or canvases. The user can pin or unpin it on the Tools page.
- *2 being made* appears only when true, and opens a list with Stop.
- Projects carries a yellow count when something needs an answer. The browser tab then reads "(1) Fantasmai".
- Below 1120 px, Learn and Tools move into the account menu.

**Phone and tablet width (under 900 px):** bottom tabs, 64 px high: **Create · Projects · Library · Profile**. Profile holds credits, Assistants, Learn, Tools and settings. The tabs must stay under 80 px, because the assistant bar sits 80 px above the bottom.

**An open canvas** (`/canvas/:id`) stays full screen as today.

| Today | Goes to | Address |
|---|---|---|
| Home `/` | **Create** | same |
| Shorts | Work in Projects; editor in Tools as **Shorts editor** | `/shorts/:id?` same |
| Stories | Work in Projects; Tools, **Story editor** | `/stories/:id?` same |
| Clipping | Link on Create, "Cut clips from a long video"; Projects; Tools, **Clips from a long video** | `/clipping/:id?` same |
| Transcripts | Projects; Tools, **Write down what is said** | `/transcripts/:id?` same |
| Create page and history | Tools, **Single pictures and clips**; its conversations listed in Projects | `/create`, `/create/history` same |
| Canvas | Projects; Tools, **Canvas** | `/canvas/:id?` same |
| Inspiration | Tools, **Prompt collection** | `/prompts` same |
| Assets | **Library**, tab "In this browser" | `/assets` same |
| Cloud storage dialog | **Library**, tab "In my account" | `/assets?place=account` |
| Topics & news rail | Create, **Ideas for today**; "All ideas" opens today's list as a side sheet | none |
| Agents & API dialog, top pill, sidebar tile, Home card | **Assistants** (`/assistants`) | `/?assistants=link` redirects to `/assistants#this-browser` |
| Settings → External agent | Removed (duplicate of Assistants) | none |
| Settings, language, theme, backup, invite, legal, delete account | Account menu | none |
| Use own keys | Account menu → Advanced | none |
| `/made/<a_…, job_…, st_…>`, `/made/upload` | Same addresses. `st_…` becomes the video page. | same |
| `/connect/*`, `/oauth/consent`, `?purchase=`, `?invite=`, `/extensions/:id` | Unchanged | same |

New addresses: `/projects`, `/assistants`, `/learn`, `/tools`, `/profile`. Never put a page below `/assets/`: nginx answers 404 there.

**Own-key mode keeps today's layout and Home.** It cannot use this engine and must send us nothing.

## Screens

Width: one column of 880 px, 24 px side padding (16 on phones).

The mockup's example is a perfume advert of 4 shots and 24 seconds: 42, 114 or 330 credits. Its prices are examples; the live app
calculates them.

### Create, first run

1. Title: **What should the video be about?**
2. The box, 3 lines high, cursor inside. Placeholder: *"A warm ad for my orange blossom perfume. Small batches, 38 dollars, for slow evenings."*
   - Inside its lower edge: **Add photos** (up to 4). Under the thumbnails: "We draw new pictures from your photos. Details can differ, so check them before you post."
3. Settings as one line of tappable words: **Short video** · **Upright** · **30 seconds** · **English**
   - Kind menu: Short video, Ad for a product, Explainer, Short drama, Documentary.
   - Shape menu: Upright, Wide, Square.
4. Starters. They set the kind and fill the box; they never start anything: **Sell something · Explain something · Tell a story · Share a tip**
5. First time only: "Your words and photos go to the AI companies that make the video: {{companies}}. They use them only to make your result. **What each one gets**"
6. Two buttons of equal size:
   - **Agree and write the plan** (filled; later just **Write the plan**)
   - **Use my own assistant** (outlined; goes to Assistants)
7. "Writing the plan costs about 5 credits. You then see the video's price, and nothing is made until you agree to it."
8. "You have 200 free credits, enough for about two short videos made of still pictures that slowly move."
9. **See an example**: one finished strip beside its video. "This one cost 42 credits." **Use this as a start** fills the box.
10. Small links: Cut clips from a long video · Paste a script from another chat

**Rules**
- "About two" is calculated: `floor(0.8 × balance ÷ (typical picture-only short + writing))`. Below one, line 8 is left out.
- An idea typed on the landing page arrives in the box, not yet started: "Your idea is here." One press begins it. (Today it drafts by itself; consent and the writing cost now need that press.)
- Under 10 characters, or a starter left unfinished ("An ad for my"): "Tell me a little more: what is it about, and who is it for?"

### Create, an ordinary day

1. **Needs your answer** (only when true, at most 3, newest first). Yellow band on each: small strip, title, one sentence, one button.
   - "Claude has a plan for 'Smoke and Honey'. 61 credits." **Look at the plan**
   - "The pictures for 'Night market' are ready." **Look at them**
   - More than three: "2 more in Projects". A plan older than 3 days leaves this band but stays in Projects.
2. **What should the video be about?** The box as above, 2 lines high. The outlined button becomes **Ask in Claude** (or ChatGPT…), with a small menu that remembers the last choice and offers "Another assistant".
3. **Being made**: strip, "Pictures 3 of 4", "Asked in Claude".
4. **Ready to post**: finished in the last 14 days, not posted, not dismissed. **Watch** · **Post it** · Not now
5. **Lately**: the last 3 things opened, tools included. **All projects**
6. **Ideas for today**: 3 published ideas, each **Use this idea** (fills the box). **All ideas**

Empty sections disappear.

**Ask in Claude** opens a sheet:
- Title: **Ask in Claude**
- The finished text, always visible: *"With Fantasmai, make this video: … Show me the plan and the price first."*
- If photos were added: "Your photos are saved to your account first, so Claude can find them." The text then names the files.
- Primary: **Copy and open Claude**. Under it: "Paste it there and press Send. Claude's plan then appears here."
- The slip stays on Create: "Asked in Claude, 12:40. Waiting for its plan." **Copy again** · **Let Fantasmai do it** · **Remove**. It disappears when a new video by that assistant arrives.
- The user's words never go into a web address.

### The video page, `/made/<st_…>`

Always in this order, whoever asked:
1. Small line: "Asked in Claude, 30 Dec 12:40" or "Asked here, …"; then **Version 2** ▾ if there are several; right: ⋯ (Rename, Edit a copy by hand, Report, Delete)
2. Title, large
3. **One** sentence of state
4. The strip (the player above it when finished)
5. **One** filled button, quiet ones beside it
6. What the state adds
7. **Who did what** (closed)
8. "Show me how"

**The strip.** A black band with numbered frames in the video's shape. The edge under each frame carries plain facts: `2 · 6 s · still picture` or `1 · 6 s · AI video`.
- The strip is only as high as leaves the price and **Make it** in reach: 150 to 172 px wide frames, not the full column.
- While it is being written the title is "Your new video".
- Up to 5 frames in a row, then it scrolls sideways ("Shot 9 of 24"). Over 24 shots: one row per scene.
- On phones the film runs downwards: frame left, words right.

**Writing.** Empty numbered frames.
- State: "Writing the plan." After 20 s: "Still writing. You can close this page; the plan will be in Projects."
- Outline scenes appear as soon as they exist.
- Quiet button: **Stop**.
- On failure: "The plan couldn't be written. {{n}} credits were charged." **Try again**. {{n}} is the real charge, often 0.

**Plan.** State: "This is the plan. Nothing is made yet."
- Each frame holds its picture idea in words; the spoken line stands under it. Press either to edit: "Editing is free." **Save** · **Cancel**
- **How much should move?**
  - ◉ **Still pictures that slowly move** · 42 credits
  - ○ **1 AI video clip, the rest still pictures** · 114 credits
  - ○ **All 4 shots as AI video clips** · 330 credits. "You have 195."
- If the middle choice is above the balance but fewer clips fit, that smaller version is offered too, for example "1 AI video clip · 133".
- With clips chosen, a ticked box: "Show me the pictures before the clips are made". Always ticked on the web, at any price.
- "You have 195 credits. This costs 42 at most. Parts that fail aren't charged."
- Primary: **Make it · 42 credits**
- When too dear: **Add 135 credits**, and beside it "500 credits for $5. No subscription, nothing is bought by itself." (live packs)
- Quiet: **Don't make it** (asks, then deletes the plan).
- For an ad, above the button: "Is everything it says about your product true? You are responsible for it."
- With a saved look: "Uses your look: {{handle}}." **Without it**
- Openings, only when the plan has some: **Which beginning?** (first frames side by side)
- An assistant's plan looks the same, plus: "Claude suggested this. If you agree here, it doesn't use up Claude's limit."
- After agreeing, for good: "You agreed to at most 42 credits, 30 Dec 12:44" or "Agreed in Claude, at most 205 credits".

**Making.** State: "Pictures 3 of 4. Voices come next."
- Pictures land in their frames.
- "You can close this page; it goes on without you. Leave this tab open and we'll tell you here when it's ready." **Tell me** asks for browser notifications.
- Quiet: **Stop**. It asks: "What is finished is kept and charged. The rest comes back."
- "Usually takes about {{n}} minutes" appears only after at least 20 finished videos of that version have been measured. Until then: "Started 2 minutes ago".
- Over 5 minutes of video: "Your computer puts this one together at the end, so open Fantasmai on a computer then."

**Waiting.** Yellow band, one sentence, one button. The same words appear on Create.

| Why | Sentence | Button | Quiet |
|---|---|---|---|
| pictures | "The pictures are ready. The clips come next and cost the most." | **Go on · 72 credits** | Change a picture; Keep them as pictures |
| credits | "It needs 40 more credits. What is made is kept." | **Add credits**, then **Go on** | Finish it with still pictures |
| limit | "It has reached the 42 credits you agreed to." | **Allow 8 more** | Stop here |
| assistant's limit | "Claude has used the credits you allowed it. You can go on yourself." | **Go on · at most 35 credits** | Change Claude's limit |
| computer | "Long videos are put together on your computer. Keep this page open." | **Put it together here** | none |
| computer, seen on a phone | "Open Fantasmai on your computer to put it together." | **Copy the link** | none |
| joining unavailable | "It couldn't be put together just now. Everything else is ready." | **Try again** | none |

**Finished.** State: "Your video is ready. 24 seconds, 42 credits."
- Player, strip below.
- Primary: **Post it**. Quiet: **Save video**.
- **What we had to change** (only if something was; see "Telling what was changed"): "Shot 3 is a still picture: its clip couldn't be made and wasn't charged."
- For an ad: "Before you post: does the product look like yours? Is everything it says true?"
- **Change something**: "Press the shots you want to change." Below it, **The whole video**: Voice · Music · Captions · Look
- Then the row **Next episode · Another version · Make a cover (free)**. Another language joins it in release 5.

**Changing by pointing.** Press a frame: a white pencil ring goes round it, and a tick says "Selected".
- "What should change in shot 3?" ○ Another picture (*"What should be different?"* e.g. darker, at night) ○ Other words (field holds the line) ○ Make it move ○ Leave it out
- Several shots can be ringed. Then:
  - **See the price**. The answer: "Version 2: one shot changes, the rest stays. 14 credits at most." **Make version 2 · 14 credits** · Not now. "Version 1 stays as it is."
  - **Leave it for Claude** (only when connected): "Your notes are saved with the video. Claude doesn't notice by itself. Say to it: *Do my notes on 'Smoke and Honey'.*" **Copy and open Claude**

**Post it** (`/made/<st_…>?do=post`). Title: **Post it**. "You press post. We never do it for you."
1. Where: **TikTok · YouTube · Instagram · X**
2. Text (title + description) and tags, editable. If an assistant wrote them: "Text by Claude". Else the title and one-line summary, with **Write it for me · about 1 credit**.
3. Switch, on: **Say that it was made with AI**. For ads also: "Selling something? Turn on the platform's switch for commercial content."
4. Numbered: 1 **Save the video** · 2 **Copy the text** · 3 **Open TikTok**. On phones, 1 is **Share the video**.
5. **I posted it** → "TikTok, 30 Dec" on the strip and in Projects.
6. Small: "Each platform has its own rules on AI videos. We can't promise views or income."

If direct posting is set up, **Post to TikTok…** opens today's form (`post-dialog.tsx`) above step 1.

**Failed.** "Two pictures couldn't be made. They weren't charged. Everything else is kept." Those frames say why. **Try again · 16 credits** · **Change those shots**

**Stopped.** "Stopped. What was finished is kept and was charged: 18 credits." **Make the rest · 24 credits**

**On another device.** "This video was put together on your computer. It is in Library, in the browser that made it." **Copy the link**

**A story without a plan** (from the phone, or made step by step): its strip, its video if there is one, and **Edit a copy by hand**.

**Who did what** (opens): Idea: you, in Claude · Script: Claude / Fantasmai / ChatGPT, pasted by you · Pictures, voice, clips, putting together: Fantasmai · Posting: you. Then "Which AI models?" with names, then the approval line and the credits per part.

**Edit a copy by hand.** "This opens a copy in the Shorts editor, in this browser. This video stays as it is, and changes there don't come back here." Shorts, explainers and ads open the Shorts editor; dramas and documentaries the Story editor.

### Projects

1. **Projects**, with search: "Search your projects"
2. Filters: **All · Needs your answer · Being made · Finished · Posted**; then **Everything ▾**: Videos, Shorts, Stories, Clips, Transcripts, Canvases, Picture conversations
3. A quiet strip when true: "7 projects exist only in this browser. If you clear it, they are gone." **Back them up**
4. Rows: small strip or cover, title, state, "Asked in Claude", place, date, versions ("2 versions").
   - Place is always written: **In your account** or **Only in this browser**. Both when linked.
5. States: Plan · Being made · Needs your answer · Finished · Posted · Not finished · Stopped
6. Row menu: Open · Rename · Delete. A browser project adds **Copy to my account**, where that exists today.
7. Empty: "Nothing here yet. Your first video starts with one sentence." **Write it**

Copies and versions of one video are one row. Nothing is uploaded to build this list.

### Library

Tabs **In this browser** ("142 files. Only here, unless you back them up.") and **In my account** ("Files your assistants and your phone made. 0.8 of 2 GB free space used."). Contents are today's Assets and Cloud storage.

### Assistants

**A. None connected**
1. **Use Fantasmai from your own assistant**
2. "Ask Claude, ChatGPT or another assistant in your own words. It writes the plan with you, Fantasmai makes the video, and you see it here."
3. **Which one do you use?** Claude · ChatGPT · Gemini · Grok · Codex, Claude Code or another
4. "Don't use one? You don't need to. **Write the plan here**; you get the same video, price and controls."

**B. Connecting** (a page per assistant)

*Claude.* "Works on every plan. The free plan allows one connection of this kind."
1. **Open Claude's form**: "Our address is already filled in. Press Add there, then Connect."
2. "Claude sends you to our page. Choose how much it may spend and press Allow."
3. This page waits: "Waiting for Claude to say hello."
- Fallback: "The form is empty?" shows the address with **Copy**.

*ChatGPT.* "Which plan do you have?" **Free, Go, Plus or Pro** / **Business, Enterprise or Edu**
- Work plans: numbered steps, address with Copy.
- Personal plans: "OpenAI doesn't say that your plan can add Fantasmai. Two ways that work today:" **Make it here** · **Let ChatGPT write, make it here**. Small: "Show the steps anyway".

*Gemini.* "Are you in the US and using Gemini in English?" Yes: steps. No: the same two ways.

*Grok.* Steps, address with Copy.

*Codex, Claude Code or another.* Today's commands and files, unchanged. This is the only place where commands show.

**Let ChatGPT write, make it here**
1. "What should the video be about?" with the box.
2. **Copy the request and open ChatGPT**. The text asks for a title and numbered shots, each with *Picture:* and *Says:*.
3. **Paste ChatGPT's answer**: large field, then **Make this my plan**. "No writing cost: your words are used as they are."
4. If shots can't be read: "I found 0 shots. Each shot needs a line that says what is spoken." **Fix it by hand** · **Let Fantasmai write it from this · about 5 credits**

**C. The approval page** (`/oauth/consent`)
- **Let Claude use your Fantasmai account?** Signed in as …
- **It can:** plan and make videos with your credits; see your videos, pictures and sounds; add files.
- **It can't:** buy credits, post anything, delete your stories, or change your account.
- **How much may Claude spend?** ◉ 100 credits ○ 500 credits ○ Another amount ○ No limit. "You have 195 credits. One short picture video costs about 60."
- **Allow** · **Don't allow**. "You can change this or disconnect at any time in Assistants."

**D. Allowed, not yet used.** "Claude may use your account, but hasn't done anything yet. Try a question that costs nothing:" *"What can you do with Fantasmai?"* **Copy and open Claude**

**E. Connected** (only after its first request). "**Claude is connected.**" Then for each assistant:
> **Claude** · last active 5 minutes ago
> 61 of 100 credits used · 3 videos
> **Ask in Claude** · Change limit · Disconnect

Disconnect asks: "Videos Claude is making now will stop. What is finished stays yours." (True in code: a video stops when its key is gone.)

Then **Add another assistant**, then **What assistants may do in this browser**, both off:
- **Work on my projects here**: "It can change Shorts, stories, clips and canvases in this browser. You see every change and can undo it."
- **Put videos together on this computer**: "Costs half as much for those videos. Keep the tab open."

Last, closed: **For developers**: keys, commands, files.

The bar shown while an assistant works in this browser keeps **Undo · Stop · Continue · Open**.

### Learn

**Learn**, "Short lessons, in the order you need them." Ten strips from [Tutorials](#tutorials), each three frames. Then **The full guide** (docs) and **What's new**.

### Tools

**Tools**, "For doing it yourself, shot by shot. Everything you made with them is in Projects."
- Large: **Shorts editor** · **Story editor** · **Clips from a long video** · **Canvas**
- Small: Write down what is said · Single pictures and clips · Prompt collection · This computer
- Each shows its latest project. One switch: **Show Tools in the top bar**.
- First visit after the change, once, on Create: "The menu is shorter. Your 3 stories and 2 canvases are in Projects, and the editors are under Tools." **Show me** · **OK**

### Account menu (Profile on phones)

195 credits, **Add credits** · Payments and usage · Invite friends — Assistants, Learn (when not in the bar) — Settings · Language · Theme · Back up and restore — Advanced: use your own AI keys — Privacy · Terms · Sign out · Delete account

## Rules of behaviour

### Money
1. Nothing except writing a plan costs credits without a button that shows the number.
2. The button shows what will **still** be charged. In code, `price.total` and `versions[].credits` include the already paid writing until the first start. So show `credits − price.script` and send `maxCredits = credits`.
3. The web plans with `version: "pictures"`; the chosen version goes with the start.
4. Every "at most" is a real limit held by the server.
5. The cheapest version is preselected. Dearer ones stay visible, never pushed.
6. Any screen that offers credits also shows the smallest pack's price in money.
7. "About 5 credits" for writing becomes the median of the last 50 real plans.
8. The chat card and tool texts still never offer credits. Only the web app does.

### Who made it
- "Asked in Claude", "Script by Claude", never "Made by Claude": Fantasmai makes the pictures.
- The name is kept when the user approves, changes or disconnects.
- An assistant without a name: "Asked in your assistant".
- "Last active 5 minutes ago", never "online". No dots, no pulsing.

### Where work lives
- Videos from the box live in the account: every device, phone included.
- Shorts, stories, clips and canvases made with the tools live in this browser, as today. Every row says which.
- The menu shrinks only after Projects lists everything and backup covers Shorts, transcripts and clips.
- Deleting asks once, names the project, and says "This can't be undone."

### Telling what was changed
The engine quietly rewords or replaces shots and says so in English only. Those warnings become codes, shown under "What we had to change":

| Code | Text |
|---|---|
| `clip_failed` | "Shot 3 is a still picture: its clip couldn't be made and wasn't charged." |
| `clip_refused` | "Shot 3 is a still picture: the safety check refused its clip." |
| `clip_over_limit` | "Shot 3 is a still picture, to stay within your 114 credits." |
| `line_too_long` | "Shot 3 is a still picture: its line is longer than the longest clip." |
| `neighbour_picture` | "Shot 3 shows the picture of the shot beside it: its own couldn't be made." |
| `old_picture_kept` | "Shot 3 keeps its old picture: the new one couldn't be made." |
| `reworded` | "The safety check refused shot 3, so it now shows: '…'" |
| `voice_missing` | "Shot 3 has its words as a caption only: they couldn't be read aloud." |
| `line_cut` | "The end of shot 3's line is cut off." |
| `card_missing` | "The closing card is missing." |

### Asking the user back
- Now: yellow band on Create, count on Projects and in the tab title, a browser notification while a tab is open, the phone app's message.
- Later: web push. Until then, never write "we'll notify you" beside "close this page".

### Repeating without spam
- **Next episode** asks: "What's new this time?" The field may not be empty.
- When a script comes close to an earlier one: "This is close to 'Episode 4'. YouTube may refuse to pay channels for near-identical videos." **Make it different** · **Keep it**
- At most 3 plans at once. No "make 50", no streaks, no schedule that spends.

### Facts
Extend the ad rule "use only the facts given: invent no price, number, review or discount" to every kind our own writer drafts. Also forbid invented first-person experiences about a product.

### Words

| Today | New |
|---|---|
| Home (Shorts, Stories, Create, Canvas modes) | Create |
| Assets | Library |
| Agents & API, AI Agents, MCP · AI Agents, MCP Auto-Pilot | Assistants |
| Create (page) | Single pictures and clips |
| Clipping | Clips from a long video |
| Transcripts | Write down what is said |
| Inspiration | Prompt collection |
| Moving pictures | Still pictures that slowly move |
| Some / All AI clips | 1 AI video clip… / All 4 shots as AI video clips |
| Easy Mode, Pro Studio | Simple, Full (inside the Shorts editor) |
| Generate full video, Create video, Start story | Write the plan, then Make it |
| Render, export, re-render, join | Put together, make again |
| Scene (in a short), keyframe | Shot, picture |
| Take | Try |
| Aspect ratio, 9:16 | Shape: Upright, Wide, Square |
| Credit cap | How much it may spend |
| Revoke | Disconnect |
| Connector, MCP server, OAuth, API key | Connect; "key" only under For developers |
| Hook, CTA, outro | Beginning, ending |
| From Phone & AI Agents, Sync to Cloud | Asked in…, Copy to my account |
| Buy credits | Add credits (page title stays Buy credits) |
| Post to TikTok (a download) | Save the video, then Open TikTok |
| Agent (three meanings) | Assistant = yours; Fantasmai = ours |

In Portuguese, Spanish, Japanese and Chinese, translate the meaning. "Strip" never appears as a word on screen.

## Tutorials

**First ten, in this order**

| # | Title | Length | Screen | Shows |
|---|---|---|---|---|
| 1 | Your first video | 0:60 | Create | One sentence, the plan, the price, the finished video |
| 2 | Read a plan and its price | 0:40 | Video: plan | Editing a line, the three choices side by side, "at most" |
| 3 | Change a shot | 0:45 | Video: finished | Ringing a shot, seeing the price, version 1 still there |
| 4 | Save it and post it | 0:60 | Post it | Saving, copying the text, the AI switch, TikTok's upload page |
| 5 | Connect Claude | 0:60 | Assistants: Claude | The filled form, the spending limit, the free test question |
| 6 | Ask in Claude, watch here | 0:50 | Assistants: connected | A chat beside the page; the strip filling; agreeing here |
| 7 | Let ChatGPT write, make it here | 0:60 | Assistants: ChatGPT | Copy the request, paste the answer, the plan |
| 8 | Connect ChatGPT at work | 0:60 | Assistants: ChatGPT, work plans | The steps for Business, Enterprise and Edu |
| 9 | Clips from a long video | 1:15 | Clips from a long video | Choosing moments, captions, saving |
| 10 | Where your work is kept | 0:45 | Projects | Account or browser, backing up |

Next: Gemini, Grok, Next episode, Edit a copy by hand. Each assistant gets its own film, because those menus change often. Film 5 and 8 last, just before release.

**How a slot behaves**
- One slot per screen: a quiet link at the end of the title line.
- **No film yet:** "Show me how · 3 steps". Three frames open in place, each a drawn picture of the screen and one sentence. No player, no "coming soon".
- **Film ready:** "Watch how · 0:45". A player above, the same three frames as chapters. It never starts by itself. Captions on.
- **Order:** the reader's language → English film with captions in the reader's language → the three steps.
- **On a phone** it opens as a sheet from below.
- A lesson ends with a link to its screen, or **Use this sentence**, which fills the box.

**Data** (`packages/contracts/src/lessons.ts`; texts in `workbench:cloud.lessons.<id>`)

```ts
export const LESSON_IDS = ["first-video", "read-plan", "change-shot", "post", "connect-claude", "ask-and-watch",
  "chatgpt-writes", "connect-chatgpt", "long-video", "where-work-is"] as const;
export type LessonId = (typeof LESSON_IDS)[number];

export type LessonFilm = { url: string; poster: string; captions: Partial<Record<Locale, string>>; lengthSec: number; filmedAt: string };
export type Lesson = {
  id: LessonId;
  screens: LessonScreen[];              // "create" | "video.plan" | "video.done" | "post" | "assistants.claude" | …
  steps: [LessonStep, LessonStep, LessonStep];
  films: Partial<Record<Locale, LessonFilm>>;
  docsPath?: string;
  opens?: string;                        // address or a sentence key for "Use this sentence"
};
export type LessonStep = { picture: string; atSec?: number };   // text: lessons.<id>.steps.<n>
export function lessonFilm(lesson: Lesson, locale: Locale): { film: LessonFilm; captions?: string; own: boolean } | null;
```

- Films are plain MP4 files on a public https host (the security policy already allows them; YouTube embeds are blocked).
- Caption files ship with the web app, so they need no extra permission.
- Tests: every lesson has its texts in all five languages; every film has captions in its own language and English.

**The first film, shot by shot** (60 seconds, recorded on staging with a new account; Fantasmai adds the voice and captions)

| Time | On screen | Said |
|---|---|---|
| 0:00 | The empty box | This is Fantasmai. You say what you want, and it makes the video. |
| 0:06 | A sentence is typed, **Write the plan** is pressed | One sentence is enough: what it is about, and who it is for. |
| 0:16 | The strip with its words; one line is changed | This is the plan. Nothing is made yet. Press any line to change it. |
| 0:28 | The three choices; the first one is chosen | Here you choose how much should move. That decides the price. |
| 0:36 | **Make it** is pressed; pictures arrive, shown faster than they really came | The number on the button is the most it can cost. You can close the page now. |
| 0:46 | The finished video plays | And here it is. If a shot isn't right, press it and say what should change. |
| 0:55 | **Save video**, **Post it** | Save it, and post it yourself. |

Say on screen when a wait was shortened. Use a made-up product, and show no real person's account.

## The look

**The one memorable thing is the strip:** black film on a cool, bright, nearly empty table. The facts are printed on its edge, and a hand-drawn white ring marks what you want changed. It is the plan, the progress, the result, the project row and the lesson. No sprocket holes, no grain.

**Tokens** (new `apps/web/src/cloud/shell/theme.css`, mapped onto the existing variables)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` table | `#EEF2F4` | `#171B1F` | page |
| `--card`, `--popover` | `#FFFFFF` | `#20262B` | box, menus, rows |
| `--foreground` ink | `#14181C` | `#EDF1F3` | text (15.8:1 / 15.2:1) |
| `--muted-foreground` | `#4E5A64` | `#A7B2BA` | quiet text (6.3 / 8.0) |
| `--border` | `#C9D2D8` | `#343C43` | hairlines only, never the sole mark |
| `--input` | `#76838D` | `#7C8992` | edges of fields and buttons (3.5+ / 4.2) |
| `--primary` / foreground | `#14181C` / `#FFFFFF` | `#EDF1F3` / `#171B1F` | the one filled button |
| `--film` | `#0C0D0F` | `#060708`, with a 1 px `#343C43` edge | strip |
| `--film-text` / quiet | `#E9EDF0` / `#A3ADB5` | same | edge facts (8.5+) |
| `--frame-empty` | `#2A3036`, 1 px dashed `#76838D` | same | a shot not made yet |
| `--needs-you` | `#FFCB1F` with ink `#14181C` | same | only "needs your answer" (11.7) |
| `--destructive` | `#A8321F` | `#FF9A85` | failure, always with words |
| `--link`, `--ring` | `#0B5C8A` | `#8CCBF2` | links, focus outline (2 px, offset 2 px) |

- No gradients, glow, sparkles, robot icons, green ticks as decoration, icon grids or cards inside cards.
- Follow the device's light or dark setting for new people; keep a choice already made. The inline script in `apps/web/index.html` changes, so its hash in `web-security-headers.conf` must too.

**Type.** Schibsted Grotesk, one self-hosted variable file (OFL licence; ship the licence text), Latin only.
Stack: `"Schibsted Grotesk", system-ui, "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`. For `ja` and `zh-CN` pages put that language's faces first after the Latin font.

| Role | Desktop | Phone | Weight / line height |
|---|---|---|---|
| Page title | 36 | 28 | 700 / 1.15 |
| State sentence | 22 | 20 | 500 / 1.35 |
| Section title | 20 | 18 | 700 / 1.3 |
| Text, buttons, the box (20 px) | 17 | 17 | 400–600 / 1.5 |
| Strip edge, dates | 14 | 14 | 500 / 1.4 |

- Nothing under 14 px. No capitals for style, no monospace outside For developers.
- Chinese and Japanese: line height 1.7 for text and 1.35 for titles, no letter spacing, no italics. Buttons may wrap to two lines.
- The empty box must look good in system fonts alone, since that is what two of the five languages get.

**Spacing.** Steps of 4: 8, 12, 16, 24, 40, 64. Sections 40 apart, 64 above the box. Targets at least 48 px high, 44 in rows. Corners: frames 2 px, controls and box 6 px, nothing rounder except the account circle. Shadows only on menus and sheets.

**Strip sizes.** Upright frame 150 to 172 px wide on desktop, 104 on phones, 38 in rows. 8 px between frames, 12 px of film above, 28 px below for the edge facts.

**Ring.** An SVG path, slightly uneven, 4 px white with a 1.5 px `#0C0D0F` edge on both sides, so it shows on any picture.

**Motion.** Two moments only:
- A picture arrives: it brightens from dark to full in 400 ms, like a print developing.
- The ring draws itself in 250 ms.

With reduced motion both simply appear. Nothing loops or pulses.

## Build order

S = days, M = 1–2 weeks, L = 3 weeks or more, for one person. New pages carry the new tokens from release 1, inside a `.fm` wrapper; release 4 lifts them to the whole app.

**Before release 1, one day:** time 20 real plans on staging and note their cost. If the slowest tenth takes over 60 s, show the outline first (part 1 below) from the start.

### Release 1: One sentence, one video (L + M)
*Useful alone: the box works within free credits, and assistants' videos can be seen, approved and saved. Today's menu stays; nothing is hidden.*

| Part | Files | Size |
|---|---|---|
| 1. Planning as followed work: new status `writing`; the server's job runner drafts; `request_key` unique per user, so a retry never pays twice. `plan_video` waits up to 50 s, then answers "still writing". | `apps/api/src/productions.ts`, `production-store.ts`, `db.ts` (new migration), `mcp-productions.ts`, `video-card/card.js`, `contracts/productions.ts`; check `apps/local-agent` account videos | L |
| 2. Keep who asked: column `made_by_key_id`, set once and filled from `api_key_id`; `api_key_id` stays "who pays". `agentMade` must also count jobs of such videos. | `production-store.ts`, `store.ts` (`listAssets`), `serialize.ts` | S/M |
| 3. Session routes `GET/POST /v1/videos`, `GET/PATCH/DELETE /v1/videos/:id`, `POST …/start`, `POST …/stop`; long-poll by `updatedAt`. Not in `KEY_ROUTES`. Shared `view()` moved out of the MCP file. | new `apps/api/src/videos.ts`, `contracts/videos.ts`, `app.ts` | M |
| 4. Warnings as `{code, shot, value}` with texts in five languages; tools keep their English, made from the codes | `contracts/productions.ts`, `productions.ts`, `common.json` ×5 | M |
| 5. Video page: writing, plan, making, waiting, finished, failed, stopped | `apps/web/src/cloud/video/` (`page.tsx`, `strip.tsx`, `state.ts` pure and tested), used by `made/page.tsx` | L |
| 6. The last finished file is shown whatever happened since; `link` also for a plan | `productions.ts`, `made.ts`, `mcp-productions.ts` | S/M |
| 7. The box on today's Home, consent with named companies (list from the providers that are set up), first plan as `pictures`, `joinOn: "server"` when it fits | `apps/web/src/cloud/create/`, `shorts/widgets.tsx`, landing hand-off `landing/idea.ts` | M |
| 8. Save, copy text, open the platform, "I posted it" (a mark on the video) | `video/post.tsx`, reuse `PLATFORM_PRESETS` in `shorts/publish.ts` | S/M |
| 9. Add `/` and `/made` to `AT_WORK`, so an assistant can't take the user away | `app-link/canvas.ts` | S |

Route answer: `{id, storyId, title, status, step, waitingFor, made: {pictures:[3,4], voices, clips}, shots[], price, versions[], spent, agreed: {credits, at, where}, madeBy: {kind, name}, writtenBy, versionOf, versionNumber, notes[], warnings[], cover, file, onDevice, post, marks, updatedAt}`.

**It works when**
- Killing the connection while a plan is written, then retrying with the same key, gives one plan and one charge (API test).
- A new account gets a finished video from one sentence within 200 credits.
- A plan made by a key, approved on the web, still says "Asked in Claude" (test).
- All states are screenshotted in five languages, light and dark, at 375, 640 and 1280 px.

### Release 2: Nothing lost, change by pointing (L)

Built on 2026-12-31. What differs from the table: the backup is one file for everything (`cloud/backup-all.ts`), canvases, picture conversations and assets too, instead of one more export per kind.
Photos are off in production until they were tried with real products (`VIDEO_PHOTOS=1`). The splitting of pasted scripts is tested on answers written the way chats write them; try real ones as well.

| Part | Files | Size |
|---|---|---|
| Projects page merging account and browser work, versions as one row | `cloud/projects/` (`merge.ts` pure, tested), reuse the four lists behind `app-link/work.ts`; add Transcripts and Create conversations | M |
| Backup of Shorts, transcripts and clips | `cloud/backup.tsx`, new `shorts/backup.ts`, `transcripts/backup.ts` | M |
| Changes to a finished video through `copy: true`, linked by `versionOf`. The copy also takes over voice lines whose words and voice are the same (today it reads them again, about 5 credits in a short). | `productions.ts` `copy()`, `contracts` | M |
| Ring and choices | `video/change.tsx` | M |
| Photos in the plan (`photos: assetIds`, a product in `cast` with `refAssetIds`) | `planVideoInput`, box uploader | M |
| Pasted scripts: move `splitScript` and `script-labels.json` to contracts; plan from the result without a writing charge | contracts, `cloud/create/paste.tsx` | S/M |

**It works when** a test browser holding one of every project type shows them all in Projects, and all return after a wipe and restore; changing shot 2 of a finished ad charges only that picture and the joining; version 1 still plays; ten real ChatGPT answers in five languages split correctly.

### Release 3: Your assistant (M + M)
- `/assistants` page; the dialog's content moves there and `openAgentsDialog()` goes to it: `agents.tsx`, `agent-setup.tsx` (M)
- Claude's prefilled address in `ASSISTANT_PAGES` (`claude.ai/customize/connectors?modal=add-custom-connector&connectorName=…&connectorUrl=…`) (S)
- Plan and country questions; the paste path (S)
- Spending limit prefilled on `consent.tsx` (S)
- "Allowed" and "connected" from `lastUsedAt` (S)
- **Ask in…** and the slip (S/M)
- Notes for Claude: stored on the video, returned by `get_video`, named in the tool text (S/M)
- Keep the post text an assistant gives `show_video` (S)
- Lesson slots with written steps for the first ten: `contracts/lessons.ts`, `cloud/learn/` (M)

**It works when** someone who has never done it connects Claude in under 3 minutes without help (watch 3 people); the page changes to "connected" by itself; a real note is carried out by Claude; `agents:skills` and the agent tests pass.

### Release 4: The new shell (L)
- `shell` in `HostFeatures`, about 5 lines in `user-layout.tsx`; component in `cloud/shell/`. Must keep `children` rendered once, and the account, credits, backup and storage dialogs mounted. (M)
- Create page at `/`, choosing by mode in `router.tsx`; own-key mode keeps today's Home (M)
- Tools, Library tabs, account menu, phone tabs (M)
- Theme for the whole app, sign-in, consent and landing; font; new inline-script hash (M)
- Words: labels in five languages. Keep old keys that docs and tests use (`nav.canvas`, `sidebar.moreActions`, …). Update `agent-guide.ts`, the tool texts that name "account menu" or "Agents & API", and the skills, once. (M)
- Docs: a new first section on videos and assistants, canvas under "By hand", five languages; give the docs an address (M/L)
- Phone app: "MCP" pill → "Assistants", plain example sentences (S)

**It works when** every address in [Where everything goes](#where-everything-goes) opens the right page (one test over the list); an old installed local app still opens its pages; `test`, `i18n:check`, web lint, typecheck and the docs test pass; `agents:eval` prompts 9, 13 and 14 pass.

### Release 5: Again, and better (each part ships alone)
- Next episode with "What's new this time?" and the sameness warning (M)
- Web push (M)
- Another language, translated by the server (M)
- Free-text change turned into a priced list of shot changes (M/L)
- "Give me three ideas" and other beginnings from our own writer (M)
- Keep this format: our writer follows a recipe (L)
- Finishing a phone story with a plan (S)
- "Make one like this" without an assistant (L); as built it judges by pictures and cuts, since the web makes no transcript of it
- Tutorial films as data (S for code; filming separate)
- Several looks per account, before any brand switching (M)

**How we know the redesign works.** Server tables already give sign-up → plan → agreed → finished. Add the marks *saved* and *posted* from release 1. No tracking of visitors. Watch:
- finished videos per new account in the first day;
- the share of plans that are agreed to;
- the share of finished videos saved;
- assistants allowed but never used.

Note the numbers for two weeks before release 4.

## Risks

| Risk | What we do |
|---|---|
| **Writing the plan is slow.** Everything hangs on it, and it was never measured. | Measure first; outline first; the page can be closed. |
| **Beginners dislike the cheap version.** Slowly moving stills may disappoint. | Name it honestly and show the example. Test 10 real videos with 5 people before release 1. |
| **The product looks wrong.** AI redraws photos, a real problem for sellers. | Said at upload, at the plan and before posting. Test with 10 real product photos before showing "Add photos". |
| **Work seems lost** when the menu shrinks. | Release 2 before release 4; Tools appears by itself; one notice with real counts. |
| **Two kinds of video** (account and browser copies) confuse people. | One button name, "Edit a copy by hand", and one sentence, always. |
| **Release 1 is long** before anything looks new. | Parts 2, 3, 5 and 6 already help everyone with an assistant; ship them first. |
| **Other companies' menus change.** Claude's filled form, plan limits and Gemini's rules are vendor pages read in December 2026, not clicked through. | Click-test signed in before release 3; keep Copy beside every link; keep these texts apart, so they can change in a day. |
| **Versions fill the account with copies.** | One row per video; "Not now" deletes an unmade version. |
| **Approving on the web bypasses Claude's limit.** | Only up to the price on the button, and the page says so. |
| **Browser notifications are weak on phones.** | The phone app's messages, the count, then web push. |
| **Translations.** About 300 new texts in five languages, my estimate. | Reuse `common:card`; codes, not sentences, from the server; native check of plan, price and stop texts. |
| **Tools fall behind**, since most work goes into the new path. | Accepted. They stay supported, and the editors are not rebuilt here. |

**Not verified:** real planning and making times, staging's prices, Schibsted Grotesk's file size and figures, the vendors' pages when signed in, and the platforms' current rules on AI video.

The mockup's flows were run at 375 and 1280 px and its main screens looked at at 700 px and in dark mode, in one browser, with example content. No user has tried it.
