# Example: "Add an animated title 'Lisbon 2026' to boat.mp4."

A title is text and exact motion, so it is drawn by code and laid over the video.

```json add_local_files
{ "paths": ["/Users/me/Videos/boat.mp4"] }
```
```json preview_code_clip
{ "html": "<!doctype html><style>html,body{margin:0;height:100%;background:transparent}h1{position:absolute;inset:0;margin:auto;height:1.2em;text-align:center;font:800 150px system-ui;color:#fff;text-shadow:0 4px 24px #0008;animation:in .8s cubic-bezier(.2,.9,.3,1) both}@keyframes in{from{opacity:0;transform:translateY(60px)}}</style><h1>Lisbon 2026</h1>", "aspectRatio": "16:9", "transparent": true, "times": [0.2, 0.5, 1.5] }
```
```json render_code_clip
{ "html": "<!doctype html><style>html,body{margin:0;height:100%;background:transparent}h1{position:absolute;inset:0;margin:auto;height:1.2em;text-align:center;font:800 150px system-ui;color:#fff;text-shadow:0 4px 24px #0008;animation:in .8s cubic-bezier(.2,.9,.3,1) both}@keyframes in{from{opacity:0;transform:translateY(60px)}}</style><h1>Lisbon 2026</h1>", "aspectRatio": "16:9", "transparent": true, "durationSec": 3, "name": "Title Lisbon" }
```
```json render_local_video
{ "title": "Lisbon 2026", "hasAiMedia": false, "clips": [ { "media": "m_boat", "sound": true } ],
  "overlays": [ { "media": "m_title", "overClip": 1, "atSec": 0.5, "fadeSec": 0.4 } ] }
```

Look at second 1 of the result: is the title readable on that background? If not, a darker shadow or another place.
