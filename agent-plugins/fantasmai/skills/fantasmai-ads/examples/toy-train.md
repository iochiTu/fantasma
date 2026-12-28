# Example: "I sell wooden toy trains, 45 dollars, at littletracks.example. Photos are in this folder. Make me a short ad."

On the user's computer. Look at every photo first.

```json add_local_files
{ "paths": ["/Users/me/Pictures/trains"] }
```
```json view_local_media
{ "media": "m_front" }
```

The train is in `cast` with its best photo, so every new picture follows it. The last shot is the real photo:

```json plan_video
{ "brief": "Ad for wooden toy trains, 45 dollars, at littletracks.example", "kind": "ad", "targetSec": 15, "aspectRatio": "9:16", "captions": "minimal",
  "script": { "title": "No battery needed",
    "cast": [ { "name": "Train", "description": "wooden toy train, exactly as in the photo: same shape, colors and number of wagons", "refAssetIds": ["m_front"] } ],
    "scenes": [ { "shots": [
      { "description": "A tablet lying switched off on a living room floor, late afternoon sun, product photography", "voiceover": "Battery empty. Again." },
      { "description": "The train rolls out of a cardboard tunnel on a living room floor, late afternoon sun, product photography", "characters": ["Train"], "voiceover": "No battery. No screen. Just a train.", "animate": true },
      { "description": "Small hands reach for the train from above, soft window light, close", "characters": ["Train"], "voiceover": "Just wood, and a bit of imagination." },
      { "description": "The train from the front on a clean background", "pictureAssetId": "m_front", "voiceover": "Forty-five dollars, at littletracks dot example.", "animate": false } ] } ] } }
```

The answer: a price, and `uploaded` names the photo that was sent to the account.

**The one question:**

> Ad, 15 seconds, 9:16: a tablet, switched off, on the floor · your train rolling through a cardboard tunnel · small hands reaching for it · your own photo with the price and address. One moving AI clip, three new pictures and a voice: 95 credits; without the clip 35. I sent your front photo to your account, because the pictures follow it. Which one?

```json start_video
{ "id": "pv_1", "maxCredits": 95 }
```
```json get_video
{ "id": "pv_1", "waitSeconds": 50 }
```
```json view_local_media
{ "media": "m_ad", "count": 8 }
```

Are there as many wagons as in the photo? If not, that shot again, with that said:

```json change_video
{ "id": "pv_1", "shots": [ { "shot": 3, "note": "exactly three wagons, as in the photo" } ] }
```

Price, address and material came from the user or the photo. Nothing else is claimed: no age, no safety mark, no "best seller".

**Hand over:** the path, a title, a caption for the post with the address, 4-6 hashtags, the credits spent, and "turn on the platform's AI label".
