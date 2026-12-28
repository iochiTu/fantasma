---
name: fantasmai-canvas
description: Makes sets of pictures to look at side by side, such as mood boards, character variations, style tests and storyboards, and helps with Fantasmai's infinite canvas. Use when the user asks for a mood board, several variations, a style comparison, or to put something on their canvas or board.
---

# Boards and variations

**What isn't possible yet:** no tool can open or change the canvas in the Fantasmai web app. Never say something is on their canvas. Say in one line that you make the pictures and a board, and how they get onto the canvas.

## Steps

1. Agree with yourself on a direction: three to five words for the mood, a palette, light, one reference point that isn't a living artist.
2. One picture first, checked with `view_files`. The variations follow it with `referenceAssetIds`, so they belong together. Change one thing per variation (clothes, age, angle, light), and name it.
3. The price first when it is more than two pictures: number of pictures times `estimate_cost` for one. One question at most.
4. Give them the pictures as a numbered list with one line each, so they can say "3, but older".
5. On the user's computer, also make one board picture: write a page with the pictures in a grid and their names, and `save_local_image` it (`save_to_computer` first).

## Onto the canvas

Tell the user: with "Render agents' videos in this browser" turned on (web app, account menu, **Agents & API**), pictures you make from then on appear by themselves in **Assets**, source "Agents". From there they drag them onto a canvas. Without it, they download them from the links and drop them on the canvas.

A whole run: [examples/tea-house-board.md](examples/tea-house-board.md).
