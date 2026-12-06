# Task 03: the TV analyser shows 0 Hz

When <NAME-25f947> types "start" (maybe with the situation): read this whole file and
NOTES.md if it exists (resume from it), then do the Handoff in
~/tasks/README.md (the writer is named at the end). Say in two lines what you
will do first, and begin. Keep NOTES.md current: done, found, next.

## Goal

The live analyser on the TV's song panel (web-teca `LiveSpectrum`, beside the
cover) maps 0 Hz onto the screen. Today it is a log scale from 20 Hz to
20 kHz, and a log scale can never reach 0. <NAME-25f947> asked for a way to put 0 Hz on the
screen too. Agreed answer: position = log(1 + f / 20 Hz),
linear near 0 and logarithmic above ~100 Hz (the mel-scale idea). 0 Hz is the
left edge, 0-20 Hz takes about the first 10% of the width (the DC offset in
the first slice), 20 kHz the right edge. Labels: 0, 20, 50, 100, 250, 1k, 4k,
10k, 20k, the two ends aligned inside the box.

## What exists

- homeui `GET /api/materials/{hid}/spectrum` (mono/apps/homeui/backend/
  server.py, `material_spectrum`): 160 bands a frame at 60 frames a second,
  bands now log-spaced 20 Hz - 20 kHz (`SPECTRUM_LO/HI`), cached in
  /var/lib/homeui/spectrum by a filename that includes the range. Narrow bands
  (the low end) are read between two FFT bins, wide ones take their loudest.
  Doc: mono/apps/homeui/docs/sections.md "The spectrum at frame rate".
- nas-tv `/spectrum?hid=` passes it through (`song_file`, memory cache, a
  deploy clears it).
- web-teca src/main.jsx `LiveSpectrum` (draws the frame under the clock every
  screen frame; `at(hz)` places the Hz labels; `SPEC_LO/HI`), theme.css
  `.live`, `.hz` (`.lo`/`.hi` end alignment, `white-space: nowrap`). Doc:
  web-teca docs/ui.md "Song panel".
- Committed, NOT deployed: the "20 kHz" label no-wrap fix (web-teca
  4e23c9e). It ships with this task's TV deploy.

## Scope

1. homeui: bands evenly spaced in x = log(1 + f/20) from 0 to 20 kHz (edges
   = 20 * (exp(x) - 1)); the first band holds the DC bin. Change the cache
   filename so old files are not served. Contract text, docs/sections.md.
   Deploy only with apps/homeui/deploy.sh (the gate).
2. web-teca: the same mapping in `at(hz)`, the new labels, ui.md.
3. Deploy the TV (nas-tv tools/deploy.sh after `npm run build` in web-teca).
4. Check it on the TV (nas-tv tools/tvshot.sh, crop the analyser) on what <NAME-25f947>
   is playing, and ask him how it reads.

Not included: "Panel cut off the TV row at the bottom" in ~/asks.md is the
phone's NowPlayingPanel, and its fix (height grows 48pt with TVExtras) is in
the ios-teca code already; only seeing it on the phone remains.

## Constraints

- Nothing touches the room without a check: `curl -s <IP-bbcf57>:8230/state`.
  A TV deploy restarts the music for a moment: it resumes, so deploy any time,
  never during "22 39" (Danger; was 9 20 until 2026-10-25).
  homeui deploys do not touch the TV.
- Commit as you go, one-line messages, no trailers; docs in the same commit.

## Done when

The analyser's left edge is 0 Hz and the right 20 kHz, labelled 0 ... 20k
without wrapping, on the TV, and <NAME-25f947> has seen it. ~/asks.md lines
"Analyser: map 0 Hz on screen" ticked.

## Where we were

Late morning after an all-nighter at the TV. <NAME-25f947> watched Spider-Man, then
put on Danger's album Origins while we built the song panel live; he loved
it, and said the Danger track sounded cooked with this one. He asked to skip to the
end quicker next time: show the finished thing on the TV, fewer rounds. His
loves Origins; the protected track is now "22 39" (was 9 20); never interrupt it. He thinks in pictures (Desmos-style)
and is learning audio, so say what the axis means in plain words when he
sees it. He is testing this delegation flow end to end right now, with the
voice task (01) coordinating.

Writer: <HOST-763cdc>-363072
