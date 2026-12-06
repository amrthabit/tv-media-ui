# 38 looks-highlight-grounds: a calmer highlight (metal-scuff corners) and four new backgrounds (LABELs: scuff-focus, more-grounds)

## Goal (owner, 2026-11-19, his words)
1. Highlight: highlighted cards should get smooth, heavy, metal-scuff white streaks on the corners, about 2 px,
   lit the way the worn edges of the album cover are lit (the owner's reference). Every highlighted thing should
   do the same; the bare teal ring is too strong.
   The album was Dikheel Aldikheel - Oud Taqsim (Solo Instrumental) (No. 23) (homeui; its cover's worn edges).
2. Backgrounds (Looks > Background): add four options: a corporate blue, a solid-colour one, one that shows where
   everything divides, and a very smooth blurred gradient. High quality and efficient: no banding, and fps must
   drop by no more than 1%.

## On "start"
Read the sources, then before code write in NOTES.md one concrete picture per item (sizes in px, where the light comes
from, what is white and how bright, what each ground looks like at 1080p) and restate it to <NAME-25f947> in a few lines. Then
build ONE step, deploy (small ones deploy at once, no gate; owner 2026-11-19), screenshot, refine. Antipattern 1 in
web-teca docs/ui.md: never several new looks at once; he judges each on the TV.

## What exists (read first)
- The highlight today: a teal inset ring, several places: web-teca src/theme.css `.actrow.focus`, `.column` / `.row.focus`,
  `.cardshadow.focus`, `.quickbtn.focus`, the side menu's gliding ring (main.jsx Actions `measure`). grep `focus` in
  theme.css and list every one first; one shared look (a CSS custom property or one class), not N copies.
- Grounds: nas-tv looks.py GROUNDS (Woven mix, Houndstooth, Glen check...), web-teca drawBackdrop (main.jsx, canvas
  .ground drawn ONCE, not per frame) and tools/weave.py (renders the weave PNGs), docs/houndstooth.md, the panel has
  its own ground (LABEL panel-ground). A static ground drawn once costs ~0 fps: keep it static (no per-frame work).
- No banding: a smooth gradient on an 8-bit panel needs dither (blue-noise or ordered noise at 1/255) baked into the
  PNG or drawn once into the canvas.
- Measure fps before/after: nas-tv tools/fps60.py, the hitches log (tools/tvlog), web-teca tools/stallcatch.mjs and
  canvascalls.mjs on the live page; tools/<HOST-763cdc>s.mjs record/check for every <HOST-763cdc> (canvases hidden, text + shots).
- Rules: web-teca docs/ui.md (house card style, motion), docs/ux.md; labels for each piece; docs in the same commit.

## Freeze
Release freeze to ~2026-11-25. Both are look polish he asked for directly; ship them as normal looks (a Looks choice
is already a switch). Nothing changes in play paths.

## Done
- Every highlighted thing has the same calm corner light instead of the bare teal ring; he says it is right on the TV.
- Four new grounds in Looks, no visible banding at 1080p, fps within 1% of before (numbers in NOTES.md).
- Docs (ui.md, usermanual.md Looks), labels, ~/asks.md lines 1723-1725 ticked.

## Where we were
2026-11-19 evening, <NAME-25f947> at the TV listening (oud taqsim, Lianne La Havas), firing ideas fast and happy with progress:
Up next fixed, rows centred, panel rises in, lists glide, translation running on <HOST-be641d>. He wants quick deploys and
one check at the session end. Written by box <HOST-763cdc>-3389323 (the main ~ session).
