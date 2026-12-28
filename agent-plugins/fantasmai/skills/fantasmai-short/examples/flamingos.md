# Example: "Make a 30-second video about why flamingos are pink. Spend up to 100 credits."

A budget is named, so nothing needs to be asked if the plan fits.

```json plan_video
{ "brief": "Why flamingos are pink, 30 seconds", "kind": "explainer", "targetSec": 30, "version": "pictures", "maxCredits": 100,
  "script": { "title": "Not born pink", "scenes": [ { "shots": [
    { "description": "Close-up of a flamingo standing on one leg in a shallow lagoon, looking straight at the camera, soft morning light, natural history photography", "voiceover": "Flamingos aren't born pink." },
    { "description": "A grey, fluffy flamingo chick beside its bright pink mother in the same lagoon, soft morning light", "voiceover": "They hatch grey, like dust." },
    { "description": "Tiny red shrimp drifting in shallow, clear water, very close, sunlight from above", "voiceover": "Then they eat. Thousands of these, every single day." },
    { "description": "A flamingo's beak upside down in the water, ripples around it, seen from the side at water level", "voiceover": "The color in the shrimp goes into their feathers." },
    { "description": "One pale, almost white flamingo standing between bright pink ones, the same lagoon", "voiceover": "Change the menu, and they fade again." },
    { "description": "The first flamingo again, even closer, its yellow eye filling the frame", "voiceover": "So what color would you be, if you were what you eat?" } ] } ] },
  "music": "storytime", "captions": "viral" }
```

The answer: `price.total` 63, `warnings` none. It fits, so say it in one line ("Six moving pictures with a voice, 63 credits, I'm starting") and go on:

```json start_video
{ "id": "pv_1", "maxCredits": 100 }
```
```json get_video
{ "id": "pv_1", "waitSeconds": 50 }
```

Again until `status` is `done`. Then the first second, the middle and the end:

```json view_files
{ "ids": ["a_video"], "frames": 6 }
```

The beak in shot 4 is out of the water. Only that is made again, for 6 credits, still inside the 100:

```json change_video
{ "id": "pv_1", "shots": [ { "shot": 4, "note": "the beak is fully under water, upside down, feeding" } ] }
```
```json start_video
{ "id": "pv_1", "maxCredits": 30 }
```
```json get_video
{ "id": "pv_1", "waitSeconds": 50 }
```

**Hand over**, complete:

> Here is your video, 28 seconds: [link]
> **Title:** They're not born pink
> **Caption:** You are what you eat, and flamingos prove it. What color would you be?
> #flamingo #animalfacts #didyouknow #nature #shorts
> 70 credits spent, 110 left. Turn on the platform's AI label when you post it.

Never: seven questions about tone, audience and length before the first picture.
