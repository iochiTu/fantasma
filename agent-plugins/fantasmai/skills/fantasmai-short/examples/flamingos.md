# Example: "Make a 30-second video about why flamingos are pink. Spend up to 100 credits."

A budget is named, so nothing needs to be asked if the plan fits.

```json get_account
{}
```
```json estimate_cost
{ "kind": "image", "modelId": "flux-2-pro" }
```

**Plan** (moving pictures, six shots, about 60 credits): said in one line, then straight to work.

| # | Picture | Line |
| --- | --- | --- |
| 1 | flamingo looking into the camera, one leg up | Flamingos aren't born pink. |
| 2 | grey, fluffy chick beside its pink mother | They hatch grey, like dust. |
| 3 | tiny red shrimp in shallow water, very close | Then they eat. Thousands of these, every day. |
| 4 | a beak upside down in the water | The color in the shrimp goes into their feathers. |
| 5 | a pale flamingo between pink ones | Change the menu, and they fade again. |
| 6 | shot 1 again, closer | So what would you look like, if you were what you eat? |

The first still, checked before the others follow it:

```json generate_image
{ "prompt": "Close-up of a flamingo standing on one leg in a shallow lagoon, looking straight at the camera, soft morning light, natural history photography, vertical framing", "aspectRatio": "9:16", "idempotencyKey": "flamingo-still-1" }
```
```json get_generation
{ "id": "job_1", "waitSeconds": 50 }
```
```json view_files
{ "ids": ["a_still1"] }
```

The other stills follow it, up to 4 jobs at a time, and the voices with them:

```json generate_image
{ "prompt": "A pale, almost white flamingo standing between bright pink ones in the same lagoon, soft morning light, natural history photography, vertical framing", "aspectRatio": "9:16", "referenceAssetIds": ["a_still1"], "idempotencyKey": "flamingo-still-5" }
```
```json generate_speech
{ "text": "Change the menu, and they fade again.", "voice": "calm-woman", "idempotencyKey": "flamingo-line-5" }
```
```json add_music
{ "sound": "minimal" }
```

Each still is shown a little longer than its line (`durationSec` of the voice):

```json render_video
{ "title": "Not born pink", "aspectRatio": "9:16", "captionLook": "viral", "music": { "assetId": "a_music", "volume": 0.2, "duck": true }, "idempotencyKey": "flamingo-render-1",
  "clips": [
    { "assetId": "a_still1", "durationSec": 3, "voiceAssetId": "a_line1", "caption": "Flamingos aren't born pink" },
    { "assetId": "a_still2", "durationSec": 3.5, "voiceAssetId": "a_line2", "caption": "They hatch grey, like dust" },
    { "assetId": "a_still5", "durationSec": 4, "voiceAssetId": "a_line5", "caption": "Change the menu, and they fade again" } ] }
```

(Three of six shown.) Then look at it, the first second, the middle and the end:

```json view_files
{ "ids": ["a_video"], "frames": 6 }
```

**Hand over**, complete:

> Here is your video, 28 seconds: [link]
> **Title:** They're not born pink
> **Caption:** You are what you eat, and flamingos prove it. What color would you be?
> #flamingo #animalfacts #didyouknow #nature #shorts
> 56 credits spent, 124 left. Turn on the platform's AI label when you post it.

Never: seven questions about tone, audience and length before the first picture.
