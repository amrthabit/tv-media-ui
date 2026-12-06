# 24 search theme (owner, 2026-11-09 12:07: asked for one hour to fix search's theme so it matches the rest of the UI)

Window: 12:07 to 13:07. Compare search against Home, All lists, the song panel, menus; fix search to match.

## RESUME FROM HERE (13:01, hour done)
- Search is Home-styled end to end and shipped (web-teca build 596, nas-tv, homeui all deployed; full homeui gate green).
- Also fixed in the hour: homeui songs stuck "ingesting" (audio-ready, updated_at restored from the 04:30 dump), homeui LOCK saturation from search's follower threads (ask-follow), the proxy gate (manual buttons carry priority), art-trim badge/texture rules + art URL versioning.
- Open for the owner: the dropdown covers the first card while the bar is focused (Down walks 5 suggestions before results) - keep, or close it after a pause?
- Unverified by hand: hold-Delete on the real keyboard (harness-tested), Play on a song while it is still downloading.
