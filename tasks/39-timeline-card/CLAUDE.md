# 39 timeline-card: Up next becomes the Timeline, the past above, the queue below (LABEL timeline-card)

## Goal (owner, 2026-11-19): scroll up in the Up next view, rename it Timeline, and make it the whole timeline,
with the past as the as-run log of what played, always with durations
One list on the song panel's queue card (-2), renamed Timeline: Up from the playing song scrolls into what played
(the as-run log: title, artist, how long it actually played, e.g. "3:12 of 4:13"), Down into what plays next (today's
Up next). The playing song is the anchor the card opens on.

## What exists (read first, do not rebuild)
- The card: web-teca src/main.jsx Panel, `.queuecard` (data-card="queue"), `<FadeList class="flat" sel={props.qsel}>`
  with the search list's Row (LABEL queue-rows); the highlight is its own signal (queue-move); lists scroll with
  list-glide (src/list/list.jsx). docs/ui.md "queue rows", code.md.
- nas-tv: queue_cards(hid) and queue_move (nas_tv.py ~3290-3330: Up/Down move qsel, OK plays it); panel_event.
- The as-run already exists: homeui `play_event` (material, started_at, ended_at, played_ms, completed, player),
  6,000+ rows (homeui tools/hq). Data belongs to homeui: if the TV needs "the last N plays", that is a homeui endpoint
  (look first: grep '@router' backend/server.py for history / plays / as-run), nas-tv only presents it.
- Tools: web-teca tools/pressprobe.mjs (press cost on this card), tools/<HOST-763cdc>s.mjs (every <HOST-763cdc>, baseline/check),
  nas-tv GET /contents (the panel data without opening it).

## Freeze
Release freeze ~2026-11-25: this changes an existing card he asked for directly; keep the normal Up next behaviour
for Down/OK exactly as it is, add the past above it.

## Done
Up past the playing song shows the as-run with durations; Down and OK unchanged; card titled Timeline; docs
(ui.md, usermanual.md, nas-tv docs) and labels in the same commits; ~/asks.md ticked. Deploy small steps at once.

## Where we were
2026-11-19 ~19:55, after Up next was made smooth (one highlight signal, list glide). <NAME-25f947> at the TV, quick deploys,
one <HOST-763cdc>s check at the session end. Written by box <HOST-763cdc>-3389323.
