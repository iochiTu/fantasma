# Clips made with code

Agents can draw video with code: a web page (three.js, React, HTML/CSS, canvas, SVG, GSAP), or a tool that renders files
(Remotion, HyperFrames, Blender, Manim). A finished video should be able to mix those clips with AI clips (MiniMax H3 and
others), the user's footage and downloads, whether code makes one title card or the whole thing.

## One rule
A clip is a clip. Code becomes an ordinary media file as early as possible, and everything after that (trims, captions, voices,
music, crossfades, stories, the web app) treats it like any other. Nothing downstream needs to know what drew it.

## The three ways in
| The agent has | It calls | What happens |
|---|---|---|
| A web page: an HTML file, HTML text, or a dev server on this computer | `preview_code_clip`, then `render_code_clip` | The local agent opens it in the computer's Chrome or Edge with a clock it controls, takes a picture of every frame and encodes them |
| A folder of numbered pictures (Blender, After Effects, Manim) | `add_frame_sequence` | The same encoder joins them |
| A video file (Remotion, HyperFrames, Manim, FFmpeg) | `add_local_files` | As before |

An opaque clip is an MP4 (H.264). A transparent one is a WebM (VP9 with alpha), which Remotion, HyperFrames and Manim can also make.

## The ways out
- **`render_local_video`**: code clips and AI clips side by side in `clips`, and `overlays` on top: transparent titles, lower thirds,
  charts and logos over any footage, placed, timed, faded. Free, on the user's computer.
- **`render_local_story`** with `shotClips`: local clips stand in for shots of a cloud story, uploading nothing.
- **The account** (when the user wants it there): `upload_local_file` now takes MP4s, `upload_video` takes a public link for agents
  without a computer (ChatGPT), and `use_story_clip` puts a video in a story's shot. From there `render_video`, `render_story`, the phone
  and the web app use it, and the open web app copies it to its Library like other files agents make.
- **The web app**: Shorts already takes the user's videos; a story's shot now does too ("Use my own clip").

## Why capture frame by frame
Recording the screen drops frames and depends on the computer's speed. Instead `page-clock.js` replaces the page's clock
(`performance.now`, `Date`, timers, `requestAnimationFrame`), and holds CSS, Web Animations, SVG and `<video>` at the same moment. The page
is moved on 1/30 s at a time and photographed. A slow computer takes longer and gives the same video.

## Safety
- The page runs in a browser of its own with an empty profile: none of the user's sign-ins, history or extensions.
- Only the page's folder is served, only web and media file types, never hidden files, and never through a link that leaves the folder.
- The page may load public files (libraries, fonts), but no other address on this computer or its network, except the dev server it was given.
  Names are looked up first, so one that leads back to this computer is refused, and pages from a folder can't open WebSockets.
- The browser is driven over a private pipe, not a debugging port other programs could use.
- Uploaded videos are measured, limited and checked for safety on stills, as phone renders are.

## Limits
- A code clip has no sound of its own: lay a voice, music or effects over it in the render.
- Pages that draw in a Web Worker with their own clock aren't held. They can define `window.fantasmaiSeek = (seconds) => …`.
- JSX/TSX must be built first, or served by the project's dev server.
- Overlays are a local render's feature. The cloud renderer joins opaque clips only.
- Blender, Remotion and the rest are the user's own installs, under their own licences (Remotion needs a paid one for larger companies).
