---
name: fantasmai-clips
description: Turns a long video into short vertical clips with captions, framed on the speaker, with a hook title. Use when the user has a podcast, interview, talk, webinar, lesson, stream, match or vlog and wants the best moments, highlights, shorts or reels out of it.
---

# The best moments of a long video

With the tools on the user's computer it is free, and nothing is uploaded. `get_guide` with topic `clipping` has every option.

**Only online tools?** Work in their open web app instead (guide topic `projects`). `list_app_projects` with `what: "files"`: is the video in the Library? If not, ask them to add it there, and give them the link. Then `create_app_project` with kind `clips`, `read_app_project` until all lines are read, choose the moments as below, `edit_clips` in one call, `view_app_project`, and `run_app_project`, which names the price first. A run of it: [examples/in-the-web-app.md](examples/in-the-web-app.md). Is the app closed? `list_app_projects` still lists the long videos kept in the account: read them, choose and `edit_clips` right away, and give the link only for looking at the clips and making them. Nothing listed and they can't open it? With a transcript they paste, you can still pick the moments and write titles and captions.

## Steps on the computer

1. `add_local_files` with the video. If the result names subtitles beside it, add those too.
2. The words: use those subtitles, or `transcribe_media` (`accurate` for anything but clear English, if their computer is fast enough). Then `read_transcript` to the end. Read all of it before you choose.
   - No subtitles and the transcript failed? Say what is wrong and ask for the text. Never cut a talk at equal lengths, and never call a clip "Clip 1".
3. Choose the moments yourself. A good one opens with a line that makes people stay, holds one whole thought, ends on its payoff, and makes sense to somebody who hasn't seen the rest. 20-60 s. Leave out greetings, sponsors and housekeeping. Never cut so that somebody seems to say something they didn't.
   - Games, sports, vlogs, shows: `find_reactions` proposes clips around laughter, applause and action. Look at each.
   - Found fewer good ones than asked for? Make those, and say so.
4. `view_local_media` once inside each moment: is there something to see? Slides and screens need `frameMode: "blur"` or `"fit"`.
5. `make_clips`, all in one call, each with a `title`: a hook of up to about 60 characters, in the video's language, true, and not the clip's first sentence again.
6. `get_local_job` until it has succeeded, then look at each clip.
7. In your last message, for every clip, strongest first: its path, title, a post caption and 4-6 hashtags. Then ask them to check the captions before posting: names are often misheard.

The first time, `transcribe_media` answers with what their computer can do: ask that one question, wait, save it with `choose_local_services` and go on. Otherwise don't ask how many, how long or which style, and don't ask for permission: it is free and can be done again. Without a number, make 3 to 8.

A whole run: [examples/mountain-talk.md](examples/mountain-talk.md).
