# Task 12: search results behave like regular materials

When <NAME-25f947> types "start" (maybe with the situation): read this whole file and
NOTES.md if it exists (resume from it), then do the Handoff in
~/tasks/README.md (the writer is named at the end). Say in two lines what you
will do first, and begin. Keep NOTES.md current: done, found, next.

## Goal

Owner, 2026-11-01: search results should work like regular materials, and a
download should be queueable at once from the side menu button. A "to get" row in TV search (an outside
result: preview / trailer / get) should take the same keys as a library row:
OK and the Menu key's side menu (actions list: play next, add to queue, ...),
and a just-asked download can be queued at once and plays when it lands.

## What exists (look before you build)

- homeui (mono/apps/homeui, backend/server.py): `POST /api/ask` (option or
  url -> an ask / suggestion record), `GET /api/asks`, `GET /api/ask/options`.
  The record's `material` is filled only when the download has landed
  (state accepted + material). So an asked item has NO hid until then. The
  requests skill describes the ask API from the user side.
- nas-tv search.py (the search screen, "Music to get" offers, the `ask`,
  `preview`, `trailer` POSTs), actions.py (the Menu key's actions list for a
  material: play next, queue...), nas_tv.py Player (`upnext`, `order`,
  MUSIC_FILE persistence, docs/quick.md), key_owner + keyroute_test.py (every
  key route is a table row; add rows for the new screen behaviour).
- web-teca src/main.jsx: `Offer`/`Verbs` (the row and its buttons, phases:
  sourcing / ready / failed with a progress ring), `press()`, the search
  key handling in `move()` (the `.obtn` block; `rehome()` keeps the highlight
  on a pressed button's replacement). tools/searchget.mjs drives search with
  fake results locally (nothing reaches the TV): extend it.
- Rules: web-teca docs/ui.md + ux.md + usermanual.md in the same commit;
  nas-tv CLAUDE.md (logs, no silent failures, keys table); homeui owns data:
  if something must be known about an ask (its state, its material when it
  lands), it is a homeui endpoint, not a copy in nas-tv.

## Also: albums, and songs as released audio (owner, 2026-11-01)

Owner, same day: downloading whole albums should be easier (searching for each song by hand is slow), so add an
album section to songs, and prefer the official audio over music videos for YouTube songs where possible. Found
by the writer:

- homeui `youtube_find` (backend/suggest.py) uses plain `ytsearch`; for
  "fred again cmon" it returned no "- Topic" uploads at all, so sorting by
  Topic does nothing (tried and reverted). YouTube Music's own search works
  through yt-dlp: `https://music.youtube.com/search?q=WORDS#songs` gives the
  released audio tracks (ids only in --flat-playlist: no artist/duration, so
  fetch details or use the songs' page data), and `#albums` gives album
  playlists (OLAK5uy_...) that yt-dlp can fetch whole.
- homeui already has whole-release search and grab for other sources:
  `POST /api/search/releases` (scope audio; Soulseek etc., polled by id) and
  `POST /api/search/grab`. The TV search never shows them.
- So: Music search on the TV gets an Albums section (YouTube Music albums,
  and/or homeui release search), Get on an album fetches every track into one
  album material; song results come from YouTube Music songs first.

## Scope

1. Decide the model and write it in NOTES.md first: most likely a queue
   entry that holds an ask id and resolves to the material when it lands
   (nas-tv asks homeui; if it is not there when its turn comes, it waits in
   the queue or the next song plays and it stays queued, the owner's call
   between those two, so show both on the TV).
2. The Menu key on a "to get" row opens the actions list with what makes
   sense for it (Get, Play next, Add to queue; Get implied when queueing).
3. OK on a "to get" row keeps today's meaning (open what the library has,
   else preview/trailer) unless <NAME-25f947> says otherwise.
4. The queue card on the song panel shows a pending entry with its ring.
5. Persist like the rest of the queue (MUSIC_FILE), additive keys only.

Done when <NAME-25f947> can search, press Menu on a result, queue it, keep listening,
and it plays in its turn once downloaded, all from the remote.

## Where we were

2026-11-01, <NAME-25f947> at the TV with a friend over (guest mode was on for part of
it). Just fixed: in search, Down after Download did nothing (the Get button
was replaced by the ring and the highlight pointed at a removed node); fixed
with rehome(), deployed as build 395. Also today: Home remembers its place
across reboots (homeplace), panel strip ends at facts, releases with auto
rollback. <NAME-25f947> prefers a quick try shown on the TV over questions.

Written by box <HOST-763cdc>-3806840.
