# Fantasmai release notes

## Unreleased

+ [Added] Fantasmai Cloud: sign in with a code sent to your email, and your canvases, chats, assets and generation history sync automatically between your devices.
+ [Added] Generate images and videos with Fantasmai models using credits. Generate buttons show what a generation will cost, and stopping a generation refunds its credits.
+ [Added] Buy credit packs from the account menu.
+ [Added] Invite friends with your referral code; you both get credits when they join.
+ [Added] The interface is available in English, Spanish, Japanese, Brazilian Portuguese and Simplified Chinese. It follows your browser's language until you pick one in Settings → Preferences or the language menu.
+ [Added] A Fantasmai mobile app for Android and iOS that uses the same account and credits.
+ [Added] The website now shows what Fantasmai does before you sign in, how it works with ChatGPT and Claude, and a box for your first idea, which opens as a new video once you have signed in.
+ [Added] Connect Gemini, Grok and Muse to Fantasmai, besides Claude, ChatGPT, Codex and Cursor. Account menu → Agents & API has the steps for each, and the mobile app copies the address and opens the right page.
+ [Changed] The canvas assistant and the Create agent reply in your language.
+ [Changed] The prompt library shows prompts in your language, with translated titles and tags.
+ [Changed] Plugins come from the Fantasmai plugin source and show their names, guides and settings in your language.
+ [Changed] With Fantasmai Cloud, generation runs on Fantasmai models only: your own channels, API keys and plugin installs are turned off.
+ [Changed] In stories and whole videos, the pictures of a scene now match each other better: the first one is made first, and the others follow its place, light and look. The image model is also told which reference image shows which character, place or style.

## v1.1.0 - 2026-12-19

+ [Added] Dragging nodes on the canvas snaps them into line with nearby nodes and shows guide lines. Hold Alt while dragging to turn it off.
+ [Added] With your own API keys, Settings → Preferences sets the default value of each generation option, used by new canvas nodes and the Create page.
+ [Changed] The canvas shows original images. Settings → Preferences → Make image thumbnails (off by default) brings thumbnails back for images added afterwards.
+ [Changed] Smoother animations, loading placeholders, thinner scrollbars and a clearer keyboard shortcuts dialog.
+ [Fixed] Switching nodes or closing the prompt panel while a generation or retry is running no longer cancels it.
+ [Fixed] Regenerating or retrying an image no longer sends that image back as its own reference, and dropped files with no file type are recognized.
+ [Fixed] With your own API keys, channel addresses that already end in a version (such as Volcano Ark's `/api/v3`) work, and Seedance accepts canvas images, videos and audio as references.

## v1.0.0 - 2026-11-24

+ [Changed] Fantasmai is built on Infinite Canvas 1.0.0: the web and local versions are separate products, organized into Home, Create, Canvas, Assets and Inspiration.
+ [Changed] Version 1.0.0 doesn't read data from Infinite Canvas v0.20.0 or earlier; the web version uses new browser storage, so older content isn't carried over.
+ [Added] A redesigned plugin system with online installs and updates.
+ [Added] A rebuilt agent: chat to create on the Create page and on canvases, and connect external agents over MCP.
+ [Changed] The Codex plugin installs straight from GitHub; you no longer need to clone the repository.
