# UX standards: what a press does (short form of web-teca docs/ux.md and the tv-nav skill)

- RULE #1: show the full effect of an action (owner, 2026-12-05). Every key that does something on the focused item
  says so there, and every state it toggles is shown live. A key nobody can see is a bug, even when the code works.
- OK opens things; the main key shows what you can do. A hidden shortcut is never the only way to something.
- Back closes the newest thing open, one layer a press, and cancels a start at once, at any stage (no waiting for a
  timer).
- Every press answers on screen where the eye already is; a state change moves nothing else.
- A setting that is on wears the teal ring; a speaker the current action skips says so ("Rolands, no keys").
- One OK on a song plays it and its row plays on; more OKs queue picks ahead of that list; OK again on a waiting
  pick plays it now.
- A new beat reuses an empty one instead of making another.
- The phone may be dense and touchy; the TV never gets phone gestures.
- Feature switches the owner asks for to fix an annoyance are normal behaviour, not behind Chaos.
- Things that pop up go away on their own, and wait longer while the person is choosing.
- Speakers keep stable slots (front, rear, centre, sub) and the names people give them; every screen shows the name.

## Locked values are marked (owner, 2026-12-05: Mark it locked for visibility.)

Any value the system will not change (a loop length that would cut notes, a setting held by a lock) shows
LOCKED where the value shows, both on the Akai knob text and on the TV. A locked value still shows its number.
Changing a value that can be reversed (tempo, a level) never needs a lock. Any big change keeps history:
every knob change is kept forever per song and can be reverted from the history page.
