// Home's pieces: its sections, cards (Column), the All list card (ListCard).
import { createEffect, createSignal, For, onCleanup, onMount, Show, untrack } from "solid-js";
import { ICONS, Icon, TYPE_ICON } from "../icons.jsx";
import { hueColor, hueHex } from "../color.js";
import { FadeList, Offer, Row } from "../list/list.jsx";

export const glyphCache = new Map();

// A Phosphor glyph as a CSS url() image in one colour, cached: rasterised
// once by WebKit, then only moved with its rail.
export function glyphImage(name, color) {
  const key = `${name}|${color}`;
  if (glyphCache.has(key)) return glyphCache.get(key);
  const paths = (ICONS[name] ?? ICONS.squaresFour).replace(/^<svg[^>]*>|<\/svg>$/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><g fill="${color}">${paths}</g></svg>`;
  const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  glyphCache.set(key, url);
  return url;
}

// MaterialRow: art 67pt wide in its type's shape, title over context, banded
// in the artwork's own two colours over the faint card.
// A long list (Recently updated: 400 rows, 100 columns) built all at once
// stalled the open (owner, 2026-10-25: It lags on open; load things lazily):
// the first 8 columns now, then 8 more every 40 ms in the background.
export function LazyColumns(props) {
  const [n, setN] = createSignal(8);
  let timer;
  createEffect(() => {
    const total = props.columns.length;
    clearTimeout(timer);
    const more = () => { setN((k) => Math.min(total, k + 8)); if (untrack(n) < total) timer = setTimeout(more, 40); };
    if (untrack(n) < total) timer = setTimeout(more, 40);
  });
  onCleanup(() => clearTimeout(timer));
  createEffect(() => { if (n() >= props.columns.length) props.onDone?.(); });
  return <For each={props.columns.slice(0, n())}>{(c) => <Column col={c} playing={props.playing} />}</For>;
}

// RowRail column: RailHead (glyph in the type's hue, title, "All N >"), rows
// floating on the column's glyph.
export function Column(props) {
  const c = () => props.col;
  const glyph = () => c().icon ?? TYPE_ICON[c().type];
  // NO BLUR ANYWHERE ON THE WEB PAGE (owner, 2026-10-17, after backdrop
  // blur held it to 15 fps and every cheaper imitation fell short): the
  // column glyph sits sharp behind the cards at teca's tint, as one cached
  // image placed in the middle of the column.
  let rowsEl;
  const place = () => requestAnimationFrame(() => {
    if (!rowsEl) return;
    const g = window.innerHeight * 0.034; // --group (20pt x 0.17vh): the glyph's inset
    const w = rowsEl.offsetWidth - 2 * g, h = rowsEl.offsetHeight - 2 * g;
    const side = Math.max(0, Math.min(w, h));
    rowsEl.style.setProperty("--gs", `${side}px`);
    rowsEl.style.setProperty("--gx", `${g + (w - side) / 2}px`);
    rowsEl.style.setProperty("--gy", `${g + (h - side) / 2}px`);
  });
  const images = () => ({ "--glyph": glyphImage(glyph(), hueHex(c().hue)) });
  onMount(place);
  createEffect(() => { (c().rows ?? []).length; (c().offers ?? []).length; place(); });
  return (
    <div class="column" classList={{ plain: !!c().plain }} data-title={c().title ?? c().id} data-before={c().before ? "" : undefined}>
      <Show when={!c().plain}><div class="railhead">
        {/* A continuation column (Live on Home, title "") carries no head icon. */}
        <Show when={c().title !== ""}><Icon name={glyph()} style={{ color: hueColor(c().hue) }} /></Show>
        <span class="rhtitle">{c().title}</span>
        <span class="spacer" />
        <Show when={c().count}>
          <span class="showall" data-column={c().id}>All {c().count}<Icon name="caretRight" /></span>
        </Show>
        {/* Quick picks deals again, the phone's refresh control (nas-tv home.py). */}
        <Show when={c().reroll && !c().count}>
          <span class="showall reroll">Reshuffle<Icon name="shuffle" /></span>
        </Show>
      </div></Show>
      <FadeList ref={(e) => (rowsEl = e)} style={c().plain ? {} : images()} count={(c().rows ?? []).length + (c().offers ?? []).length}>
        <Show when={!c().plain}><div class="glyph" /></Show>
        <For each={c().rows ?? []}>{(r) => <Row row={r} playing={props.playing} />}</For>
        <For each={c().offers ?? []}>{(o) => <Offer offer={o} playing={props.playing} />}</For>
      </FadeList>
    </div>
  );
}

export function Section(props) {
  return (
    <section class="section" data-tour data-title={props.title}>
      <h2 class="sectionhead">{props.title}<Show when={props.count}><span class="count">{props.count}</span></Show>
        <Show when={props.loading}><span class="spinner" /></Show></h2>
      {props.children}
    </section>
  );
}

// SEARCH HAPPENS ON HOME (teca's HomeSearch): the shelves step aside for the
// field, which takes the first row; results arrive as Home's own sections.
// The remote's keyboard types into it (nas-tv search.py holds the words).
// The field is the first stop of the remote (owner, 2026-10-21): search
// opens on it, highlighted, with only a blinking cursor (no placeholder);
// down goes into the results, up from the first result comes back.
// ListCard: one solo card, a head (title, spinner while pending, caption) and
// rows that run to its edges. The All list and each Search result kind.
export function ListCard(props) {
  return (
    <div class="listcard"><div class="listinner" classList={{ pending: props.pending }}>
      <div class="listhead">
        <Show when={props.icon}><span class="listicon" innerHTML={props.icon} /></Show>
        {/* LABEL: list-crumbs: where this list was opened from, "Music > Playlists >" before its own title */}
        <For each={props.trail ?? []}>{(t) => <span class="listcrumb">{t}<Icon name="caretRight" /></span>}</For>
        <div class="listtitle">{props.title}</div>
        <Show when={props.pending}><span class="spinner small listspin" /></Show>
        <div class="rcaption">{props.caption}</div>
      </div>
      {props.children}
    </div></div>
  );
}
