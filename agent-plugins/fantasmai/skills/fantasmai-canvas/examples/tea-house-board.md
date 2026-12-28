# Example: "I need a board for a cozy fantasy tea house, with 5 versions of the fox who runs it."

Say first what will happen, together with the price, in one message:

> Five versions of the fox and two views of the tea house: 7 pictures, about 56 credits. I can't place things on your canvas myself yet, so you'll drag them over from Assets. Shall I?

```json estimate_cost
{ "kind": "image", "count": 1 }
```
```json generate_image
{ "prompt": "A red fox with a linen apron pouring tea behind a wooden counter, paper lanterns, steam, warm evening light, gentle storybook illustration", "aspectRatio": "16:9", "idempotencyKey": "fox-1" }
```
```json view_files
{ "ids": ["a_fox1"] }
```

The others follow the first one and change one thing each:

```json generate_image
{ "prompt": "The same fox, older, grey around the nose, reading a letter at a window table, paper lanterns, warm evening light, gentle storybook illustration", "aspectRatio": "16:9", "referenceAssetIds": ["a_fox1"], "idempotencyKey": "fox-2" }
```

**Hand over**, honest about where the pictures are:

> Seven pictures, 56 credits: 1 behind the counter · 2 older, with a letter · 3 in winter clothes · 4 angry about a broken pot · 5 as a child · 6 the tea house at dusk · 7 its kitchen. [links]
> They are in your account, not on your canvas yet. To place them, download them and drop them on the canvas. Tell me "4, but funnier" and I'll change that one.
