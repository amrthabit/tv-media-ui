# 23: Music video at its own shape in the song panel

## Goal

<NAME-25f947> (owner, 2026-11-07): when a video plays instead of the artwork, the
expanded artwork card in the song panel should grow smoothly to the video's full
aspect, the progress bar moves to the bottom of the video frame, and the title goes
top left or shows only for the first and last 10 seconds.

When the song panel's artwork card shows a music video (homeui
docs/music-videos.md, mvfetch), the expanded card grows smoothly to the
video's real aspect (16:9 usually) instead of a square crop; the progress bar
sits on the video frame's bottom edge; the title sits top left, or shows only
for the first and last 10 s. Try the shown-at-the-ends version first and show
it on the TV (<NAME-25f947> judges by eye).

## What exists

- web-teca main.jsx song panel (HeroTitle, pcaption, the art card, FLIP
  motion; LABEL names in docs/ui.md), web-teca docs/ui.md and ux.md rules.
- tools: web-teca tools/framelog.mjs (measure every frame of a motion),
  tools/drive.mjs (screenshots right after a trigger), nas-tv tools/tvlook.py.

## Rules learned

Measure motion with framelog before and after; check on the TV yourself before
telling <NAME-25f947>; batch page deploys (each one irises the page out and in).
Writer: <HOST-763cdc>-1264389
