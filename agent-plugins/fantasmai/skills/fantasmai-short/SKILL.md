---
name: fantasmai-short
description: Makes one finished short video of up to a minute from an idea, with script, pictures, voice, captions and music, for TikTok, Instagram Reels or YouTube Shorts. Use when the user asks for a short, reel, TikTok, explainer, fun fact, story time or news video on a topic, or a new language version of a short they have.
---

# A short from one idea

First the rules of the `fantasmai` skill: choose yourself, one question about money at most, look at the result. `get_guide` with topic `shorts` has every step for the tools you have.

## Steps

1. **Script, written by you.** 9:16, 4-8 shots of 4-6 s. For each: what the picture shows, the spoken line, the caption. Hook in the first 2 seconds, one idea, a last line that asks something or leads back to the start. [references/hooks.md](references/hooks.md) has openings and beat plans that work.
2. **Price.** `list_models` once, `estimate_cost` for one picture (and one clip). Two versions:
   - *moving pictures*: one still per shot, slowly zooming. Costs little; right for facts, news, stories told by a voice.
   - *AI video*: a clip per shot. Several times the price; right when movement is the point.
   No budget named? Offer the first, and give the price of the second in the same question.
3. **Look.** Make the first shot's still and check it with `view_files`. Make the others with that one in `referenceAssetIds`, so people and style stay the same. [references/pictures.md](references/pictures.md) says how to write the prompts.
4. **Voices.** `generate_speech` for each line. A shot must last at least as long as its line: read `durationSec` in the result.
5. **Clips**, only in the AI video version: `generate_video` from each still (`firstFrameAssetId`).
6. **Music.** `add_music`, quiet (0.2) and ducked under the voice.
7. **Join.** `render_video`; on the user's computer `save_to_computer` and then `render_local_video`, which is free.
8. **Look at it**, fix what is wrong, then hand it over: the video, a title, a post caption, 4-6 hashtags, credits spent and left.

At most 4 jobs run at a time. Start several, then wait with `get_generation` and `waitSeconds: 50`. Give each paid call its own `idempotencyKey`, and the same one when you repeat that call.

## Other requests

- **Another language:** keep the pictures. Translate each line to about the same length, new voices with `language`, new captions, join again.
- **Three hooks:** make only the first shot three times and join three versions.
- **No idea yet:** `get_topics` shows what is trending; suggest three, then make the one they pick.
- **It should go on as a series:** use `fantasmai-story`.

## Check before you hand it over

- Is the first line said within 2 seconds, and readable without sound?
- Is any line cut off (`warnings` in the result)?
- Is something new on screen at least every 8 seconds?
- Does the last line give a reason to comment, share or watch again?

A whole run, with every call: [examples/flamingos.md](examples/flamingos.md).
