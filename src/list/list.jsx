// LABEL: one-file-component. THE list of teca: a row (Row, the phone's MaterialRow) and the box that scrolls
// rows (FadeList, LABEL fade-list), with their look in the same file. The css block below is lifted out at build
// time into dist/theme.css (tools/cssjoin.mjs), ahead of theme.css; the page never runs it.
import { createEffect, createSignal, For, Show } from "solid-js";
import { Icon, TYPE_ICON } from "../icons.jsx";
import { hueColor } from "../color.js";

css(`
.rows { position: relative; display: flex; flex-direction: column; gap: var(--item); }
/* MaterialRow */
.row {
  position: relative;
  height: var(--row-h);
  display: flex;
  align-items: center;
  gap: var(--row);
  padding-right: var(--row);
  border-radius: var(--r-row);
  background: var(--faint);
  /* No blur, by decision (see Column): teca's .ultraThinMaterial is a flat
     faint card here. backdrop-filter on ~40 cards held the page to 15 fps. */
  overflow: hidden;
  /* A row never shrinks: in a fade-list taller than its card (Liked Music, 21 rows in 5 rows of room) the rows were
     squeezed to 46 px, titles spilling over each other and captions gone (owner, 2026-11-19, a screenshot); the list
     scrolls instead. */
  flex: none;
}
.row .band { position: absolute; inset: 0; opacity: var(--band-opacity); }
.row > *:not(.band) { position: relative; }
.thumb {
  flex: none;
  height: 100%;   /* the row's height; the width is the picture's own shape */
  border-radius: var(--r-row); /* flush in the row, so concentric = the same */
  background: var(--hue, var(--sheen));
  display: grid;
  place-items: center;
  overflow: hidden;
}
.thumb.cover { aspect-ratio: 1; }
.thumb.frame { aspect-ratio: 16 / 9; }
.thumb.poster { aspect-ratio: 2 / 3; }
.thumb > .icon { width: 40%; height: 40%; }
.thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.progress { position: absolute; left: 0; right: 0; bottom: 0; height: 0.5vh; background: rgb(0 0 0 / 0.5); }
.progress > div { height: 100%; background: var(--accent); }
.playmark { position: absolute; inset: 0; display: grid; place-items: center; background: rgb(0 0 0 / 0.45); color: var(--accent); }
.playmark .icon { width: 45%; height: 45%; }
/* LABEL: pick-queue: a queued song's place, small, in the cover's top left corner */
.picknum { position: absolute; top: 0.5vh; left: 0.5vh; min-width: 2.6vh; height: 2.6vh; padding: 0 0.6vh; border-radius: 1.3vh;
  background: var(--accent); color: var(--ground); font-size: 1.8vh; font-weight: 700; line-height: 2.6vh; text-align: center; }
.labels { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--tight); }
.rtitle {
  /* Titles use all the room the row has: bigger, wrapping to a second line
     (a third with no caption) before any ellipsis. */
  font-size: var(--rtitle);
  line-height: 1.15;
  font-weight: 500;
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.labels.solo .rtitle { -webkit-line-clamp: 3; }
.row.playing .rtitle { color: var(--accent); }
.rcaption { font-size: var(--caption); color: var(--secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* The picture meets its band edge-on: no rounded right side reading as a
   divider, only the colour change (owner, 2026-10-26). */
.row .thumb { border-radius: var(--r-row) 0 0 var(--r-row); }
/* LABEL: queue-rows: .flat is the search list look, wherever it is used (search kinds, Up next) */
.rows.flat { margin: 0 calc(-1 * var(--lp, 2.6vh)); gap: 0; flex: 1; min-height: 0; overflow: hidden; border-radius: 0; }
.flat > .row, .flat > .row .thumb { border-radius: 0; flex: none; }
.flat .thumb { background: var(--hue, var(--sheen)); }   /* each row's own shape, like Home: square music, poster films and shows */
.flat .thumb img { object-fit: cover; }
/* LABEL: fade-list: THE scrollable list: it scrolls itself; an edge fades while rows wait past it */
.fadelist { overflow: hidden; }
.fadelist.more { -webkit-mask-image: linear-gradient(to bottom, #000 88%, transparent); mask-image: linear-gradient(to bottom, #000 88%, transparent); }
.fadelist.above { -webkit-mask-image: linear-gradient(to bottom, transparent, #000 12%); mask-image: linear-gradient(to bottom, transparent, #000 12%); }
.fadelist.above.more { -webkit-mask-image: linear-gradient(to bottom, transparent, #000 12%, #000 88%, transparent); mask-image: linear-gradient(to bottom, transparent, #000 12%, #000 88%, transparent); }
`);

// LABEL: pick-queue: the songs still to come in the pick queue, in order (nas-tv's `picks` event)
export const [picks, setPicks] = createSignal([]);

export function Row(props) {
  const r = () => props.row;
  const pickAt = () => (r().hid ? picks().indexOf(r().hid) + 1 : 0);

  const playing = () => !!r().hid && props.playing === r().hid;
  const band = () => bandOf(r());
  return (
    // classList, not a class string: the tour puts .focus on rows by hand, and a re-rendered class string wiped it
    // when the row started playing (the cursor vanished after OK on a song; LABEL list-land, found by navwalk)
    <div class="row" classList={{ playing: playing(), focus: !!props.focus }} data-hid={r().hid} data-type={r().type}>
      <div class="band" style={{ "background-image": band() }} />
      <div class={`thumb ${r().shape}`} style={{ "--hue": hueColor(r().hue, 0.42, 0.17) }}>
        <Icon name={TYPE_ICON[r().type]} style={{ color: hueColor(r().hue) }} />
        <Show when={r().art}><img src={r().art} alt="" decoding="async" on:error={(e) => e.currentTarget.remove()} /></Show>
        <Show when={r().progress}><div class="progress"><div style={{ width: `${r().progress * 100}%` }} /></div></Show>
        <Show when={playing()}><div class="playmark"><Icon name="speakerHigh" /></div></Show>
        <Show when={pickAt() > 0}><div class="picknum">{pickAt()}</div></Show>
      </div>
      <div class={`labels ${r().caption ? "" : "solo"}`}>
        <div class="rtitle">{r().title}</div>
        <Show when={r().caption}><div class="rcaption">{r().caption}</div></Show>
      </div>
    </div>
  );
}


// MaterialRow.bandGradient: the picture's near colour, its far colour by
// 45%, then fading into Theme.bandEven; flat bandEven with no picture.
export function bandOf(item) {
  return item.band
    ? `linear-gradient(to right, ${item.band[0]} 0%, ${item.band[1]} 45%, var(--band) 100%)`
    : "linear-gradient(var(--band), var(--band))";
}


// LABEL: fade-list: THE scrollable list in teca (owner, 2026-11-17: Use the search list's edge fade as the standard scrolling list everywhere in teca). A `.fadelist` element scrolls itself; listFades
// fades an edge while rows wait past it, keepInView keeps the highlighted row in view with a peek of the next.
export function listFades(list) {
  list.classList.toggle("more", list.scrollHeight - list.scrollTop - list.clientHeight > 2);
  list.classList.toggle("above", list.scrollTop > 2);
}
// Keep the highlighted row inside its kind card: scroll only as far as needed,
// plus a peek of the row after it (or before it, going up) under the fade, so
// the highlighted row itself is never the one fading out.
export function keepInView(el) {
  const list = el?.closest?.(".fadelist");
  if (!list || list === el) return;
  const top = el.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop, bottom = top + el.offsetHeight;
  const after = el.nextElementSibling ? el.offsetHeight * 0.35 : 0;
  const before = el.previousElementSibling ? el.offsetHeight * 0.35 : 0;
  let to = list.scrollTop;
  if (bottom + after > to + list.clientHeight) to = bottom + after - list.clientHeight;
  if (top - before < to) to = Math.max(0, top - before);
  if (to !== list.scrollTop) glideTo(list, to);
  setTimeout(() => listFades(list), 350);
}

// LABEL: list-glide: a list's own scroll, 30% of the way to its target each frame. Chrome's smooth scroll restarted
// from its slow start on every press, so a list hardly moved while the remote was held (owner, 2026-11-19: Scrolling should respond instantly, not only after the scroll ends). This moves on the first
// frame of every press; a new press only moves the target.
const glides = new WeakMap();
function glideTo(list, to) {
  const g = glides.get(list);
  if (g) { g.to = to; return; }
  const s = { to };
  glides.set(list, s);
  const step = () => {
    const d = s.to - list.scrollTop;
    if (Math.abs(d) <= 1 || !list.isConnected) { list.scrollTop = s.to; glides.delete(list); listFades(list); return; }
    list.scrollTop += Math.sign(d) * Math.max(1, Math.abs(d) * 0.3);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}


// LABEL: fade-list. The box every scrolling list in teca is: it scrolls itself, fades an edge while rows wait past
// it, and with `sel` keeps that row in view. `count` (how many rows) re-checks the fades when rows come or go.
// class "flat": the search list look (rows to the card's sides, square, touching).
export function FadeList(props) {
  let el;
  createEffect(() => {
    const sel = props.sel, n = props.count;
    requestAnimationFrame(() => {
      if (!el) return;
      const rows = el.querySelectorAll(":scope > .row");
      if (sel != null && n) keepInView(rows[Math.min(sel, rows.length - 1)]);
      listFades(el);
    });
  });
  return (
    <div class={`rows fadelist ${props.class ?? ""}`} style={props.style} ref={(e) => { el = e; props.ref?.(e); }}>
      {props.children}
    </div>
  );
}

// ExternalRow's verbs, as icons (teca: "remove the text from buttons, just
// make it icons"): Preview, Trailer, then Get, which becomes the ask's
// journey once pressed: a glyph per stage in its colour, and a ring that
// fills where there is progress and turns where there is not.
export const PHASE = {
  sourcing: { icon: "magnifyingGlass", color: "var(--accent)" },
  transferring: { icon: "downloadSimple", color: "#5aa9ff" },
  ingesting: { icon: "trayArrowDown", color: "#5aa9ff" },
  building: { icon: "hammer", color: "#ffb340" },
  ready: { icon: "check", color: "#3ad37a" },
  failed: { icon: "xBold", color: "#ff8a3d" },
};

export const VERB_ICON = { preview: "play", trailer: "filmSlate", get: "downloadSimple", queue: "queue", purge: "trash" };

export function Verbs(props) {
  const o = () => props.offer;
  return (
    <div class="verbs">
      <Show when={o().have}>
        <span class="obtn have" data-verb="open"><Icon name="checkCircle" /></span>
      </Show>
      {/* LABEL: search-get-on-play (owner, 2026-11-14: Song search still shows three buttons; it should show fewer): a song to get is
          one plain row, no buttons; OK plays it and nas-tv gets it. Its download ring (below) still shows. */}
      <For each={o().plain ? [] : (o().verbs ?? []).filter((v) => !(o().queued && (v === "get" || v === "queue")) && (v !== "get" || !o().phase))}>
        {(v) => <span class="obtn" classList={{ opening: o().opening === v, playing: !!props.playing && o().plays?.[v] === props.playing }}
                      data-verb={v}><Icon name={VERB_ICON[v]} /><Show when={v === "purge"}><span class="purgeask">Delete forever?</span></Show></span>}
      </For>
      {/* Queued (the Queue button): it downloads now and plays in its turn. */}
      <Show when={o().queued}><span class="obtn queued" data-verb="queued"><Icon name="queue" /></span></Show>
      <Show when={o().phase}>
        {(() => {
          const ph = () => PHASE[o().phase] ?? PHASE.sourcing;
          const working = () => o().progress == null && !["ready", "failed"].includes(o().phase);
          return (
            <span class="obtn stage" classList={{ turning: working() }} data-verb="stage"
                  style={{ "--c": ph().color, "--p": `${Math.max(0.03, o().progress ?? (working() ? 0.25 : 0)) * 360}deg` }}>
              <Icon name={ph().icon} />
            </span>
          );
        })()}
      </Show>
    </div>
  );
}

// SuggestionRow: an offer, not a material. Banded the same way as a row.
export function Offer(props) {
  const o = () => props.offer;
  const playing = () => props.playing && Object.values(o().plays ?? {}).includes(props.playing);
  return (
    <div class="row offer" classList={{ [o().state || "nostate"]: !!o().state, playing: playing() }} data-type={o().option ? "option" : "offer"} data-option={o().option}
         data-have={o().have} data-hid={o().material || o().have || undefined} data-verbs={(o().verbs ?? []).join(" ")}>
      <div class="band" style={{ "background-image": bandOf(o()) }} />
      <div class={`thumb ${o().shape ?? "cover"}`} style={{ "--hue": hueColor(o().hue ?? 60, 0.42, 0.17) }}>
        <Show when={props.icon}><Icon name={props.icon} /></Show>
        <Show when={o().art}><img src={o().art} alt="" decoding="async" /></Show>
      </div>
      <div class={`labels ${o().caption ? "" : "solo"}`}>
        <div class="rtitle">{o().title}</div>
        <Show when={o().caption}><div class="rcaption">{o().caption}</div></Show>
      </div>
      <Show when={o().option}><Verbs offer={o()} playing={props.playing} /></Show>
    </div>
  );
}
