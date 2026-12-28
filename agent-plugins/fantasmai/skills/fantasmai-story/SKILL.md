---
name: fantasmai-story
description: Makes a story in several scenes with the same characters and places, from script to finished video. Use for a drama, mini-series, short film, documentary, bedtime story or brand film of about a minute or longer, for the next episode of a story, and for changing a shot, character or line in a story the user already has. Not when they give a video to make one like: that is fantasmai-remake.
---

# A story, a drama, an episode

First the rules of the `fantasmai` skill: choose yourself, one question about money at most, look at the result. `get_guide` with topic `video` has every option.

## Which story?

- **New:** the steps below.
- **A series:** the steps for the first episode, with `season` in `plan_video`: a title, and for each of its 2 to 10 episodes a `title`, `hook`, `premise` and `cliffhanger`. Tell the user the season in one line for each episode, and ask about the price of the first one only.
- **Next episode:** `get_video` without an id finds the one before; with `script: true` you read how it ended. Then the steps with `previousVideoId` in `plan_video`. The cast, places, look, voice and length come along, so the script holds only `scenes`. A finished episode of a series answers with `nextEpisode`. For a story made another way: `list_stories`, `get_story`, `previousStoryId`.
- **A change:** see "Change one thing".

## Steps

1. **Script, written by you.** 40-90 s and 8-14 shots suit a vertical drama. One speaker per shot, as `dialogue` ("Nadia: …"): a conversation is one shot per line, at most 12 words. Give each person in `cast` a fixed look in `description` (age, hair, clothes) and a `voice`, and name them in each shot's `characters`. [references/drama.md](references/drama.md) has structures that hold people.
2. **`plan_video`** with the wish as `brief`, `kind` (`drama`, `documentary` or `short`), `targetSec`, the `script`, and a `look` that fits: light, palette. Nothing is made yet.
3. **Fix** what `warnings` names with `change_video` (free).
4. **Price, once:** `price.total`, and from `versions` a cheaper one. Clips go first to the opening, the ending and shots with `animate: true`; mark the shots where movement tells the story.
5. **`start_video`** with `maxCredits` = what they agreed to. The server draws each main character first, so they look the same everywhere, then makes pictures, voices, clips and the finished video.
6. **`get_video`** with `waitSeconds: 50` until it isn't `running`. Above 500 credits it waits once with the pictures (`waitingFor` is `pictures`): look at them with `view_files`, change weak ones, show them, ask, and `start_video` again.
7. **Look at the video**, then hand it over: a title that names the episode, a post caption, 4-6 hashtags, credits spent and left, and the open question for the next one.

## Change one thing

`get_video` without an id shows the latest videos. Then only what changes, and `start_video`:

| The user says | `change_video` with |
| --- | --- |
| "The second shot looks fake" | `shots: [{ shot: 2, note: "real skin, plain daylight, no glow" }]` |
| "She should say…" | that shot's `dialogue` or `voiceover` |
| "Warmer, more like an old film" | `look`: every picture is made again, so say the price |
| "Faster" | shorter lines, `remove: true` for a shot that isn't needed |

"The second shot" is the second one people see, counted across scenes. A story that `get_video` doesn't list was made by hand: `list_stories`, `get_story`, `make_story_keyframe` with a `note` (and `make_story_clip` if the shot had a clip), then `render_story`, or `render_local_story` on the user's computer. For "make him older", `update_story_cast` changes the person first. Say what it costs only if it is more than one shot.

To choose every picture together with the user, `get_guide` with topic `stories` has the way by hand.

Whole runs: [examples/drama.md](examples/drama.md), [examples/next-episode.md](examples/next-episode.md), [examples/season.md](examples/season.md).
