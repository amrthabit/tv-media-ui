// Search: the field with its completions (SearchField) and the result cards, one per kind (SearchKind).
import { createEffect, createSignal, For, Show } from "solid-js";
import { Icon } from "../icons.jsx";
import { hueColor } from "../color.js";
import { FadeList, Offer, Row } from "../list/list.jsx";

// LABEL: search-kinds: one result kind as one card: its name and count, then
// every row of the kind in one list that scrolls inside the card.
// A Home card in every way (owner, 2026-11-09: Lists match home lists, but scroll down): Home's head (the kind's
// icon in its hue, name, count), Home's width and row size, rows flush.
export const KIND_LOOK = {   // the kind's icon and hue, by the part's last word
  music: ["musicNote", 300], album: ["vinylRecord", 300], albums: ["vinylRecord", 300], video: ["videoCamera", 200],
  videos: ["videoCamera", 200], show: ["crown", 30], shows: ["crown", 30], movie: ["filmStrip", 50], movies: ["filmStrip", 50],
  recent: ["clockCounter", 170], arriving: ["downloadSimple", 200], other: ["squaresFour", 170], none: ["magnifyingGlass", 170],
};

export function SearchKind(props) {
  const p = () => props.part;
  const rows = () => p().columns.flatMap((c) => c.rows ?? []);
  const offers = () => p().columns.flatMap((c) => c.offers ?? []);
  const look = () => KIND_LOOK[p().id.split("/").pop().toLowerCase()] ?? KIND_LOOK.other;
  return (
    <div class="column kind" data-title={p().title}>
      <div class="railhead">
        <Icon name={look()[0]} style={{ color: hueColor(look()[1]) }} />
        <span class="rhtitle">{p().title}</span>
        <span class="spacer" />
        <span class="rcaption">{p().count || ""}</span>
      </div>
      <FadeList class="flat" count={rows().length + offers().length}>
        <Show when={p().pending}><div class="cardspin"><span class="spinner" /></div></Show>
        <Show when={!p().pending && !rows().length && !offers().length}><div class="kindempty">Nothing here for these words</div></Show>
        <For each={rows()}>{(r) => <Row row={r} playing={props.playing} />}</For>
        <For each={offers()}>{(o) => <Offer offer={o} playing={props.playing} icon={look()[0]} />}</For>
      </FadeList>
    </div>
  );
}
// LABEL: search-drop: the words a completion was taken for; the dropdown
// stays shut over their results until the words change again.
const [dropShut, setDropShut] = createSignal(null);

// LABEL: search-exact (owner, 2026-11-26: OK in search searches exactly that text and hides autocomplete): OK on the field searches the words as typed and shuts the dropdown
// until they change.
const [dropHide, setDropHide] = createSignal(false);
let typed = "";
export function searchExact() {
  setDropHide(true);
  fetch("/search", { method: "POST", body: JSON.stringify({ query: typed }) });
}

// LABEL: search-back (owner, 2026-11-26: Back: first hides the options, then clears the search, then goes back): one step per press; false when there was nothing left to undo.
export function searchBack() {
  if (document.querySelector(".sfdrop")) { setDropHide(true); return true; }
  if (typed) { fetch("/search", { method: "POST", body: JSON.stringify({ query: "" }) }); return true; }
  return false;
}

export function takeCompletion(el) {
  setDropShut(el.dataset.text);
  fetch("/search", { method: "POST", body: JSON.stringify({ query: el.dataset.text }) });
}

export function SearchField(props) {
  createEffect(() => { const q = props.query ?? ""; if (q !== typed) { typed = q; setDropHide(false); } });
  return (
    <section class="section fieldsec current" data-tour data-title="Search">
      <div class="searchfield">
        <Icon name="magnifyingGlass" class="sficon" />
        <span class="sfq">{props.query}</span>
        <span class="caret" />
        {/* No inline completion: the dropdown has them (owner, 2026-11-09: No inline autocomplete; the dropdown does it). */}
        <span class="spacer" />
        {/* Looking (owner, 2026-11-01: A pause in search shows a spinner icon): the library or any source still answering. */}
        <Show when={props.busy}><span class="spinner small" /></Show>
        {/* No X (owner, 2026-11-09: Remove the X button): holding Delete
            clears the words (nas-tv remote.py, LABEL: search-hold-delete). */}
      </div>
      {/* LABEL: search-drop: the completions as a dropdown under the field,
          Google style (owner, 2026-11-09: Google-style dropdown, navigable with down): Down from the field walks into it, OK takes
          one, Up from the first goes back; Down past the last, to the results.
          What was typed shows in yellow, the rest continues in the same type. */}
      <Show when={(props.complete ?? []).length && props.query !== dropShut() && !dropHide()}>
        <div class="sfdrop">
          <For each={(props.complete ?? []).slice(0, 5)}>
            {(c) => (
              <div class="sfopt" data-text={c.text}>
                <Icon name="magnifyingGlass" />
                {/* One run of text, no gap: what matched what was typed in
                    yellow, the rest the same type continued (owner, 2026-11-09). */}
                <span class="sfot"><span class="sfoq">{c.text.slice(0, (props.query || "").length)}</span>{c.text.slice((props.query || "").length)}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
