# UI standards: how it looks (short form of web-teca docs/ui.md)

- The TV is 10-foot: big, calm, few things on screen, solid cards. Nothing see-through, no layout shift.
- A card: solid band colour (#0b1a18), 2.6vh corners, ONE padding --lp (2.6vh) round every edge. Rows inside may sit
  at half a padding when the owner asks for compact. No hairline on the volume card (2026-12-05).
- Compact = as wide as the widest line, text close to what it labels (0.6vh), half a padding between rows.
  Never add size the owner did not ask for.
- Placement follows the hand: the volume card sits middle left, by the remote's volume keys.
- The same card looks the same everywhere: what video.py draws over mpv is the page's card from the same numbers,
  colours pre-blended onto the band (Pillow writes alpha, it does not blend), the same Phosphor icons as PNGs.
- Bars: one scale for every row (full 0 dB, empty -40 dB); a second colour shows what a trim takes off (faint) or
  adds (orange). Thicker than a progress line: 1.4vh.
- Only the number that matters stays (Master's level); dB and other technical figures do not go on a card.
- Each speaker shows the name a person gave it, with a channel icon by its place in the room (front up, rear down,
  centre ring, sub wave).
- Colours: teal accent #29b8a8 is the only "press this" colour; Master gold #f5c542; grey words; white for the item.
- Reference pictures: web-teca docs/ref/ (volume-card.png is the approved volume card). Compare before changing.
