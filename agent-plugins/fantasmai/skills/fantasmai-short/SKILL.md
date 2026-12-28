---
name: fantasmai-short
description: Makes one finished short video of up to a minute from an idea, with script, pictures, voice, captions and music, for TikTok, Instagram Reels or YouTube Shorts. Use when the user asks for a short, reel, TikTok, explainer, fun fact, story time or news video on a topic, or a new language version of a short they have.
---

# A short from one idea

First the rules of the `fantasmai` skill: choose yourself, one question about money at most, look at the result. `get_guide` with topic `video` has every option.

## Steps

1. **Script, written by you.** 5-8 shots for 30 s, 9:16. For each, `description` (what the picture shows) and `voiceover` (one short sentence, at most 14 words; it is also the caption). Hook in the first 2 seconds, one idea, a last line that asks something or leads back to the start. [references/hooks.md](references/hooks.md) has openings and beat plans that work, [references/pictures.md](references/pictures.md) says how to describe pictures.
2. **`plan_video`** with the user's wish as `brief`, the `script`, `kind` (`short`, or `explainer`), `targetSec`, and `maxCredits` if they named a budget. Nothing is made yet, and a script of yours costs nothing.
   - Somebody or something in more than one shot goes in `cast` with a fixed look, and in those shots' `characters`.
   - Leave `durationSec` out: each shot is as long as its line.
3. **Read the answer.** Fix what `warnings` names with `change_video` (free). Then `price.total` and `versions`: `pictures` (stills that slowly move) suits facts, news and stories told by a voice; `some_clips` and `all_clips` cost several times as much and suit movement.
   - They named a budget and it fits: start, and say the price in one line.
   - They named none: the script in a few lines, the price, one other version, one question.
4. **`start_video`** with `maxCredits` = what they agreed to.
5. **`get_video`** with `waitSeconds: 50` until `status` isn't `running`. The server makes everything, even if the chat closes.
6. **Look at it** (`view_files`, or `view_local_media` when it was joined on the computer). Something wrong? `change_video` with only that, then `start_video` again: only what changed costs.
7. **Hand it over:** the video, a title, a post caption, 4-6 hashtags, credits spent and left.

## Other requests

- **Another language:** `get_video` without an id finds it. `change_video` with `copyInLanguage` and every shot's line translated to about the same length, then `start_video`. The pictures are used again. One copy for each language.
- **A short that isn't in that list:** `list_files` and `list_generations` find its parts; new voices with `generate_speech`, then `render_video` with the same pictures.
- **Three hooks to choose from:** `openings` in `plan_video`, two beside the one in your script, each with its own angle. Show all three in one line each, say which you would take, and `start_video` with `opening`. Two finished versions to test against each other: `change_video` with `copy: true` and the other first line, then `start_video` on the copy.
- **"Why does nobody watch it?":** `check_video` names the shots and what to do; look at the pictures yourself. Then `change_video` with better lines.
- **A kind of video that has its own order** (tips without people, news, a small animated tale, how something works, a home for sale, one person talking): `template` in `plan_video`. `get_guide` topic `templates` says what each shot does.
- **A thumbnail:** `make_cover` with 3 to 5 words, free.
- **The user wants to choose every picture:** the way by hand is in `get_guide`, topic `shorts`.
- **No idea yet:** `get_topics` shows what is trending; suggest three, then make the one they pick.
- **It should go on as a series:** `fantasmai-story` says how the next episode works.

## Check before you hand it over

- Is the first line said within 2 seconds, and readable without sound?
- Do the pictures show what the lines say, and does everybody look the same throughout?
- Is anything in `warnings`?
- Does the last line give a reason to comment, share or watch again?

A whole run, with every call: [examples/flamingos.md](examples/flamingos.md). Another language: [examples/in-portuguese.md](examples/in-portuguese.md).
