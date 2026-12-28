# Example: "Find the 4 best moments in climbing-talk.mp4 for Reels."

```json add_local_files
{ "paths": ["/Users/me/Videos/climbing-talk.mp4"] }
```
```json transcribe_media
{ "media": "m_talk", "language": "en", "quality": "fast", "waitSeconds": 50 }
```
```json get_local_job
{ "id": "l_1", "waitSeconds": 50 }
```
```json read_transcript
{ "transcript": "m_srt" }
```

(If the result has more parts, read on to the end with `fromSec`.) Chosen from the whole text: turning back 80 metres below the summit (a claim that surprises, then the reason), the night with one glove (trouble first, the way out at the end), what his daughter asked him (a question everybody would like answered), and the one thing always in his bag (short, useful). Not chosen: the thanks to the organisers, the slide with the route, the questions nobody could hear.

```json view_local_media
{ "media": "m_talk", "startSec": 412, "endSec": 455, "count": 3 }
```

The slides show behind him, but the story is in his face, so the frame may follow him.

```json make_clips
{ "media": "m_talk", "transcript": "m_srt", "hasAiMedia": false, "recheckCaptions": true, "clips": [
  { "startSec": 412.4, "endSec": 455.0, "title": "I turned around 80 metres from the top" },
  { "startSec": 903.1, "endSec": 951.8, "title": "One glove. Minus 28 degrees." },
  { "startSec": 1310.0, "endSec": 1342.6, "title": "My daughter asked me the one question" },
  { "startSec": 1788.2, "endSec": 1811.9, "title": "This is always in my bag" } ] }
```
```json get_local_job
{ "id": "l_2", "waitSeconds": 50 }
```
```json view_local_media
{ "media": "m_clip1", "count": 4 }
```

**Hand over**, strongest first, for each clip:

> **1. I turned around 80 metres from the top** (43 s): /Users/me/Fantasmai/videos/…
> Caption: The hardest decision of his life took ten seconds. Would you have gone on?
> #climbing #mountains #mindset #storytime

And once at the end: "Free, nothing was uploaded. Please check the captions before you post: names are sometimes misheard."
