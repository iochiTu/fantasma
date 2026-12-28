# Example: "Make a 60-second drama: a taxi driver recognises her passenger as the judge who sent her father to prison."

```json create_story
{ "idea": "A taxi driver recognises her late passenger as the judge who sent her father to prison, and he recognises the photo on her dashboard.", "title": "The Last Fare", "targetSec": 60, "stylePreset": "cinematic" }
```

The script comes from you, not from `draft_story_script`. Two people, one place, one object that gives it away, one line per shot:

```json save_story_script
{ "storyId": "st_1", "mode": "replace_all", "title": "The Last Fare",
  "cast": [
    { "name": "Nadia", "description": "woman, 32, dark curly hair tied back, worn leather jacket, small silver earrings", "voice": "calm-woman" },
    { "name": "Hale", "description": "man, 68, white hair, long grey coat, round glasses, a cane with a brass handle", "voice": "patient-man" } ],
  "locations": [ { "name": "Taxi", "description": "inside of an old taxi at night, rain on the windows, a faded photo on the dashboard, red light from the meter" } ],
  "scenes": [ { "title": "The meter runs", "location": "Taxi", "shots": [
    { "description": "Nadia looks into the mirror; behind her an old man shakes rain from his coat", "camera": "close-up on the mirror", "durationSec": 4, "characters": ["Nadia", "Hale"], "dialogue": "Nadia: You don't remember me. I remember you." },
    { "description": "Hale looks up slowly, the red meter reflected in his glasses", "camera": "close-up", "durationSec": 5, "characters": ["Hale"], "dialogue": "Hale: Should I?" },
    { "description": "The car stops in the middle of an empty bridge, wipers still going", "camera": "wide, from outside", "durationSec": 5, "characters": ["Nadia"], "dialogue": "Nadia: Eleven years. You read it in four minutes." },
    { "description": "Hale sees the photo on the dashboard: a man with a little girl on his shoulders", "camera": "slow push in on the photo", "durationSec": 6, "characters": ["Hale"], "voiceover": "He had never forgotten that face either." } ] } ] }
```

(Four of eleven shots shown.) The result says `missingCredits`. Now the only question:

> **The Last Fare**, 11 shots, 61 seconds. She stops the taxi on a bridge; he sees the photo; then he takes an old letter out of his coat, one he never sent. It ends on: "Your father didn't do it. I knew."
> All shots moving: about 870 credits. Moving only where it matters (5 shots): about 480. Which one?

After the answer, straight through:

```json update_story
{ "storyId": "st_1", "palette": "deep blue with red light from the meter", "lighting": "low key, street lights through rain", "voice": "calm-woman", "musicAssetId": "a_music", "musicVolume": 0.2, "captions": "drama" }
```
```json make_story_sheet
{ "storyId": "st_1", "target": "character", "targetId": "ch_nadia", "idempotencyKey": "last-fare-nadia-1" }
```
```json update_story_cast
{ "storyId": "st_1", "kind": "character", "id": "ch_nadia", "refAssetIds": ["a_nadia"] }
```
```json make_story_takes
{ "storyId": "st_1", "kind": "keyframe" }
```
```json get_generation
{ "id": "sb_1", "waitSeconds": 50 }
```
```json make_story_keyframe
{ "storyId": "st_1", "shotId": "sh_4", "note": "the photo must be old and faded, with a crease across it", "idempotencyKey": "last-fare-shot4-2" }
```
```json make_story_takes
{ "storyId": "st_1", "kind": "voice" }
```
```json make_story_takes
{ "storyId": "st_1", "kind": "clip", "shotIds": ["sh_1", "sh_2", "sh_3", "sh_7", "sh_11"] }
```
```json render_story
{ "storyId": "st_1", "idempotencyKey": "last-fare-render-1" }
```

Look at the video, then hand it over complete: link, "The Last Fare, episode 1", a caption that asks "Would you have driven on?", 4-6 hashtags, credits spent and left, and what the next episode could answer.
