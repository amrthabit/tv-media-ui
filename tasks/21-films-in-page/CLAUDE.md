# 21: Shows and films play in teca's page (side menu over video)

## Goal

<NAME-25f947> (owner, 2026-11-06): he needs the side menu to show over shows and
movies. Decided (the writer chose, and the owner said go when asked): play browser-friendly files in the page like live channels
(LivePlayer), so the side menu, volume bar and toasts draw over them with no
second copy. mpv stays for the rest. Task 07 (CEF overlay on mpv) is the
alternative, parked.

## Library numbers (homeui track table, 2026-11-06, video files)

- video: h264 712, hevc 202, av1 58, vp9 3
- first audio: aac stereo 703, eac3 stereo 120, eac3 5.1 101, dts 5.1 27,
  opus 29, flac 20, aac 5.1 9
- subtitles: subrip 188 files, PGS 186 (image subs, browser cannot), ass 49

## First slice

h264 (+ av1) with aac/opus/stereo audio and text or no subtitles play in the
page; everything else (5.1 films, PGS) keeps mpv. Then widen: HEVC in the
NAS Chrome (test VAAPI HEVC flag), 5.1 via the film bus, PGS burn-in.

## What exists

- homeui _web_plan / GET /api/stream/{file_id} (server.py ~3570): fragmented
  mp4 for browsers, h264 copy else libx264, audio to aac stereo. Reuse it;
  data and decisions live in homeui (look-before-you-build rule).
- web-teca LivePlayer (main.jsx): hls.js, WebAudio delay (LABEL: live-sync),
  iris in on playing (LABEL: video-iris, LIVE_IRIS).
- nas-tv video.py: mpv path, resume, tracks, subtitles, its own Pillow menu.
- nas-tv /play is the only way to start playback (captions, tracks).

## Rules learned tonight

Verify on the TV yourself before telling <NAME-25f947>: drive.mjs screenshot right after
the trigger, framelog for transitions. Batch page deploys; each one irises
the page out and in over what he watches.

## Where we were

Long evening, <NAME-25f947> frustrated: two hours, much of it fixing regressions I
shipped (hidden shell after bye, 12 s black and frame flashes on channel
start). CBS live sound still out of sync; Live sound row in Song sync is at
0 ms, he will tune by ear. Volumes menu (task 20 basic) deployed, untested.
Writer: <HOST-763cdc>-1264389
