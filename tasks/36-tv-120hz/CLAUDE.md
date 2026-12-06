# 36 tv-120hz: the TV page at 1080p 120 Hz (LABEL: tv-120hz)

## Goal
The song panel, music visuals first, at 120 fps (owner, 2026-11-16: liked the idea, especially for music
visuals; asked to target 120 fps, and thought one session would do it). One session, about 50% context;
record pieces with ~/.claude/skills/claude/tools/ctxlog. Freeze rules apply: polish of what exists, no new screens.

## Facts (measured 2026-11-16)
- The LG advertises 1080p 120 Hz (EDID VIC 63) and the NAS's Xorg offers 1920x1080 @ 120.00 (now at 60).
- Chrome on the NAS has its GPU: Intel UHD 630, WebGL via ANGLE, --enable-gpu-rasterization, VAAPI decode.
- 13 LAG alerts on the panel 19:52-20:15: costliest mini-raster ~10 ms (9 times), live-analyser ~15 ms (4, worst
  38); nas-tv-web 145-188% CPU. A 120 Hz frame is 8.3 ms total. The cost is JS writing every pixel on the CPU
  (MiniCard: 812 x 462 per frame). The share-mode trim (minicard) took the panel 41 -> ~60 fps but LAG remains.
- History of alerts from now on: ~/.claude/alerts.log (alert-wake).

## Plan (decided: gl-raster, not card-video)
```
# LABEL: gl-raster
1. measure every canvas with web-teca tools/canvascalls.mjs while music plays (7 canvases on the panel)
2. MiniRaster share mode -> WebGL fragment shader: JS uploads the instant's bands (4x544 stems + kit/gp lanes)
   as a tiny texture each frame; the shader does band lookup, gate, lane shares, mirror, LA_HUES, kit deepen
   (rules: minicard skill); prove identical with tools/panelshot.mjs (pixel diff) before deploy
3. live-analyser the same way; then the rest by cost
4. xrandr to 1920x1080 @ 120 on the NAS (nas-tv owns the Xorg start); <NAME-25f947> judges motion by eye
```
card-video (<HOST-be641d> renders each card per song) was rejected: re-render on every visual tweak, sync of several
videos to the clock, storage. The full-screen render (homeui screen-render.md) stays a video.

## Where we were
<NAME-25f947> pushing efficiency hard (2026-11-16): housemate hooks live (prompt-context shows alerts, time, ctx), labels
registry, hearth being built in task 35. Written by box <HOST-763cdc>-3389323.
