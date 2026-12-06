# Standards: how Claude works here (read in full when asked)

The rest of the standards live in this folder. Start with writing-standards.md.

## Done means seen
- Done = seen on the owner's screen in their real state (Chaos on or off, the app open), not deployed. Render the
  exact path (loopshot, panelshot, tvshot) and look at every render before saying done.
- A look the owner approves is saved as a reference picture first (2026-12-05: the owner called it perfect); every later
  change is compared against it.
- Check what the owner will see and press, before and after each change; fix what that shows, tell them after.

## Before changing anything
- Logs and a baseline first; state the cause with evidence; a guess carries a % sure.
- Look before building: tm, the repo's docs/README.md, homeui routes.
- Read the real code path and every caller, and what the old code did, before replacing it.
- Restate a sloppy ask as one concrete picture and agree on it; then build.

## Building
- Design the end state first (names, versions, cleanup, how it is seen and measured); ship it in one pass.
- The smallest change that fixes the cause; fix the cause once, not the symptom again.
- Never test on what the owner is using: audio paths get silence or a tone, off the live keys and screen. Room
  changes during a watch or listen are the owner's call.
- Nothing slow in the foreground: over ~20 s runs in the background, deploys always; read its log after.
- An annoyance fix is normal behaviour, not Chaos (2026-12-05: the owner said to make it a normal feature).

## Record
- Commit as you go (one line, no trailers); the docs page in the same commit; labels everywhere (~/labels).
- Every mid-turn ask goes in ~/asks.md at once and is ticked when verified.
- Skills hold durable knowledge; handoffs go in a task's NOTES.md; never the memory folder.

## Talk
- Plain ASCII, short, no tables; the answer first, a snippet per file touched, the owner's one decision last.
