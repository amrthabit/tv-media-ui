# 40: one layout engine for Home and the song panel (web-teca)

## Goal
One component owns where cards sit on the TV, for Home's rails AND the song panel's strip
(owner, 2026-11-22: the layout needs a proper engine, one component that handles layout instead of the
current mess; the home screen and the songs panel should be the same view). Net line DECREASE, readable code
(owner asked for fewer lines and more readable code). Release freeze rules apply
(~/.claude/CLAUDE.md): this is a refactor that removes duplication; behaviour changes only the ones below.

## The behaviour the owner wants (his words; restate it back before coding)
```
# LABEL: layout-engine
focus moves: the strip slides so the focused card is whole on screen (as today)
5 s no key:   cards the screen edge cuts fade out                  (idle-hide, exists)
7 s:          what is LEFT ON SCREEN glides to the centre, equal gaps left/right
              (owner: once everything has settled for 2 seconds, centre whatever is left on screen)
any key:      the glide STOPS where it is and the strip carries on from there, no glide back
              (owner: any key should just stop the movement and carry on from there)
no squeeze anywhere (owner asked to remove all squeezes; done 2026-11-22)
```
Same rules on Home (rails of columns) and the panel (paneltrack of songcards).

## Where it lives today (all web-teca/src/main.jsx unless noted)
- Panel strip: `Panel` component, `createEffect` on props.selectedCard -> setShift (edge logic, "cover" rule,
  LEFT_CARDS, LEFT_PEEK), `.paneltrack` style translateX(-shift). Log line "panel strip A -> B" goes to nas-tv log.
- Home rails: `railX` / `placeRail` (LABEL rail-centre), the arrival glide `railTimer`, `columnsOf` / `itemsOf`.
- Idle: `goIdle` / `wake` in App (LABEL idle-hide): `.offidle` on `.cardshadow, .rail > .column`.
- CSS: theme.css `.panel.cover .paneltrack`, `.offidle`, `.idle ...`, the railview edge mask.

## Traps found on 2026-11-22 (each cost a broken deploy)
- Screen rects lie while the panel rises in (panel-rise scales it): placements at open measured L/R 84 px
  instead of 88, MiniCard 780 instead of 812. Use layout offsets (offsetLeft/offsetWidth) for placement.
- `.paneltrack`'s parent is `.panellevels`, 4248 px wide: centre in the `.panel` (padding 76 both sides).
- The MiniCard's root in the strip is NOT a `.cardshadow`: idle-hide never hid it, so it counted as "showing"
  (the root bug of every centring attempt). Use the strip's children, not a class.
- The strip moves while idle (a new song resets the card): one-shot idle measurements go stale.
- railX centres 2 widths even with no second card (Live is one list now, and a section's last column).
- `.panel` + `.focus`: Home's focus stays under the panel; read `.panel .songcard.focus` when the panel is open.

## Tools (use them, not screenshots: owner asked to rely less on screenshots)
- nas-tv tools/tvlayout (LABEL tv-layout): cards with x ranges, focus *, (hid), gap check. Run after every step.
- nas-tv tools/teca keys: keys still move focus (panel or Home).
- web-teca tools/panelshot.mjs (headless panel), tools/<HOST-763cdc>s.mjs check (end of session).
- Moves: POST http://<IP-bbcf57>:8230/move {"dir":"left|right|up|down"}.

## Done looks like
- One function/component computes every card position for Home and the panel; the old edge logic, railX,
  placeRail and the cover rule are gone. Net negative `git diff --shortstat`.
- tvlayout shows "even" gaps at idle on every panel card (queue, lyrics, cover, L/R, mini, freq, facts) and on
  Home (Live one list, a two-column section, a section's last column), and a key never jumps or glides back.
- docs/ui.md rail-centre paragraph rewritten for the engine. Labels registered.
- Owner sees it on the TV and says yes. ASK him for a concrete picture when unsure; never ship a guess
  (owner, 2026-11-22: if something is unclear, ask for a more concrete explanation rather than changing lots of code).

## On "start"
Read this, run tools/tvlayout and tools/teca keys, read the code paths above, then write the engine's
pseudo-code (labelled) and show it to the owner BEFORE coding.

## Where we were
Long morning: dead remote dongle (fixed, moved off the hub), phone-download QR shipped, Continue removed, Live
one list, squeezes gone. The centring went badly: six deploys of patches, two broke the remote on the panel,
owner frustrated (he felt it should be simple). He wants it simple, said once, done right. -- <HOST-763cdc>-3592
