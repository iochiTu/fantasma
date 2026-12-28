# Example: "I sell wooden toy trains, 45 dollars, at littletracks.example. Photos are in this folder. Make me a short ad."

On the user's computer. Look at the photos first; one of them goes to the account as a reference.

```json add_local_files
{ "paths": ["/Users/me/Pictures/trains"] }
```
```json view_local_media
{ "media": "m_front" }
```
```json upload_local_file
{ "media": "m_front" }
```

**The one question:**

> Ad, 15 seconds, 9:16: a tablet, switched off, on the floor · your train rolling through a cardboard tunnel · small hands reaching for it · your own photo with "$45, littletracks.example". Three new pictures and a voice, your photo for the rest: about 30 credits; with two moving AI clips about 170. Your front photo is uploaded to your account for this. Which one?

```json generate_image
{ "prompt": "Keep this wooden toy train exactly as it is, same shape, colors and number of wagons. It rolls out of a cardboard tunnel on a living room floor, late afternoon sun, product photography, vertical framing", "aspectRatio": "9:16", "referenceAssetIds": ["a_front"], "idempotencyKey": "train-tunnel-1" }
```
```json view_files
{ "ids": ["a_tunnel"] }
```

Are there as many wagons as in the photo? If not, again, with that said in the prompt.

```json generate_speech
{ "text": "No battery. No screen. Just a train.", "voice": "friendly-man", "idempotencyKey": "train-line-2" }
```
```json save_to_computer
{ "assetIds": ["a_tunnel", "a_line2"] }
```
```json render_local_video
{ "title": "No battery needed", "aspectRatio": "9:16", "frameMode": "fill", "hasAiMedia": true, "captionLook": "minimal",
  "clips": [
    { "media": "m_tablet", "durationSec": 3, "voice": "m_line1", "caption": "Battery empty. Again." },
    { "media": "m_tunnel", "durationSec": 4.5, "voice": "m_line2", "caption": "No battery. No screen." },
    { "media": "m_hands", "durationSec": 3.5, "voice": "m_line3", "caption": "Just wood and imagination" },
    { "media": "m_front", "durationSec": 4, "motion": "none", "voice": "m_line4", "caption": "$45  ·  littletracks.example" } ] }
```

Price, address and material came from the user or the photo. Nothing else is claimed: no age, no safety mark, no "best seller".

**Hand over:** the path, a title, a caption for the post, 4-6 hashtags, the credits spent, and "turn on the platform's AI label".
