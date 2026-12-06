# Notes, task 03

## From handoff (2026-10-25 10:42)
- After homeui deploy (~200 s), warm /api/materials/<hid>/spectrum for playing, next, and the 9 test songs appended after Origins: MICH-SG006 NOIS-SG002 BEAT-SG001 KOAN-SG001 EDVA-SG001 TIPP-SG004 WEE2-SG006 MRB2-SG006 KAV2-SG003 (3.5-5.6 s each first time).
- TV deploy: wait for /state music.hid to change, then nas-tv tools/deploy.sh, then POST <IP-bbcf57>:8230/panel {open:true,local:true,hid:<playing>,face:cover} (deploy closes it).
- tvshot crop about x 740-1860, y 440-580.
- av-delay 0.25 s is right; leave it.

## Done
- homeui: bands in log(1+f/20) 0-20k (ddd5a1f, c249816), deployed. Per-stem spectrum /api/materials/{hid}/stems (demucs htdemucs in /opt/homeui-stems/venv, weights /opt/homeui-stems/hf, HF_HUB_OFFLINE; ~2 min, 2 GB a song, nice 19, 503 stems_pending meanwhile) 1cb1bca + mock fix; deploy running at time of writing.
- Gate gotchas: api_contract.py text change -> run backend/gen_api.py; a new op needs a mock in web/mock-api.mjs.
- web-teca: axis+labels 248d660; volume pill z-index 80 (was hidden under .panel z5) 9d9444b; clock jump logging to nas-tv /log + clock debug line 912abc1; stems lines + amber "crowded" slices d64499f-ish; OK lyrics card + big no-lyrics icon; waves one slice per pixel 38d97ac.
- nas-tv: /stems pass-through d64499f; panel OK stamps menu_at f33c091.
- Found: Soprano loops every 147 s (queue gone), plays posted from <IP-bbcf57> itself.
- 07:15 on the TV: 2 px waves, analyser 544 bands (2 px), stems lines live for METR-SG001. Bugs fixed: shadowed `st` (draw loop threw), browser day-cache of /spectrum (URL now carries &bands=), stems failed under MemoryDenyWriteExecute (oneDNN off).
- homeui tools/stats.sh for size (34k lines app code, 168 routes, 306 commits since 2026-07-19).

## Next
- <NAME-25f947> to try: OK card, no-lyrics icon, volume pill over the panel; verdict on stem colours (Bass amber vs Crowded amber are too close: propose red for Crowded).
- 10 s glitch: jumps 0 so far on the debug line; watch "analyser clock jump" in nas-tv log.
- Hi-hat light hits from the drums stem: needs <NAME-25f947>'s OK (room).
- Debug line is temporary; remove when the glitch is found.

## 09:27 state (usage limit hit)
- Live on TV: full-bleed card panel (cover, L/R, Now analyser, magnified L/R wave + spectrogram, Facts), static woven ground (web-teca tools/weave.py, plum/gold/coral muted), sync check (OK card -> Right -> OK; keys 1-4; av-delay now set by <NAME-25f947> ~130 ms), skip = next song, phone volume pill, panel survives restarts.
- tools: nas-tv tools/deploy-web.sh (page only, music keeps playing); homeui tools/stats.sh; homelab tools/size.sh.
- Open: Back on a PHONE-opened panel (linked phone POSTs /panel, PANEL local False) does nothing on the TV: move: back reaches the page but nobody handles it; phone re-sends every 10 s. Decide: TV Back closes it and tells the phone, or hands the panel to the TV.
- Open: Next card bottom line clipped a few px; muted weave not yet seen on TV (screenshot tv29 pending); WebGL absent in cog (live weave shelved); frame drops after lens strips (last sample 3 slow / 350).
- Open asks: violins/AudioSet + vectorscope (<NAME-25f947> approved default-build), homelab size doc, Amazon task 04 brief written.

## Codex continuation, 2026-10-25
- Read global Claude rules, owners.md, repo UI/UX and task notes. Prior writer is no longer on cbus. Baseline TV screenshot /tmp/music-panel-now.png.
- User requests recorded in ~/asks.md: symmetric card shadows, album card bottom padding, analyser sync discrepancy, equal title/lyrics card heights, first OK opens selector only, readable highlighted Lyrics, second OK on playing home song opens panel.
- Built and previewed cover and lyrics faces. Shadows live on wrappers outside clipped cards; 1vh blur / 80% black / zero offset on all cards. Cover clock has --lp bottom padding; lyrics and title cards both 950 px high at 1080p.
- web-teca commits 9228908 and cb2d9e4; nas-tv f105ee8. Local backend tests: 5 passed, including first/second OK, Back layers, arrows/pointer selection, delayed decoder and failed decoder. npm build passed.
- Timing evidence: song clock previously began before ffmpeg produced WAV; three silent NAS decoding probes took 94/103/99 ms. Sync starts from ready WAV. Song decoding now prepares first 8192 bytes before aplay and anchors clock at aplay start, matching sync. Saved delay left at 120 ms. Must validate live perception with <NAME-25f947>.
- Next: deploy after a track change (never interrupt Danger 9 20), capture real TV, inspect render and hitches, ask <NAME-25f947> to try controls and sync. No changes to phone-owned panel Back yet.
- Deployed nas-tv f105ee8 and the final web-teca work through 35a9fb0. <NAME-25f947> explicitly authorized deploying anytime (overrides waiting for track changes). Saved delay untouched.
- Real TV screenshots: /tmp/music-panel-deployed.png (first shadows), /tmp/music-panel-final.png (matched title and lyrics edges), /tmp/music-panel-padded.png (fully visible padded Before/Next text). Cover art now fills remaining height so title/clock/neighbours cannot push through the bottom.
- Replaced shadow filters with a static pseudo-element on the outer wrapper; animated contents get separate compositor layers. Initial filter version was slow. Remaining frame-rate variation also occurs with shadows temporarily hidden: ~223 frames/10 s in that sample. Two simultaneous homeui stem workers were observed processing the same DRAK-SG026 tmp file. A reversible 15 s pause/resume probe improved frame delivery only partly (~284 frames/10 s). Workers resumed; no homeui changes. Do not claim frame-rate issue resolved.
- UI requests checked off after build, backend controls tests, local browser checks and TV captures. Backend 5 tests passed; main screen press tested current song -> /panel and different song -> /play without contacting live inputs. Highlighted Lyrics uses dark ink on teal.
- Timing request remains open pending <NAME-25f947>'s judgement: asynchronous question sent asking aligned/still late/now early. Code removes measured variable decoder startup from clock but audible/display alignment is not proven. No further delay adjustment made.

## Native pre-rendering work
- New requests: swap spectrogram above timeline, group with analyser, and use identical horizontal frequency mapping. Recorded in ~/asks.md below. User asked for frequent progress updates after long reasoning gaps; keep updates concrete and under a minute apart.
- nas-tv 3069e84 deployed: TV-owned panel follows track changes, preserving cover/lyrics; race guard prevents Back during facts loading from reopening it. Seven local tests passed. Live next-track validation still needed.
- homeui 19b8fb9: native PNG renderer tv_visuals.py, /api/materials/{hid}/visuals manifest/PNG contract, fixed source pixel sizes, 16-frame 4x4 atlases (under 4096 px in both dimensions), one-row-per-frame spectral waterfall on same frequency columns. Analyser1008x260, spectrogram1008x180, waveform1008x164, meters88x952. Graphics use existing spectrum/levels/stem caches. Full deploy gate running, log /tmp/homeui-native-deploy.log, exec session 52670.
- homeui queue fixed: repeated polls no longer enqueue active stems; explicit worker ownership prevents parallel workers. Error/timeout releases busy entry and worker continues. Native image/queue tests passed.
- web-teca working tree: NativeGraphic image-copy playback with small ahead cache, fixed cover-face geometry (616/88/1008 widths, 28 gaps, y64..1016), spectral waterfall below analyser in same card, wave below that. Shared frequency labels. Manifest updates with unchanged version keep buffers. Still awaiting browser verification and deployment.
- nas-tv working tree: /visuals pass-through, no duplicated rendering/library logic. Needs commit and full TV deploy after homeui gate succeeds.
- Live existing tiled-spectrogram version improved from ~16-17 fps to ~28-30 fps. No claim yet that full native version is smooth; it is not deployed as of this note.
- 10:52: Back on a phone-opened panel fixed (PANEL dismissed), deployed with the other session's web-teca build 174.

## Stereo timeline and screen edge (2026-10-25)
- Added the fifth card after Facts: a 920 x 952 left/right frequency-over-time view, five seconds around the playhead. Both channels use the same 544 log(1+f/20) bands as the live analyser. Homeui makes the two-channel spectrum and 10-second rasters on demand, only after this card is selected.
- The whole strip shifts across all five cards. Facts and Timeline selection place their right edge at the TV's right edge; the cover view keeps the Facts preview visible at the edge. No extra right inset.
- Commits: mono 894bf14; web-teca e103356. Web build 182+. Homeui full deploy gate passed and deployed; TV page deployed with tools/deploy-web.sh.
- Backend image tests: 6 passed. Homeui full gate passed, including Firefox/Chromium browser, 47 phone checks, proxy and fixity. Deployed manifest reports timeline_size 920x952, 60 fps.
- TV screenshot: /tmp/music-panel-stereo-timeline.png. It confirms the Facts preview reaches the physical screen edge. The live screen stayed on the cover selection; do not send live /move commands just to stage a screenshot. Right four times selects the new card for <NAME-25f947> to inspect.
- Current screenshot readout was 55 fps. The older frame-rate issue remains open; the timeline raster is requested only while selected to avoid extra work during normal playback.
- Next: <NAME-25f947> to inspect the deployed timeline card on TV and say how it reads. If its display has problems, investigate before marking this ask done.

## Session handoff to Claude (2026-10-25)
- <NAME-25f947> asked to end this session and hand it back to Claude.
- Latest code is committed and deployed: mono 894bf14, web-teca e103356, web build 182+.
- Homeui full deploy gate passed; TV page deployed. Manifest includes timeline_size 920x952 at 60 Hz. Backend visual tests: 6 passed.
- The L/R stereo timeline is card 5, after Facts. It shows five seconds either side of playback; frequency bottom-to-top uses the analyser's 0-20 kHz log(1+f/20) bands. Its extra raster is requested only while selected.
- Card strip extends to the TV's right edge. When Facts or Timeline is selected, that card aligns flush at the edge. At default cover selection Facts peeks in to the physical edge.
- TV screenshot /tmp/music-panel-stereo-timeline.png shows build 182+, current screen at the album card, and 55 FPS. The display was not navigated to card 5 because nas-hdmi instructions forbid sending /move solely to stage a screenshot.
- Ask still pending in /home/<NAME-2b176c>/asks.md: <NAME-25f947> to navigate Right four times and visually check the new timeline; get his read and adjust if needed, then check off. Frame-rate issue remains open; don't claim 60+ FPS.

## 2026-10-25 afternoon (<HOST-763cdc>-2700050), state at handoff

Done and live (details in each repo's docs):
- Song panel: OK enters a card, Back leaves (nas-tv panel `inside`, `card`
  kept across reloads/restarts); L/R card not entered. Card move is
  transform-only (corner ends slide, flat middle stretches); content swaps
  after the move; hidden graphics skip drawing. Lazy strip scroll.
- Cards: cover hero (calm), L/R, frequency (normal / entered = WIDE: homeui
  analyser_wide + spectrogram_wide, one band per px, or the CARD VIDEO once
  built), facts, stereo timeline, sixth card = rotated waterfall alone.
- homeui visuals v9: bar colour from raw level on the waterfall ramp (30%
  floor; owner undecided: 30 / 10 / 0), crowded = 3 parts within 6 dB and
  loud, never < 20 Hz; true DC at 0 Hz ramping into bin 1 (tag dc2); low-end
  smoothing REMOVED (owner: delays data). Warm-up thread prerenders the wide
  card; card_video job (proxy worker) encodes H.264 to
  /srv/nas/raid/media/proxies/cards; cache-dir race fixed.
- cog plays the card video with SOFTWARE decode (VAAPI frames were black):
  WPEWebProcess ~125% CPU. NEXT: lower the encode quality (qp 20 -> ~30,
  581 MB/song now; compare frames), then try the GPU path (GStreamer GL).
- Notices: nas-tv /notify crawl (bare white text, 40% sine fades, centred
  above cards, 110 px/s, 2 px top line); deploys warn 3 s ahead.
- Status line bottom right (fps, slow, worst, ev lag, NAS CPU/RAM/heat) and
  component name bottom left; clapboard key (171) = looks menu (5 woven
  grounds, debug corners on/off; nas-tv looks.py).
- Menu key = actions list (Info's), with panel Lyrics/Sync; quick menu where
  nothing is highlighted; Info keeps app help only. Colour keys are IR-only.
- Long lists build lazily (LazyColumns).
- VPS security: Hetzner firewall vps-inbound, root ssh off, reboot to
  6.12.113, dead certbot cert gone, port-watch + ssh-baseline alerts
  (docsland security.md). NAS/<HOST-a9dc60>/HA sweep NOT done yet.

Open: queue card left of the cover (owner ask); card video size/CPU; NAS,
<HOST-a9dc60>, HA security sweep; tasks 05 (TV home) and 06 (sweep, VPS part done here)
briefed; bar floor choice; homeui server.py split (quiet session).

## 2026-10-25 14:35 (<HOST-763cdc>-2700050)

- Stutter cause, measured by SIGSTOPping homeui jobs: page 57 fps / 0 slow
  without them, ~50 / 20-36 slow with (stems split + card encode on the iGPU
  + worker). Fix: worker SCHED_IDLE, stems chrt -i + 4 threads, card encode
  libx264 CRF 28 fastdecode 3 threads (no VAAPI: iGPU draws the page). After:
  ~59-60 fps, 0 slow, and a homeui restart no longer froze the page.
- Wide card no longer draws atlases live (froze the page); normal card +
  card_job progress line until the video exists.
- FrameCorner top right (fps, stutters, p50/p95/p99/max); whereline top left;
  fixed-width pills; crawl fades top corners; remote 0 0 1 restarts cog with
  an autocomplete hint card (remote.py COMBOS, nas-tv /combo).
- 4060 Ti desktop (<HOST-be641d>) unreachable; could take card encodes only.
- Next: watch a card render finish with progress (dancy song), then queue card.

## 2026-10-25 evening (<HOST-763cdc>-2700050), state at handoff

Done and live:
- TV browser is now Google Chrome --kiosk on a bare Xorg (nas-tv-web.service,
  xinit, root). A/B: Chrome 60 fps, lows 59, late 4-10 ms; cog 29-55 fps,
  lows 2-30. cog kept as nas-tv-web-cog.service (manual fallback). deploy.sh
  installs both, checks the page posts /hitches within 30 s. Chrome under
  cage failed (Wayland stalls, Xwayland black): nas-hdmi skill.
- <HOST-be641d> (4060 Ti) = GPU job box: user services homeui-gpu-worker@1/@2
  (gpu-<HOST-be641d>-1/2-<pid>, kinds card_video,screen_video, nvenc) and
  <HOST-be641d>-heartbeat (-> nas-tv /peer, pill bottom left). homeui gives gpu-
  workers renders first (+90 s grace after restart). ~/.claude/<HOST-be641d>-claude.md,
  <HOST-a9dc60> HARDWARE.md. venv ~/homeui-venv (torch cu124, demucs, htdemucs pulled,
  13x realtime on GPU) READY for stems.
- Renders: card_video (1768x952, x264 crf28 fastdecode / nvenc cq34),
  screen_video (1920x1080 + audio, high quality, OK inside the frequency card
  asks/plays it in mpv). Manifest card_job/screen_job (where, %, 2 s
  updates), stems_job (demucs %); newest existing render offered while a new
  look renders; no render queued while a stem split runs.
- Visuals v12: stem hues on waterfall + bars (level^2), no floor; stereo_diff
  view inside the L/R card (orange left, white centre, purple right).
- Keys: one owner per key (nas_tv.key_owner) + keyroute_test.py (30 rows) in
  deploy.sh. Hood tiles under cover card (Before/Next or Radio/Random).
  0 0 1 restarts the page (combo hint). Mute = play/pause. PgUp/PgDn = sync
  delay. Sync check plays homeui SYNC-SG001.
- Debug corners as small pills; FrameCorner fps + 5%/1% lows + late.
- deploy.sh guard: refuses while "22 39" plays (owner moved it from 9 20).

Open, in order: stems kind on <HOST-be641d> GPU (worker + --stems-python
/home/<NAME-2b176c>/homeui-venv/bin/python); fallback.py DRM loop vs Xorg; whole card
render on <HOST-be641d> from audio (NAS mount, blocks, timings); render progress
pushed; Notes (chroma) card; queue card; colours swap in one frame.
- 18:16 crash: playing the full-screen render stopped Chrome for mpv; xinit
  exits 1 on stop -> counted as failure -> fallback screen fought mpv. Fixed
  (SuccessExitStatus=1 SIGTERM, installed + committed). Fallback/Xorg DRM
  loop itself still open (asks.md).


## 2026-10-26 (<HOST-763cdc>-2700050), morning state (superseded below)

Done and live (all deployed, homeui full deploy passed at the end):
- Stems as a homeui job kind 'stems' leased by GPU workers first (<HOST-be641d>
  ~12 s a song vs ~2.5 min NAS); NAS fallback. stems-store upload route.
- <HOST-be641d> workers: --headroom (lease by free VRAM / idle CPU), 4 running when
  last seen. Six-stem split (htdemucs_6s: guitar + piano, <stems>.gp, hues 6/7,
  visuals v13) built and deployed, NOT YET RUN: <HOST-be641d> was off (no heartbeat,
  its Claude off cbus). Waiting cbus message to <HOST-be641d>: pre-fetch htdemucs_6s
  weights, sync whole backend/*.py, restart workers.
- Render atlases drawn on <HOST-be641d> in a process pool (2.5x realtime, was 0.8x).
  Step timings in job detail.
- Wide card drawn live by Chrome (no card video); warm on highlight.
- 1080p full screen: render streams as fragmented MP4 (.part); nas-tv watcher
  switches to it once 5 s ahead and >1.05x realtime; mpv reads the .part with
  lavf follow (HLS gave no frames). UNVERIFIED on the TV.
- Player clock follows aplay underruns. av-delay 0 is correct (sync check).
- Song panel: queue card (-2) and action card (-1, embedded actions.py) left
  of the cover, edge peeking, rows kept after leaving; analyser card (5) at
  the far right = LiveAnalyser (tv_visuals ported to JS, drawn at card size),
  OK singles it out. Facts card +7 facts, solo 2 columns. Hero solo: artist and
  album on separate lines. OK on a home song plays + opens the panel.
- Home: header and section heads on cards.
- Chrome Xorg: no input devices (Home key), no blanking/DPMS (it cut HDMI),
  Intel driver TearFree pinned 1920x1080@60 (tearing fixed, <NAME-25f947> confirmed).
- Corner pill: "worst" = laggiest view. Off-screen graphics draw nothing.

Open, in order:
1. Verify on the TV with <NAME-25f947>: full-screen OK (live switch), analyser card
   look, facts solo, right margin of the last card, hero lines.
2. When <HOST-be641d> is on: run the six-stem setup (message above), check a split
   has .gp and the guitar/piano colours show; show <NAME-25f947>.
3. Ask <NAME-25f947> what he meant by wanting the beat (a beat pulse on the panel, or the drums).
4. NAS heat (~81 C) from homeui atlas drawing: move warm-up to <HOST-be641d>.
5. Fallback screen (fallback.py) vs Chrome's Xorg DRM loop; "cog failed" text.
6. Notes (chroma) card for dense songs; colours swap in one frame.

## 2026-10-26 (<HOST-763cdc>-2700050)
- Testing song: Paint The Town (PAIN-SG001); its six-stem split (.st.gp) already exists.
- Idle: 5 s without a remote key fades the debug pills, the selection outline and half-clipped cards over 500 ms (web-teca 9e91130 + next, build 268+, deployed, seen on TV).
- Home: each column a card (panel style), the looks weave on the whole page (index.html had an inline black background hiding it), app menu centred, Menu key cards on the left. Build 270+, deployed. Headless render: /tmp/claude-1000/home/v.mjs <name> (serves local dist with live /state).
- Home on panel geometry (build 272+): stops are one screen, 64 px bands, 952 px cards, family name on first card, Live/Continue as cards, slim mini bar. Search/All lists keep the old layout.
- Mini bar (274+): progress in the middle; between debug pills, full band when idle. Seen on TV.
- Mini bar analyser (MiniAnalyser, build 277+): 24 teal bars from spectrum_wide. Not yet seen drawing: headless routing cannot fetch the 33 MB spectrum; check on TV home.
- Mini bar 278+: mirrored analyser drawing on TV, thick progress fills, idle shows "> next" via nas-tv GET /next (deployed).
- All lists as one solo card (282+), grows from the home card via WAAPI FLIP; render checked, grow animation not yet seen on TV.
- All list (287+): stand-in ghost grow/shrink, home still-copy fades out, cards fade back in, title from the home card, CAP 5 rows (nas-tv), square thumb right edge.
- Lists: nas-tv placeholder (loading) first, page spinner + fade-in when LazyColumns done; .page.nomove .rail fixes non-first close (288+). Not yet seen on TV.


## 2026-10-26 afternoon (<HOST-763cdc>-2700050), state at handoff. (superseded below)

Owner: said it was really coming together. All below is committed and
deployed (web-teca build 290 on the TV; nas-tv deployed). web-teca docs/ui.md
"Home" and nas-tv docs/lists.md, docs/quick.md describe it.

Done today (home screen overhaul, music panel = the reference):
- Idle (5 s no remote key): debug pills, selection outline, half-clipped
  cards fade out over 500 ms; a key brings them back at once.
- Looks-menu weave is the ground of the whole page (index.html had an inline
  black background).
- Home = panel geometry: each stop one screen, 64 px bands, 952 px cards, 28 px
  gaps; every column a card; Live/Continue cards; no family titles (first card
  says "Liked Music"); no header bar (cog did nothing).
- Home key app menu centred; Menu key cards on the LEFT.
- Mini bar (owner: liked it, done): slim pill in the bottom band
  between the debug pills, full width when idle (450 ms, card curve); title,
  24-bar MiniAnalyser mirrored from centre, thick progress filling the rest,
  idle-only "line chevron + next art + title" from nas-tv GET /next. Debug
  pills wear the same pill.
- "All" lists = one solo card: ghost stand-in grows from the home card
  (others fade out via a still copy of Home) and shrinks back on Back (others
  fade in); nas-tv sends a loading placeholder first (spinner, Back works,
  late result dropped), rows fade in once LazyColumns has built them; 5 rows
  a column at home row size (nas-tv CAP 5); title from the home card; moves
  held ~0.6 s after Back until the card is back to size.
- Row thumbs square on the right edge (no "divider").
- Build number: commit BEFORE npm run build ("+" = uncommitted tree).

Tools: headless page renders with live /state and the local dist:
/tmp/claude-1000/home/{local,s,list,v}.mjs (playwright-core installed there;
cannot fetch the 33 MB spectrum, so analysers stay blank in renders).

Open, next:
1. Search still uses the old layout; bring it to the card style.
2. FPS pill is wide at the new pill text size; shrink or trim if <NAME-25f947> minds.
3. Mini analyser bars are small (level squared); offer taller.
4. Older open items from the morning list above (<HOST-be641d> six-stem colours on
   the TV, "i want the beat", NAS heat, fallback screen, Notes card).

## 2026-10-26 evening (<HOST-763cdc>-2700050)
- Continue/Live packing rewritten (web-teca pack.js, build 292, deployed, seen on TV): most even layout (largest smallest tile, crop penalty), labels clamped to 1-1.5 title heights, pictures crop to fill. Live uses the same code, not seen with live items yet.
- Home family cards: rows flush to card edges, gap 0, square (build 295). Headless family render: /tmp/claude-1000/home/fam.mjs
- Build 297: All lists + Search rows flush too; cards fade in two steps (fadeCards() in main.jsx for list open/close; .offidle/.waking CSS for idle). Two-step fades not yet seen by <NAME-25f947>. Headless search render: /tmp/claude-1000/home/search.mjs
- Build 298: All waits for running home scroll (listWait in take()). Build 299: All columns flush (deployed after 22 39).
- Build 300: Search = ListCard per result kind (.searchcards CSS); All caption drops kind; minibar .full shows next. Search card nav not yet tried on TV.
- Build 302 + nas-tv lazy to-get fetch, search CAP 5, highlight corners: committed; deployed.
- Build 303 + nas-tv: deploy gate (homeui no_interrupt on ORIG-SG012/013, video open) via tools/gate.sh, POST/GET /deploy, toast card replaces crawl (OK override, key_owner toast-*), highlight corners measured (hlCorners), Live/Continue tiles flush. Override path untested live (needs a marked song or video playing).
- Build 304: queue/action rows flush, hood corners measured (MutationObserver on .focus -> hlCorners), no white fade-out. Not yet seen on TV (panel closed). Open ask for LATER: Loops project rows flush.
- Build 306: Continue = one full-height row (pack.js rewritten): posters whole, frames cropped first, then covers. Tile titles clamp to 1 line over a caption (not yet seen; TV had moved to family cards).


## 2026-10-26 evening (<HOST-763cdc>-2700050), state at handoff (superseded below).

Owner: said it was solid, one-shotted, and looked cool. No cbus
handoff needed next time (owner: no cbus). Everything below is committed
and deployed: web-teca build 306, nas-tv with the deploy gate. Repo docs:
web-teca docs/ui.md (Home, Toast), nas-tv docs/notify.md, docs/search.md.

Done this session:
- Home cards: rows flush to card edges, no gaps (artwork band = divider);
  All lists and Search the same, columns touching; Live/Continue tiles flush.
- Live (red broadcast) and Continue (clock) icons on card heads.
- Continue packing = one full-height row (web-teca src/pack.js): posters
  whole, video frames cropped first, then covers. Tile title 1 line over a
  caption.
- Search = ListCard per result kind at All's geometry, field in the first
  card's head, 5 rows a column (nas-tv search.py CAP 5); "to get" cards
  fetch only when reached (page posts {"fetch": part id}), big spinner.
- All: waits for a running home scroll before growing; caption drops the kind.
- Two-step fades (contents then card; reverse on show): fadeCards() and
  .offidle/.waking CSS. Mini bar shows next whenever full width.
- Highlight: corners measured against the card (hlCorners + MutationObserver
  on .focus, everything); fades out teal (white only for playing).
- Queue and action cards: rows flush with hairlines.
- DEPLOY GATE: homeui dictionary field no_interrupt (bool) set yes on
  ORIG-SG012/013 (22 39 + intro); nas-tv POST/GET /deploy, tools/gate.sh
  sourced by deploy.sh and deploy-web.sh; blocked -> toast "Update waiting:
  X" with "Deploy now" highlighted 5 s (OK overrides, Back dismisses, works
  over video via mpv osd; keyroute rows), else waits. Toast card replaced the
  crawl. Skills claude/<NAME-2b176c> updated.

Not yet seen on the TV (check first):
1. Gate override live (deploy during 22 39 or a video).
2. Queue/action rows flush and hood highlight corners (panel was closed).
3. Continue tile title clamp; whether a ~210 px video sliver is too thin
   (offer: bigger minimum, crop covers more).
4. Search cards stepping card to card, "to get" spinner.
5. Toast sits over the card's head line; owner may want it higher.

Open asks (~/asks.md): LATER Loops project rows flush; older list (<HOST-be641d>
CPU/GPU split, "i want the beat", wide card ahead of audio, full-screen
render black, analyser card solo view).

## 2026-10-26 18:40 (<HOST-763cdc>-2700050)
- ssh <NAME-2b176c>@<HOST-be641d> (<IP-70c270>) works from <HOST-763cdc>, passwordless sudo, RTX 4060 Ti.
- <HOST-be641d> six-stem setup is DONE: htdemucs_6s weights cached, backend synced, 8 GPU workers (card_video, screen_video, stems) splitting about 10 s a song. Item "run six-stem setup" closed; guitar/piano colours on the TV still to be shown to <NAME-25f947>.

## 2026-10-26 late (<HOST-763cdc>-2700050)
- Done, deployed: highlight corners kept on fade (307); bigger centred home card heads; Continue = whole pictures, card grows right, panTile slides it (308); deploy toast 15 s, OK greyed/unarmed 1 s, Info x3 re-shows, gate polls 1 s; All grow = nine-piece transform-only stand-in, per-piece clipped shadows (311-312); All head = home head (313); All measures card after scroll (314); mini bar progress glides (315); ring on All while waiting for scroll (316).
- 317 + nas-tv: ONE SIDE MENU on Menu (actions.py sections from nas_tv menu_rows/menu_act: Now playing, Apps, Looks; clock+vitals head with no item); Home key = home_key(): closes overlays/apps -> home; home <-> song panel. Clapboard free; Back in apps -> teca.
- OPEN: Home over a video = owner chose to keep playing and show Home: needs mpv (DRM) to drop its picture (vid=no) and Chrome back, keys routed to page while video plays hidden. Not built; Home over video shows an OSD saying coming soon.
- test_panel.py test_lr_card_is_not_entered is stale (L/R card is enterable now).

## 2026-10-26 night (<HOST-763cdc>-2700050), state at handoff (superseded below).

Owner: said it was solid work. No cbus handoff next time (no cbus). Everything is
committed and deployed: web-teca build 318, nas-tv (deploy.sh), docs updated
(web-teca docs/ui.md; nas-tv docs/actions.md, apps.md, remote.md, quick.md,
notify.md).

Done this session (all seen and liked unless noted):
- Highlight keeps measured corners while fading. Home card heads bigger and
  centred in the head band. Continue/Live: whole pictures, card grows right,
  panTile slides it (frame size not judged by owner yet).
- All grow/shrink: nine-piece transform-only stand-in, each outer piece
  casts its own clipped shadow (owner: the shadow looks good now); All card head =
  home head (icon copied); card measured after the scroll lands; teal ring
  beside All fills over the scroll's time left.
- Mini bar progress glides (one linear WAAPI animation).
- Deploy toast: 15 s, "Deploy now" grey/unarmed 1 s, Info x3 re-shows it,
  gate polls every second. NOT yet tried live by owner.
- ONE SIDE MENU (Menu key): item actions, then Now playing (Loop, Sleep),
  Apps (teca, Controls, Loops, Living room, Light show), Looks (Background
  L/R, Debug corners); no item -> clock + vitals head. nas_tv menu_rows /
  menu_act, actions.py sections. Clapboard key free. Back in apps -> teca.
- Home key = home_key(): closes menus/lists/search/apps -> home; home <->
  song panel.
- Song panel: lyrics card (-1, LyricLines, OK goes in) replaced the action
  card; panel_event always loads lyrics.

Open, next:
1. DONE 2026-10-26: Home over a video (nas-tv 915059a + mini bar, web-teca). mpv vid=no frees DRM, page (Chrome) back, keys to page; Home again -> vid=auto (1.5 s). Hidden video shows in the mini bar. Owner to try it live.
2. Owner to try: deploy toast grey/15 s/Info x3; Continue frame size.
3. DONE 2026-10-26: test_panel.py fixed (nas-tv 1b3ed3d), 7/7 pass.
4. Dead code to prune when sure: Picker, Quick, LooksMenu components and
   their nas-tv paths (no key opens them now).
5. Older list above (LATER Loops rows flush, <HOST-be641d> six-stem colours on TV,
   "i want the beat", NAS heat, fallback screen, Notes card).

## 2026-10-26 evening (<HOST-763cdc>-2700050)
- Home over a video built + live (nas-tv 915059a...): vid=no frees DRM, page back; Home again vid=auto ~1.5 s.
- Mini bar: hidden video shows in it (art, title, progress, next episode via video event `next`); analyser for all types from homeui spectrum bins=24&chunk=N (one minute, ~1 s, cached per minute; nas-tv /spectrum_mini?hid=&chunk=); title never cut; analyser 192x40 px, 8 px bars, no gaps, snapped to whole pixels. All deployed (homeui full run, nas-tv deploy.sh, page 321).
- NOT yet seen on TV: the new mini bar (song panel was open over it). Owner to look.
- Rule: fast deploys for small changes (deploy-web.sh / homeui --fast), in claude skill + nas-tv CLAUDE.md.

## 2026-10-26 late night (<HOST-763cdc>-2700050). (superseded)

Owner: said the design work was done for the day. No cbus handoff.
Everything committed and deployed (homeui full run, nas-tv deploy.sh, page
build 322). Docs updated in the same commits.

Done this session (see the evening section above for detail):
- Home over a video: picture hides (mpv vid=no), sound plays on, home shows;
  Home again brings it back (~1.5 s). Keys go to the page while hidden.
- Mini bar: hidden video shows in it (art, title, progress, next episode);
  analyser for every type, streamed a minute at a time (homeui
  spectrum?bins=24&chunk=N, nas-tv /spectrum_mini); title never cut;
  analyser 192x40 px, 8 px bars, no gaps, on the pixel lattice (seen, clean).
- Continue/Live fade when scrolled away (transition list fixed, theme.css).
- test_panel.py fixed (7/7).
- Rule: fast deploys for small changes (deploy-web.sh; homeui --fast, one
  full run before done).

Owner to look at (not judged yet): Continue/Live fade, Home over video feel
(1.5 s back), deploy toast, Continue frame size.

Open, next:
1. Dead code to prune: Picker, Quick, LooksMenu and their nas-tv paths.
2. Older list in ~/asks.md (92 open): LATER Loops rows flush, six-stem
   colours on TV, "i want the beat", NAS heat, fallback screen, Notes card,
   analyser 10 s glitch.

## 2026-10-26 evening, PBS Kids (<HOST-763cdc>-2700050). (superseded)
- homeui: channels can carry `url` (outside HLS stream): always on, hour blocks in the guide, off the Jellyfin tuner (aa10117). Channel 2 PBS Kids PBSK-CH001 (East feed; West 403s), logo = pbskids.org PBSKidsLogo.png.
- nas-tv: Live card = rows like Music (web-teca); home rebuilds within 10 s of any homeui activity (docs/home.md); live streams now play IN THE PAGE (web-teca LivePlayer, hls.js; nas-tv LIVE + kept `live` event; Back stops, Home hides/shows; gate holds for it; Chrome audio --alsa-output-device=music). mpv path for streams kept but unused.
- Mini bar: live = logo + full red bar, no analyser; library channels show the next programme.
- video.py: picture retry after 1.5 s (DRM still held after a deploy); notices over video are overlay cards (overlay 9); 0 0 2 = deploy now / "No update waiting".
- web-teca: NerdStats card on frame drops while debug corners are on.
- Docs fixed: the page is Chrome on Xorg, not cog (video.md, remote.md, CLAUDE.md).
- Not yet seen by <NAME-25f947>: LivePlayer playing PBS Kids, Chrome sound level, toasts over it, NerdStats, 0 0 2.
- Task 07 brief written: web page over mpv video (CEF OSR -> overlay-add).

## 2026-10-26 night, end of session (<HOST-763cdc>-2700050). RESUME FROM HERE.

No cbus next time. Everything committed and deployed (web-teca build 335,
nas-tv, homeui). ~/asks.md ticked for what is verified.

### Meta rules <NAME-25f947> set tonight (in the claude skill; read them)
- Tools before fixes: for every ask, what will I learn, is it worth a tool or
  doc, is there a nearby tool that makes this and later asks easier: build it
  first. "all of my problems can wait". A PostToolUse hook
  (~/.claude/hooks/ask-questions.sh, settings.json) shows these questions
  whenever an ask is appended to ~/asks.md.
- Nobody outputs more: cheap tooling instead. Tools print one line unless
  something fails. Test only the parts around a change, by hand-picked checks,
  not suites.
- Pull resources in (clone to ~/github, git pull before use); save every tool
  in the owning repo's tools/.
- Fast deploys and fast tests unless the change is big.

### Tools to use (nas-tv CLAUDE.md "Cheap looks")
- nas-tv tools/tvstate (one line), tools/tvlog [n] [pat] (log minus noise),
  tools/tvlook.py (only what changed on the TV: boxes + small crop, or "no
  change"; prefer it to tvshot).
- web-teca tools/drive.mjs: Playwright over CDP to the TV's Chrome (NAS-only
  port 9222, ssh tunnel), "Claude is driving the TV" notice up the whole run
  (nas-tv POST /tell). `--file tools/steps/X.mjs` runs a saved step:
  live-all-back.mjs (Live card survives All/Back), channels.mjs (every stream
  played unseen in the TV's Chrome, one line each). Reproduce bugs with it
  instead of asking <NAME-25f947>.
- homeui tools/iptv.py find/add (iptv-org lists in ~/github/iptv-org; only
  broadcasters' own free streams; tests HTTP + CORS from the NAS).

### Built tonight (docs updated in the same commits)
- homeui: channels can carry `url` (outside stream; hour blocks in the guide).
  Channels: 2 PBS Kids, 3 MBC 1, 4 MBC 4, 6 MBC Drama, 7 NHK World (all ok).
  MBC 2 not free; Nat Geo skipped.
- Live streams play IN THE PAGE (web-teca LivePlayer, hls.js; nas-tv LIVE +
  kept `live` event; Back stops, Home hides/shows with mini bar = logo + full
  red bar). PBS starts in ~0.4 s (mpv took 7 s). Page sends no referrer (MBC
  403'd it). Chrome audio -> ALSA music.
- Live card = rows like Music, "All N", sorted by last watched (a play per
  tune), logos through /art (LOGO_HOSTS). Home rebuilds within 10 s of any
  homeui change (nas-tv docs/home.md).
- Fixed: Live card vanishing after All/Back (same-section move now marks the
  section current; grownFrom remembered); backdrop drawImage on a 0x0 canvas;
  page errors now logged ("page error:" in nas-tv log).
- video.py: picture retry after 1.5 s; notices over video as overlay cards
  (overlay 9); 0 0 2 = deploy now / "No update waiting".
- NerdStats card on frame drops while debug corners are on.
- Docs corrected: the page is Chrome on Xorg, not cog.
- Task 07 brief written: web page over mpv video (CEF offscreen -> overlay).

### Not yet seen by <NAME-25f947>
Stats-for-nerds look, 0 0 2, toasts over a live stream, Live order, logos on
the Live rows, MBC/NHK actually watched.

### Next
1. Watch for anything <NAME-25f947> reports; reproduce with drive.mjs first.
2. Possible tools: a one-line deploy wrapper; drive steps for other bugs.
3. Older open asks in ~/asks.md (Loops rows flush, six-stem colours, "i want
   the beat", NAS heat, analyser 10 s glitch, dead Picker/Quick/LooksMenu code).

## 2026-10-27 morning (<HOST-763cdc>-2700050)
- <HOST-be641d> reported wedged delivery ssh + 11 DEAD render jobs: requeued all 11 via POST /api/jobs/{id}/retry; keepalives on worker ssh (mono caec737, docs/sections.md); <HOST-be641d> asked to pull + restart. Unique .part / dedupe skipped (enqueue already dedupes; .part name is what the TV streams).

## 2026-10-27 audio setup and first TV control-card space (Codex)

- Owner bought Athena AS-P400, tested, CAD130. Inventory committed/pushed on
  <HOST-a9dc60> homelab (6d9ae63). Full audio hardware/routing facts are in shared
  nas-hdmi/future-plans.md. Laptop offline Speaker Test lives in
  ~/readonly/speaker-test; owner confirmed it works.
- Current physical 1.1: green NAS -> Motion+ AUX; blue via RCA -> Athena
  white SUB IN. Edifiers disconnected because extra cables arrive tomorrow.
- NAS runtime pins support six channels; normal ALSA music path now duplicates
  mono to green0/1 and both blue4/5. Owner confirmed normal teca music sounds
  good after routing both blue halves. No extra test/sweep players running.
  Normal sub path uses Athena's physical crossover (full-range signal sent
  into SUB IN), not software bass management. NAS master was requested100%.
  /etc/asound.conf is experimental; boot reset still restores old stereo.
- User wants couch controls integrated below song-panel sound cards, first
  proving placement with ONE empty card beneath the hero. Implemented only
  the empty placeholder; no controls yet. web-teca d6dbac6, build347, committed
  docs/ui.md with source and CSS, deployed via nas-tv/tools/deploy-web.sh.
- Cover column stays616x952. Hero672 high, gap28, empty audio card252 high;
  frequency/facts/native graphics unchanged. Expanded hero remains full size;
  placeholder hidden inside. No added key target.
- Injected browser layout passed: hero x124 y64 w616 h672; placeholder x124
  y764 w616 h252, no page errors. Preview /tmp/teca-audio-card-preview.png.
- Real TV capture /tmp/teca-audio-card-live.png shows owner still inside the
  full-screen analyser, so placeholder is intentionally hidden. Owner must
  Back to strip and move left to cover to judge placement. Await that visual
  approval before filling the control card.
- Planned first optimizations, not implemented: blend sub level, crossover
  handoff, then timing/phase. Do not build the whole control <HOST-763cdc> until
  the owner confirms the first card's placement.

### Placement corrected: separate lower level

Owner rejected shrinking the hero: wants a level BELOW, reached with Down.
Implemented web-teca206b469 (build348), nas-tv28a713f; deployed fast through
the gate. Hero restored952 high. Empty616x952 card sits one screen below;
Down from hero/sound cards translates panel up1080; Up/Back returns to upper
strip without losing horizontal selection. Pointer selects same level via
POST/panel {level:1}. level saved/restored and followed across track changes.
57/57 key-route cases pass. Local browser checks passed upper/lower geometry
and pointer click, no page errors; no live inputs were sent for screenshots.
Screens /tmp/teca-audio-level-0.png and -1.png. Await owner visual check of
Down/Up behavior before implementing actual setup controls. The earlier
672px hero /252px under-card geometry is superseded and no longer shipped.

## 2026-10-27 late: bass handoff card and live DSP installed

- Owner approved lower-level position and the three-card plan; first card
  now built/live: Bass handoff80/100/120Hz and bypass, filter-curve picture,
  pointer/remote control. Balance/timing and Test cards are not built yet.
- nas-audio7a27ab7 installed via tools/deploy.sh --speakers after owner allowed
  its video-blocked gate. CamillaDSP4.1.3, SHA pinned, loopback TecaLoop7,
  persistent pin unit and DSP/controller services. Old boot-reset disabled.
  Allnormal ALSA input paths use loopback, DSP writes PCH6. Green mono main,
  bothblue mono sub. Defaults100Hz/bypassON, fixed3dB headroom. SUB IN's
  physicalfilter still applies. Owner declined changing the physical knobs.
- Actual file-based DSP tests passed: 50/100/200Hz routing and LR4 levels,
  equal-levelbypass and validation. Live controller confirmed bypass viaWS.
  TV->controller->DSP round trip confirmed via POST/audio-setup sel3/applytrue.
- nas-tvf2958b0 and web-tecacca4462 build349 deployed fast after owner said
  deployment looked like nothing happened. The first completed deployment
  had installed audio only; the UI/controller were the missing second part.
- 61/61 keyroutes pass. Down lowerlevel; OK enters controls; Left/Right choose;
  OKapplies; Back leaves editing before lowerlevel; Up returns tosound.
- UIlocalchecks passed active100Hz/bypass, unclippedcard, exact one pointer
  apply and unchanged450ms navigation durations. Spring easing added to
  home/panelpans, transformonly. Preview /tmp/teca-handoff-100hz.png and
  /tmp/teca-handoff-bypass.png. LiveTVcapture /tmp/teca-bass-handoff-live.png
  was Home (movie stopped, no song/panel open), not the lowercard itself.
- Current /state audio_setup readyTrue,100Hz,bypassTrue. Other sound-producers
  previouslyactive were restored. Karaoke loops were inactive and stayed so.
  Processorlog has no underruns; warns its1:1 resampler is unnecessary because
  ALSAloopback supports rateadjust. Optional future optimization, not a failure.
- Bootstartup configured but not reboot-tested. A video already open during
  audioinstall retained its original ALSA route until next playback open.
- Movie recommendation/request: DunePartTwo ask404 becameunavailable because
  sampledUsenetarticles were missing. RequestedMadMaxFuryRoad backup, ask405,
  initially lookingforreleases. User is/was watching Spider-Man, not Dune.
- Durableequipment,routing,ownerpreferences and tester details consolidated
  in shared nas-hdmi/future-plans.md; avoid relying on older experimental notes.

## Current uncompleted UI follow-up

Built the stacked left controls and shared right graph with curves locally.
Backend overlay and response code is edited. Online photo icons, live
verification and deployment remain. Do not mark asks complete yet.

## RESUME FROM HERE: graph controls build353

Deployed audio21c1054, nas-tv9d5526f, web-tecaa52bd94/build353.
One1768px graph with overlays and Speaker/Sub edit toggle, cutoff and subEQ
pointer handles, masked photo toggles; softer expansion/navigation easing.
State preserved: bothcutoffs90,EQ[-10,-1,0,4.5,0],levels0dB. Do not reset them.
Native combined PNG1768x321 at60Hz absolute deadlines. Peak timeconstant
preserved. Decoder accepts completed forward frames to avoid starvation.
Manual/UI/UX updated. Livephysicalcapture was Home, not newEQscreen.
Outstanding: confirm actual graphical smoothness/drag behavior with owner;
new controls currently overlay lower history region and retain precise sliders.

Build354 finishes transparent controls, curve-anchored handles and relative
EQ drag. Local checks passed gain4.5dB from20px drag, stationaryEQ section,
transparent backgrounds, rightmostcardwithinviewport, noJSerrors.
Remaining performance: actualfeed213frames/5sec(~43fps) in pausedroom.
Do not call sustained60fps verified. asks list reflects this remaining item.

Performance follow-up complete: nas-audio f819371 deployed via gate.
Indexed feed pixels preserve height and decay, reduce PNG work. Actual
SSE stream298frames/5s (~59.6fps), previously213 (~42.6fps). Speaker
settings preserved. Current ask group complete; stacked card layout marked
superseded. TV subjective smoothness can still be judged by owner.
