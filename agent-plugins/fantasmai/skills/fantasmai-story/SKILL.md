---
name: fantasmai-story
description: Makes a story in several scenes with the same characters and places, from script to finished video. Use for a drama, mini-series, short film, documentary, bedtime story or brand film of about a minute or longer, for the next episode of a story, and for changing a shot, character or line in a story the user already has. Not when they give a video to make one like: that is fantasmai-remake.
---

# A story, a drama, an episode

First the rules of the `fantasmai` skill: choose yourself, one question about money at most, look at the result. `get_guide` with topic `stories` has every step. In a story, the `next` field of every result says what to do now: follow it.

## Which story?

- **New:** `create_story`.
- **Next episode:** `list_stories`, `get_story` (read how it ended), then `create_story` with `previousStoryId`. The cast, places, look and language come along.
- **A change:** `list_stories`, `get_story`, then only that part. "The second shot" is the second shot of the whole story, counted across scenes. See "Change one thing".

## Steps

1. **Script, written by you**, with `save_story_script` (free). 40-90 s and 8-14 shots suit a vertical drama. One speaker per shot: a conversation is one shot per line. Give each person a fixed look in `description` (age, hair, clothes) and a `voice`. [references/drama.md](references/drama.md) has structures that hold people.
2. **Look:** `update_story` with style, light, music (`add_music`), and captions `drama`. Before any picture is made.
3. **Price, once:** `missingCredits` in the result is the price of everything. Offer a cheaper version: clips only for the shots where movement tells the story; the others stay pictures that slowly zoom.
4. **Sheets:** `make_story_sheet` for each main character, `view_files`, then `update_story_cast` with `refAssetIds`. **Without that last call no shot follows the sheet.**
5. **Keyframes:** `make_story_takes` with `kind: "keyframe"`, wait with `get_generation` on `batch.id`, look at all of them. Redo weak ones with `make_story_keyframe` and a `note`.
6. **Voices:** `make_story_takes` with `kind: "voice"`. If `get_story` shows a `problem` on a shot, its line is longer than the shot: shorten the line or lengthen the shot.
7. **Above 500 credits for the clips:** show the pictures and ask once more. Otherwise go on.
8. **Clips:** `make_story_takes` with `kind: "clip"`.
9. **Video:** `render_story`, or `render_local_story` on the user's computer (free). Read `warnings` and fix them first.
10. **Look at it**, then hand it over: the video, a title that names the episode, a post caption, 4-6 hashtags, credits spent and left, and the open question for the next one.

## Change one thing

| The user says | You do |
| --- | --- |
| "The second shot looks fake" | `make_story_keyframe` with a `note` on what to change, look at it, then `make_story_clip` if the shot had a clip, then render again |
| "She should say…" | `update_story_shot` with the line, `make_story_voice_line`, render again |
| "Make him older" | `update_story_cast` with the description, a new sheet, pick it, then the shots he is in |
| "Faster" | `update_story_shot`: shorter shots, `hidden` for one that isn't needed |

Everything else keeps its pictures, voices and clips. Say what it costs only if it is more than one shot.

Whole runs: [examples/drama.md](examples/drama.md), [examples/next-episode.md](examples/next-episode.md).
