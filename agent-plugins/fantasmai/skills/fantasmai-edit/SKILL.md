---
name: fantasmai-edit
description: Edits the user's own videos and photos on their computer into one finished video, with trims, music, captions, titles and voice, and makes titles, charts and animations with code. Use for holiday videos, event recaps, vlogs, product demos, before-and-after, adding captions or music to a video, animated text and graphs, an animated explainer drawn with code, an explainer on an animated map (how a metro line, a border or a trade route changed), a 3D explainer that shows how something works inside, a cat meme with cut-out green-screen clips in one picture (POV memes), or a ranking of real funny clips ("Ranking the funniest cat moments"). Also for a kind of video nothing here describes, and to save, share or add recipes for videos.
---

# Cutting the user's own footage

On the user's computer, free, nothing uploaded, their files never changed. `get_guide` with topics `local`, `captions` and `code` has every option.

**Only online tools?** You can't see their files. They can connect Fantasmai on their computer (web app, Agents & API), or use "Add my video" in Shorts in the web app.

## Steps

1. `add_local_files` with the folder. Then `view_local_media` on **every** file before you cut: what happens, where is the best second, which way is it filmed?
2. If people talk: `transcribe_media` and `read_transcript`, so no sentence is cut in half.
3. Decide the cut. Start with the strongest picture, not the first in time. 2-4 s a shot with music, whole sentences when somebody talks. End on a picture that feels like an end.
   - Shape: 9:16 for TikTok, Reels and Shorts; for a file to keep or for YouTube, the shape it was filmed in. `frameMode: "fill"` crops, `"fit"` leaves bars.
4. Music: `add_local_music`, or the user's own file. For music alone about 0.6, under a voice 0.2 with `duck: true`.
5. Titles, numbers, maps, charts: write a small web page, `preview_code_clip`, then `render_code_clip` with `transparent: true` and put it in `overlays`.
   - A whole scene drawn to a voice: the voice first, then `read_transcript` with `words: true`, and draw to those times ([example](examples/drawn-to-the-voice.md)).
   - A meme with several cut-out cats in one room, with names and "POV: …" on top: a page takes the green out of the clips and draws all of it, then a sound for every reaction ([example](examples/cut-out-meme.md)).
   - A ranking ("the funniest dog moments", 5 to 1): real videos, never generated ones. Find about three times as many as you need, watch every one, keep the few that are really funny, and lay the list over them ([example](examples/ranking.md)).
   - A map explainer (how a metro, a border or a route changed): the facts from sources first, then a page with real map data on which lines grow and trains or ships move, with drawn scenes in between. Never a generated map ([example](examples/map-explainer.md)).
   - A 3D explainer (why something hurts, how a plant or a machine works inside): the facts first, then a few models you draw yourself, cut open, on the guide's ready stage with light, camera, captions and labels ([example](examples/3d-explainer.md)).
   - **Another kind:** read guide topic `recipes`. Look for account recipes with `list_account_recipes` if connected, and `list_recipes` locally. For a new format, try the hardest part, then offer to save it. Only save on request. Keep local files on the computer ([example](examples/own-recipe.md)).
6. `render_local_video`. `hasAiMedia` is true only if something in it was made by AI.
7. Look at the result, fix it, and give the user the path. If it is something to post, add a title, a caption and 4-6 hashtags.

It is free and can be done again, so don't ask before the first version. Show it, say what you chose, and offer one thing you could change.

Something is missing, such as a picture of the place? `find_free_videos` has openly licensed ones; give the user the credit line from the result.

Whole runs: [examples/birthday.md](examples/birthday.md), [examples/title-over-video.md](examples/title-over-video.md), [examples/drawn-to-the-voice.md](examples/drawn-to-the-voice.md), [examples/cut-out-meme.md](examples/cut-out-meme.md), [examples/ranking.md](examples/ranking.md), [examples/map-explainer.md](examples/map-explainer.md), [examples/3d-explainer.md](examples/3d-explainer.md), [examples/own-recipe.md](examples/own-recipe.md).
