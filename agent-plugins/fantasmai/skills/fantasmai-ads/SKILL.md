---
name: fantasmai-ads
description: Makes product ads, promo videos, product pictures, covers and thumbnails that sell something real. Use when the user wants an ad, commercial or promo for a product, shop, app, restaurant, listing or event, gives product photos, or needs a cover or poster image.
---

# Selling something real

First the rules of the `fantasmai` skill: choose yourself, one question about money at most, look at the result.

## Facts come from the user

Price, address, date, features and what the product looks like come from the user, their files or their page. Never invent reviews, customers, numbers, prizes or "was 59 €". What you don't know stays out.

## The product must look like the product

- Start from their photo. On the user's computer: `add_local_files`, look at it, then `upload_local_file` (it leaves their computer: say so). Online: `upload_image` with a public link.
- That photo goes into `referenceAssetIds` of every picture, first. Check shape, color, logo and number of parts with `view_files`; make it again when something is off.
- The strongest shot is often the real photo itself, slowly zooming. Use it at least once, best for the price.
- Words, price and address are drawn as captions or by code, never by an image model.

## A 15-second ad

| Seconds | Shot | Line |
| --- | --- | --- |
| 0-3 | the problem, or the product in a surprising place | the pain in one short sentence |
| 3-9 | the product doing the thing, two shots | the one benefit, with its number |
| 9-12 | somebody happy with it, or the real photo | proof or feeling |
| 12-15 | the real photo, clean background | name, price, where to get it |

[references/ads.md](references/ads.md) has more shapes: launch, restaurant, listing, event, app.

Then make it as in `fantasmai-short`. On the user's computer the join is free with `render_local_video`.

## Pictures and covers

- **Product picture:** `generate_image` with their photo as reference: "Keep the lamp exactly as it is. Place it on a wooden desk by a rainy window."
- **Cover or thumbnail:** one face or one object, big, with free space for words. On the user's computer the words come from a small page and `save_local_image`.

Hand over the ad with a title, a post caption and 4-6 hashtags, and say that ads made with AI pictures need the platform's AI label.

A whole run: [examples/toy-train.md](examples/toy-train.md).
