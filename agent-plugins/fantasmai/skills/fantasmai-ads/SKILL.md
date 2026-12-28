---
name: fantasmai-ads
description: Makes product ads, promo videos, product pictures, covers and thumbnails that sell something real. Use when the user wants an ad, commercial or promo for a product, shop, app, restaurant, listing or event, gives product photos, or needs a cover or poster image.
---

# Selling something real

First the rules of the `fantasmai` skill: choose yourself, one question about money at most, look at the result.

## Facts come from the user

Price, address, date, features and what the product looks like come from the user, their files or their page. Never invent reviews, customers, numbers, prizes or "was 59 €". What you don't know stays out.

## The product must look like the product

- Start from their photos. On the user's computer: `add_local_files`, and look at every one with `view_local_media`. Online: `upload_image` with a public link.
- In `plan_video` the product is in `cast`, with its best photo in `refAssetIds`, and in the `characters` of each shot that shows it. Every picture then follows that photo. A photo on the computer is sent to the account for this: say so.
- The strongest shot is often the real photo itself, slowly zooming: `pictureAssetId` on that shot. Use it at least once, best for the price.
- Check shape, color, logo and number of parts in the result; `change_video` with a `note` when something is off.
- Words, price and address are captions or drawn by code, never by an image model.

## A 15-second ad

| Seconds | Shot | Line |
| --- | --- | --- |
| 0-4 | the problem, or the product in a surprising place | the pain in one short sentence |
| 4-8 | the product doing the thing | the one benefit, with its number |
| 8-12 | somebody happy with it, or the real photo | proof or feeling |
| 12-16 | the real photo, clean background | name, price, where to get it |

Four shots, not five: in `plan_video` a shot lasts at least 4 seconds. Only shots cut from the user's own footage can be shorter.

[references/ads.md](references/ads.md) has more shapes: launch, restaurant, listing, event, app.

Then `plan_video` with `kind: "ad"` and your script, and on as in `fantasmai-short`: one question with the price, `start_video`, `get_video`, look. On the user's computer the finished file is joined there, free.

## Pictures and covers

- **Product picture:** `generate_image` with their photo as reference: "Keep the lamp exactly as it is. Place it on a wooden desk by a rainy window."
- **Cover or thumbnail:** `make_cover` puts 3 to 5 large words over one of the video's pictures (`id`, `shot`) or over any image (`pictureAssetId`), free. Take a picture with one face or one object. Other layouts, on the user's computer: a small page and `save_local_image`.

## Every video looks like theirs

For a shop, brand or channel that will make more than one video, offer `save_brand` once: the @handle, their logo (`upload_image`, best with a see-through background), `accentColor` as #RRGGBB from the logo, a `voice`, and `closingText`, the words every video ends on. `plan_video` then does the rest by itself. Take the words and colors from the user, never invent a slogan as if it were theirs. `brand: false` in `plan_video` leaves it out once.

Hand over the ad with a title, a post caption and 4-6 hashtags, and say that ads made with AI pictures need the platform's AI label.

A whole run: [examples/toy-train.md](examples/toy-train.md).
