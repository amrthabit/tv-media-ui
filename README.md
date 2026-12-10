# tv-media-ui (internally called `teca`)

![The song panel on the TV: up next, lyrics, cover, levels, frequency, spectrogram and facts](screenshots/song-panel-wide.png)

A TV media interface: the UI philosophy, rules and looks, as a template for another project.

## For

- The owner, later, on a machine without his personal tools (a friend's laptop) and needing a quick reference
  for how a TV-style interface is built and why.
- Someone helping a friend make a site: the rules in standards/ and the reasons behind the UI choices are
  the part to read. The code in src/ is an example to copy from, not a finished app.

It is a reference, not a product. It does not run without the owner's backend, so it is not set up to be
installed and used as-is.

Licence: see LICENSE.md (free to use and copy; not for large companies or AI training). Copyright (c) 2026 Amr Thabit.

Folders:
- src/       the main package (the TV UI source)
- tasks/     the chunks of work that led here (ad hoc and ongoing). Some briefs point at notes or tools kept
             outside this repo (for example an asks list); they are kept as history, not as instructions.
- standards/ the rules: UI, UX, writing

## Making a change

Each change is a task folder in tasks/, named NN-slug, with a brief (CLAUDE.md) and notes (NOTES.md).

```
# LABEL: change-flow
write the brief: what the change must do, what done looks like
do the change in small steps, each step checked by running it
check the rules: standards/ (UI, UX, writing) before and after
scrub check: python3 tools/scrub.py check  (must say 0 left)
note what was done and why in the task's NOTES.md
commit: one line, plain, no trailers
```

## Requirements

- TV: 1920x1080 at 60 Hz is supported (the page runs at that mode; a 4K TV scales it up).
- Computer that draws the UI: Linux with Xorg and Google Chrome (tested with Chrome 156), with integrated
  Intel graphics (UHD 630 tested). The page is 60 fps on this setup.
- Tested machine: Intel Core i7-8700 (6 cores, 12 threads), 31 GB RAM, Ubuntu 22.04.
- The UI's own processes at rest use about 1.5 GB of Chrome renderer memory, 2.8 GB for the player service
  and 0.4 GB for the library service. The renderer uses about 65% of one core while a song plays.
- We have not tested anything slower. The hardware is old, so the UI was kept lean to fit it; newer hardware has headroom.

Placeholders: the public copy has no names, hosts or private addresses. Where one was, there is a tag such as
`<IP-613c20>`, and the tag is what you fill in (below).

## Unscrub: put your own values in

Tags such as `<IP-613c20>` stand for an address, host name, email or name. To run this with your own machines:

1. `python3 tools/scrub.py fill`: for each tag it shows what it is and which files use it. Type your value, or press Enter to keep the public default. Values are saved on your machine only.
2. `python3 tools/scrub.py restore --mine`: writes your values into the files.

Your values are saved outside the repo, so they are never committed.
