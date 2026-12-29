<!-- Made by `pnpm agents:skills` from the tools themselves. Don't edit it by hand. -->
# Every tool

Names and first lines only. The tools' own descriptions say what each input means. Prices and models change: `list_models` and `estimate_cost` have today's.

## On the user's computer (free)

`save_to_computer`, `render_local_story` and `upload_local_file` are there only with an API key.

- `study_video`: For "make one like this", "use this as a reference", "same style, my product": measures what makes a video work, however long it is.
- `get_guide`: Read this first.
- `check_computer`: Says how powerful the user's computer is and what that means for the work done on it: writing down speech for captions, cutting long videos into clips, joining videos, and making AI pictures and clips on its graphics card.
- `choose_local_services`: Saves which work the user wants done on their own computer, and how: captions and transcripts, clips of long videos, finished videos, AI pictures, AI clips.
- `add_local_files`: Lets you use videos, images, audio or subtitle files that are on this computer: give full paths, or a folder to add its media files.
- `find_free_videos`: Searches Wikimedia Commons for videos that are openly licensed or in the public domain, with a direct link, licence and author for each.
- `download_media`: Saves a video, image, audio or subtitle file from a direct public link to this computer, ready to use in a render.
- `list_local_media`: The files you can use here, newest first, with their ids and paths.
- `view_local_media`: Shows you frames of a local video, each with its time in seconds, or an image, so you can choose what to use, trim well, write captions that fit the picture, and check a finished render.
- `save_local_image`: Saves a picture on this computer: a moment of a local video, or of a web page you wrote.
- `add_local_music`: Saves one of Fantasmai's own royalty-free sounds on this computer and returns its id.
- `transcribe_media`: Writes down the speech in a local video or sound, sentence by sentence with times: to summarise or quote it, find the best moments, or caption it.
- `read_transcript`: Gives you a transcript, or any subtitle file, as lines with their times.
- `list_recipes`: The recipes there are for kinds of video: the user's own, kept on this computer, and the built-in ones.
- `read_recipe`: One of the user's recipes in full: its steps, and the pages and other text files that belong to it.
- `save_recipe`: Writes down how a kind of video is made, so that it takes minutes the next time, and so that the user can pass it on.
- `share_recipe`: Puts one of the user's recipes into a single file that they can send to anyone, like a plug-in: in a chat, by email, or as a download on a site.
- `add_recipe`: Adds a recipe the user got from someone else or found online: a .recipe.zip, a RECIPE.md, an unpacked folder, a direct link, or pasted text.
- `delete_recipe`: Deletes one of the user's recipes from this computer for good, with its files.
- `preview_code_clip`: Opens a web page you wrote and shows you how it looks at the moments you ask for, with any errors it reported.
- `render_code_clip`: Turns a web page you wrote into a video clip on this computer, frame by frame at exact times, so it is always smooth.
- `generate_local_image`: Makes a new picture from words, or from up to 4 pictures, on the graphics card of this computer: free, without an account, and nothing is uploaded.
- `generate_local_video`: Makes a new video clip from words, or from a picture that starts to move, on the graphics card of this computer: free, without an account, and nothing is uploaded.
- `add_frame_sequence`: Makes a clip from a folder of numbered pictures, as Blender, After Effects, Manim and other tools render.
- `render_local_video`: Trims and joins local videos and images, in order, into one MP4 on this computer: footage, AI clips and clips made with code in any mix, with see-through graphics on top, on-screen captions, subtitle files, voiceovers, music, sound effects, crossfades and a watermark.
- `find_reactions`: Listens to a local video for laughter, applause, cheering, shouting and loud action, and answers when they are, strongest first, each with a clip around it that shows mostly what came before.
- `make_clips`: Makes short captioned videos out of the best moments of ONE long local video, each saved as its own MP4 on this computer.
- `get_local_job`: A download's or render's status, progress and result.
- `cancel_local_job`: Stops a download or render on this computer.
- `remove_local_media`: Takes a file off the list.
- `open_app`: Opens something on the user's screen: a finished video, picture or sound of this computer in their own player, the page of something made in the account, or the Fantasmai web app, one of its pages or projects, in their browser.
- `save_to_computer`: Downloads generated images, clips, voiceovers or uploads from the Fantasmai account to this computer, by asset id.
- `render_local_story`: Renders a cloud story on this computer instead of the server: downloads its clips, keyframes, voice lines and music, then joins them with its captions and transitions.
- `upload_local_file`: Uploads ONE local file to the user's Fantasmai account and returns its asset id, for tools that need it there: an image or audio file as a first frame, reference or music, or an MP4 for render_video, use_story_clip, the phone app or the web app's Library.

## Online (the user's account, some spend credits)

- `plan_video`: Start here for any new video up to 20 minutes: a short, ad, explainer, drama, documentary or the next episode.
- `start_video`: Makes a planned video from start to finish: characters, pictures, voices, clips, captions, music and the finished file.
- `get_video`: How far a video is, what it cost, warnings, and the finished file with its link.
- `show_video`: Shows the user one of their videos in the chat, where the assistant's app can: the finished video in a player with your post text to copy, or how far it is.
- `change_video`: Changes a planned, stopped or finished video and says what that costs; start_video then makes only what changed.
- `stop_video`: Stops making a video.
- `study_upload`: For "make one like this", "use this as a reference", "same style, my product": measures a video in the account: where it cuts, how long shots last, and its opening and every shot as small pictures for you to look at.
- `save_format`: Keeps how a studied video is built, to make others like it: its hook, what each part is for and until when, captions, sound and look, in your own general words.
- `list_formats`: The formats saved with save_format, newest first.
- `delete_format`: Deletes a saved format for good, with what was measured of the video it came from.
- `list_account_recipes`: Find private video recipes across chats and devices, plus built-in examples.
- `read_account_recipe`: Read a private recipe including its settings and creative instructions.
- `save_account_recipe`: Save a reusable format in the user's account or revise it in ordinary language.
- `recipe_history`: List saved versions of an account recipe with what changed, newest first.
- `restore_recipe`: Restore a chosen revision as a new version when requested.
- `delete_account_recipe`: Permanently delete one account recipe and its history only on explicit request.
- `save_brand`: Saves once what makes the user's videos look like theirs: @handle, logo, colors, narrator, caption style, and the words every video ends on.
- `make_cover`: Makes a cover or thumbnail: large, correctly spelled words over a picture of the video, with the user's logo and color if they saved a look.
- `check_video`: Finds why people would swipe a video away: a slow opening, a line too long for its shot, a picture that stays too long, an end that says nothing, no captions or music, each with the shot and what to do.
- `list_app_projects`: What the user has in their web app, newest first: canvases, Shorts, stories written there, and long videos with the clips made of them; or the files in its Library; or tried image prompts to learn from.
- `read_app_project`: What is in one, by its id.
- `view_app_project`: A picture of it: a canvas or some of its items; a Short's or story's shots, or frames of its finished video; clips with their crop, title and captions as they will look.
- `create_app_project`: Starts one in the user's web app, where they see it and can go on by hand.
- `edit_canvas`: Puts texts, pictures, clips, sounds and generators on a canvas, and changes, connects, groups, arranges or removes them.
- `edit_short`: Writes or changes a Short in the web app: its shots, voice, captions, music, look, people, watermark and closing card.
- `edit_clips`: Adds, changes or removes the short clips of a long video in the web app: where each starts and ends, its title, how the frame follows the speaker; corrects words; and sets how all of them look.
- `run_app_project`: Makes what a project of the web app still misses, in the user's browser, while they watch: a canvas's generators; a Short's or story's pictures, voice lines and clips, and then the finished video; the videos of clips.
- `get_account`: The account's credit balance, the cloud storage it uses and what that costs, the look saved for its videos, and the credit cap of this key or connected app.
- `list_models`: The image, video and speech models this account can use now, with what each can do, its lengths, resolutions, shapes and prices in credits.
- `estimate_cost`: The credits a request would cost, and whether its model takes it, without starting anything: kind "video" or "image", "audio", or "render".
- `get_topics`: Current trends, news, app updates and ready video ideas that Fantasmai's team publishes for creators, newest first, each with a short summary, a topic line to build a video on, and a link.
- `generate_image`: Makes 1-4 images from a prompt: pictures, product shots, thumbnails and covers, stills for a video, or the first frame of a clip.
- `generate_video`: Makes one AI video clip of a few seconds from a prompt, best from a first frame you made and checked, or following reference images.
- `generate_speech`: Reads up to 2000 characters aloud as an audio file: one line per shot works best, so each fits its clip.
- `draft_short`: A text model turns an idea into a short's script: a title and 3-8 shots, each with a picture prompt, a spoken line or caption, and a length.
- `render_video`: Joins the account's videos and images, in order, into one captioned MP4: trims, stills that slowly zoom, crossfades, a voiceover per clip, captions, music and sound effects.
- `create_story`: Starts an empty story to work on step by step yourself, with full control over every take.
- `save_story_script`: Saves a script you wrote yourself: title, logline, characters, places, and scenes with their shots.
- `draft_story_script`: A text model writes the title, logline, characters, places and scenes from the story's idea, replacing its scenes.
- `draft_story_shots`: A text model writes one scene's shots, replacing the scene's shots.
- `update_story`: Changes a story's settings: title, language, visual style, narrator's voice, music, and caption look.
- `update_story_cast`: Adds, changes or removes one character or place: its name, look, voice and reference images.
- `update_story_shot`: Changes one shot: what it shows, camera, length, characters, dialogue, voiceover, how it joins the shot before, which keyframe or clip it uses, which part of its clip plays, and whether it is in the video.
- `list_stories`: The user's stories, last changed first: id, title, idea, shape, how many scenes and shots, length and a cover.
- `get_story`: A whole story: style, characters, places, and scenes with their shots, each with the asset ids of its keyframe, voice line and clip, what is being made or failed, how many of each are missing and what they cost, and what to do next.
- `make_story_sheet`: Draws a reference sheet of one character or place, from its description, the story's style and the images already in its refAssetIds, so it looks the same in every shot.
- `make_story_takes`: Makes what is still missing across the story in one go: kind "keyframe", "voice" or "clip".
- `make_story_keyframe`: Draws one shot's still from its description, its place, its characters' reference images, its scene's first picture and the story's style: to try again with a note, or after changing the shot.
- `make_story_voice_line`: Reads one shot's voiceover and dialogue in the character's or story's voice and language.
- `make_story_clip`: Turns one shot's keyframe into a silent video clip at the shot's length: to try again with a note, or after changing its keyframe.
- `use_story_clip`: Plays one of the account's videos in a shot instead of an AI clip: the user's footage, a clip made with code, or any generated clip.
- `render_story_animatic`: A preview of the story before paying for clips: each keyframe held for its shot with a slow zoom, its voice line, captions and music.
- `render_story`: Joins the story into one MP4: each shot's clip with its voice line, captions, transitions and music.
- `list_files`: Finds images, videos and audio kept in the account, newest first: everything generated, rendered or uploaded, on any device.
- `view_files`: Shows you up to 4 of the account's images or videos as pictures, so you can check what was made before building on it: faces, hands, text, whether shots match, where to trim.
- `show_files`: Shows the user up to 8 of the account's files in the chat, where the assistant's app can: pictures side by side, clips and voices in a player, each with a button to open it.
- `upload_image`: Puts a PNG, JPEG or WebP image in the account, to use as a character or style reference, a clip's first or last frame, or a still in a video.
- `upload_audio`: Puts an MP3, M4A, AAC, WAV or Ogg file in the account: the user's music or a recorded voice, for render_video or a story's music.
- `upload_video`: Puts an MP4 in the account from a public link: the user's own footage, or a clip made with code.
- `add_music`: Puts one of Fantasmai's own royalty-free sounds in the account and returns asset.id.
- `delete_asset`: Deletes a file from the account for good: links to it stop working and it drops out of stories.
- `get_generation`: Where a job is: status, progress, results and what to do next.
- `list_generations`: The account's latest jobs, newest first, with status, results and credits: to pick up work after a break, or to check whether a paid call started before repeating it.
- `cancel_generation`: Stops a job, or a batch from make_story_takes.

## Limits and costs
- A finished video: up to 20 minutes, 720p or 1080p, 16:9, 9:16 or 1:1, 30 fps MP4. Over 5 minutes or 60 clips it is joined on the user's computer, not on our server.
- Clips made with code: up to 300 s, 60 fps, no sound of their own. Overlays: up to 30, only in render_local_video.
- Local renders, transcripts and downloads are free. A file on this computer may be of any size; a download, up to 10 GB. One render or transcript runs at a time.
- Transcripts: the first one downloads a speech model (80 MB, or 252 MB for accurate) and a 14 MB part. An hour of video takes roughly 10-30 minutes with fast, two to three times as long with accurate.
- Local rendering needs Google Chrome or Microsoft Edge. Windows and macOS work; Chrome on Linux usually can't make the sound track.
- Generating costs credits: held when a job starts, charged only for what succeeds. estimate_cost says how many before you start.
- Joining in the cloud costs 2 credits per started 10 s on the server, or 1 in the user's open web app.
- Files kept in the account use its cloud storage. Past a free amount they can cost credits every 30 days: get_account shows storage.usedBytes and, when storage has a price, storage.pricing. Tell the user before uploading files there, and offer to delete_asset the ones they no longer need. Files on their computer cost nothing.
- A video from plan_video never costs more than start_video's maxCredits, whatever happens. Parts that fail cost nothing.
- An account runs about 4 jobs at a time. RATE_LIMITED means wait for one; make_story_takes paces itself.
- Pass an idempotencyKey to every paid call that has one, so trying again never pays twice.
- Links to files stop working after some hours; list_files with ids gives new ones.
- Prompts and generated media are checked for safety. If something is refused, change the request; don't look for a way around it.
- Never put real people into made-up situations, or use footage, music or voices the user has no right to.
- Finished videos that contain AI-generated media are labelled as AI-generated in the file. Also tell the user to use the platform's AI label when they post.
