import qrcode from "qrcode-generator";
import { createEffect, createMemo, createSignal, For, Index, onCleanup, onMount, Show, untrack } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { Portal, render } from "solid-js/web";
import { Icon } from "./icons.jsx";
import "./css.js";
import { decoded } from "./pictures.js";
import { FadeList, Row, keepInView, setPicks } from "./list/list.jsx";
import { Column, LazyColumns, ListCard, Section } from "./home/home.jsx";
import { SearchField, SearchKind, searchBack, searchExact, takeCompletion } from "./search/search.jsx";
import Hls from "hls.js";
window.Hls = Hls;   // for tools/steps/channels.mjs (stream probes in the real page)
import { drawStats, gapStats, markMoving, meter, startMeter, syncStats } from "./hitches.js";
import { titleLines } from "./title-lines.js";
import { Glide } from "./glide.jsx";
import { deinterlace } from "./deinterlace.js";   // LABEL: live-deinterlace
import { TIMEOUT } from "./timeouts.js";
import { LiveAnalyser, LiveMeters, MiniRaster, NativeGraphic, NativeTimeline, panelCalm } from "./native-graphics.jsx";
import { drawBackdrop, drawMark } from "./backdrop.js";

// A dumb frontend, like ios-teca: everything on screen comes from nas-tv
// events (GET /events, SSE). nas-tv composes teca's home from homeui
// (nas-tv/home.py, a port of HomeView.buildParts); this page only draws it.

// THE FALLBACK SCREEN SAYS WHAT IS WRONG (owner, 2026-10-17: The fallback screen should show what failed to connect, plus debug info). Shown
// whenever there is no home to draw: what this page can reach, what it last
// heard, and where everything lives.
function Debug(props) {
  const age = (t) => (t ? `${Math.max(0, Math.round(Date.now() / 1000 - t))}s ago` : "never");
  const [tick, setTick] = createSignal(0);
  const timer = setInterval(() => setTick((n) => n + 1), 1000);
  onCleanup(() => clearInterval(timer));
  const row = (k, v) => <div class="dbrow"><span class="dbkey">{k}</span><span>{v}</span></div>;
  return (
    <div class="screen debug">
      <h1 class="title">teca on the TV</h1>
      <p class="rcaption">{props.online ? "Connected to nas-tv, waiting for the home" : "Not connected to nas-tv - retrying"}</p>
      <div class="dbtable">
        {(tick(), null)}
        {row("nas-tv events", props.online ? "connected" : "reconnecting")}
        {row("page", location.host + location.pathname + location.search)}
        {row("home composed", age(props.seen.home?.at))}
        {row("TV (webOS)", props.seen.tv ? (props.seen.tv.on ? "on" : "off") + ", " + age(props.seen.tv.at) : "no word yet")}
        {row("phone linked", props.seen.link ? (props.seen.link.on ? "yes" : "no") + ", " + age(props.seen.link.at) : "never")}
        {row("last video", props.seen.video?.title ? `${props.seen.video.title}, ${age(props.seen.video.at)}` : "none")}
        {row("last song", props.seen.nowplaying?.title ? `${props.seen.nowplaying.title}, ${age(props.seen.nowplaying.at)}` : "none")}
        {row("NAS", "<HOST-37a42d> <IP-bbcf57>  -  nas-tv :8230, homeui :8120")}
      </div>
    </div>
  );
}

// THE EXPECTED WAIT IS NOT A FAULT (owner, 2026-10-18: Anything expected shows a loading area; the debug screen only when something really went wrong). A fresh page (every deploy restarts it) has
// no home for a few seconds while nas-tv composes one: that is a loading card.
// Only a home still missing after GRACE_MS is a fault, and gets `Debug`.
const GRACE_MS = 20000;

function Loading() {
  return (
    <div class="screen loading">
      <div class="loadcard">
        <canvas class="mark" ref={(c) => requestAnimationFrame(() => drawMark(c))} />
        <div class="rcaption">Loading home...</div>
      </div>
    </div>
  );
}

function MiniBar(props) {
  const np = () => props.np;
  // Progress in the middle (owner, 2026-10-26: The mini play bar shows progress in the middle).
  const [now, setNow] = createSignal(0);
  const pos = () => { const n = np(); now(); return n.paused || !n.started ? n.position || 0 : Math.max(0, (Date.now() / 1000 - n.started) * (n.rate ?? 1)); };
  // It shares the bottom band with the debug pills (owner: when debug items disappear, the content takes the whole space; when they appear, they sit in the middle and take the rest of the space): their edges set --mbl/--mbr, and
  // idle (the pills faded) puts it back to the band's full width.
  let el;
  const fit = () => {
    if (!el) return;
    const gap = window.innerHeight * 28 / 1080;
    const l = document.querySelector(".statusline.peerline"), r = document.querySelector(".statusline:not(.peerline):not(.framecorner)");
    // No pill on a side: the property goes and the CSS gutter (--gut, island-match) takes over.
    el.style.setProperty("--mbl", l ? `${l.getBoundingClientRect().right + gap}px` : "");
    el.style.setProperty("--mbr", r ? `${window.innerWidth - r.getBoundingClientRect().left + gap}px` : "");
    // Full width (no debug pills beside it) shows the next song as idle does
    // (owner, 2026-10-26: When expanded, the next song always shows).
    el.classList.toggle("full", !l && !r);
  };
  const timer = setInterval(() => { setNow(Date.now()); fit(); }, 500);
  // The next song, shown after a chevron in the full (idle) view (owner,
  // 2026-10-26: in full view, show the next song (if there is one) after a right chevron). Asked per song and every 20 s (the queue can change).
  const [next, setNext] = createSignal(null);
  const ask = () => np().video ? setNext(np().next || null) : fetch(`/next?hid=${encodeURIComponent(np().hid)}`).then((r) => r.json()).then((j) => setNext(j.next)).catch(() => setNext(null));
  createEffect(() => { np().hid; np().next?.hid; ask(); });
  const nextTimer = setInterval(ask, 20000);
  onCleanup(() => clearInterval(nextTimer));
  onMount(fit);
  onCleanup(() => clearInterval(timer));
  // THE FILL GLIDES (owner, 2026-10-26: Progress fills smoothly, not in jumps): one linear compositor animation from where the song is to its
  // end, over the time left; restarted only when the clock changes (seek,
  // pause, a new song), never stepped by the 500 ms timer.
  let fill;
  createEffect(() => {
    const n = np(), dur = n.duration;
    if (!fill || !dur) return;
    const at = untrack(pos), p0 = Math.min(1, at / dur);
    fill.getAnimations().forEach((a) => a.cancel());
    fill.style.transform = `scaleX(${p0})`;
    if (!n.paused && n.started && p0 < 1)
      fill.animate([{ transform: `scaleX(${p0})` }, { transform: "scaleX(1)" }],
                   { duration: (dur - at) / (n.rate ?? 1) * 1000, easing: "linear", fill: "forwards" });
  });
  return (
    <div class="minibar" data-np={np().hid} ref={el}>
      <Show when={np().art}><img class="miniart" src={np().art} alt="" /></Show>
      <div class="mini-text">
        {/* LABEL: mini-glide: too long for the bar (the bar already at its least), it glides. */}
        <Glide class="mini-title" text={np().title} />
        <div class="mini-caption">{[np().artist, np().album].filter(Boolean).join("  ·  ")}</div>
      </div>
      <Show when={!np().live}><MiniRaster hid={np().hid} clock={pos} /></Show>
      {/* A live stream has no end: the bar is full and red (owner,
          2026-10-26: for live items the play bar is full and red). */}
      <Show when={np().live}><div class="miniprog live"><div /></div></Show>
      <Show when={!np().live && np().duration}>
        <div class="miniprog"><div ref={fill} /></div>
      </Show>
      <Show when={next()}><div class="mininext"><Icon name="caretLine" /><Show when={next().art}><img class="miniart" src={next().art} alt="" /></Show><span>{next().title}</span></div></Show>
      {/* No buttons or times (owner, 2026-10-26: Remove play/pause, skip and the time labels from the mini bar). */}
    </div>
  );
}

// THE PHONE'S PLAY PANEL, BIG (owner, 2026-10-17: If the phone has the mini player open, the TV shows it too, lyrics included). nas-tv's `panel` event says open/closed, the face, the
// song's facts and its lyrics; the clock is the TV's own when the TV plays that
// song, else the phone's position run on at its rate.
const mmss = (t) => {
  const s = Math.max(0, Math.floor(t || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// homeui prepares the song graphics at the TV's fixed native pixel sizes.
// The page only chooses the cached frame under the calibrated song clock.
const fmt = {
  db: (v, u = "dB") => (v == null ? "--" : `${v > 0 ? "+" : ""}${v.toFixed(1)} ${u}`),
  pct: (v) => (v == null ? "--" : `${Math.round(v * 100)}%`),
  hz: (v) => (v ? `${(Number(v) / 1000).toFixed(1).replace(/\.0$/, "")} kHz` : "--"),
  kbps: (v) => (v ? `${Math.round(Number(v) / 1000)} kbps` : "--"),
  mb: (v) => (v ? `${(Number(v) / 1048576).toFixed(1)} MB` : "--"),
};

// THE LIGHTS CARD (owner, 2026-11-01: During the light show, one square per light, so I can debug from the TV): nas-tv relays every
// command dmx.py gave a LIFX bulb ("lights" events); this replays them the
// way the bulb does (a fade over its ms; a transient pulse, square or half
// sine, then back), so each tile is the bulb, drawn at 60 fps. The page and
// dmx.py share the NAS clock, so a command's time is used as is.
const LIGHTS = { bulbs: [], st: {}, scene: null, moment: null, at: 0, leds: [] };
// The DMX light's eight LEDs as tiles too (owner, 2026-11-01: Add the DMX light squares), in the colours the show uses for them: red, green, blue,
// white in turn; brightness is the LED's value as sent (~20 a second).
const lerpHue = (a, b, f) => { let d = ((b - a + 540) % 360) - 180; return (a + d * f + 360) % 360; };
function lightAt(ip, t) {
  const q = LIGHTS.st[ip];
  if (!q) return { h: 0, s: 0, b: 0 };
  const f = q.ms > 0 ? Math.min(1, Math.max(0, (t - q.t0) / q.ms)) : 1;
  const c = { h: lerpHue(q.from.h, q.to.h, f), s: q.from.s + (q.to.s - q.from.s) * f, b: q.from.b + (q.to.b - q.from.b) * f };
  const p = q.pulse;
  if (p && t >= p.t0 && t < p.t0 + p.ms) {
    const x = (t - p.t0) / p.ms;
    const amt = p.sq ? (x < p.duty ? 1 : 0) : Math.sin(Math.PI * x);
    c.b += (p.b - c.b) * amt;
    if (p.h != null && amt > 0) c.h = p.h;
    if (p.s != null && amt > 0) c.s = p.s;
  }
  return c;
}
function takeLights(e) {
  LIGHTS.bulbs = e.bulbs || [];
  LIGHTS.scene = e.scene; LIGHTS.moment = e.moment; LIGHTS.at = Date.now(); LIGHTS.leds = e.leds || [];
  for (const m of e.cmds || []) {
    // Drawn on the MUSIC's moment: Lights sync sends bulb commands early (or
    // late) by `lead` to cover the bulbs' delay, and the TV is in sync with
    // the sound already, so the tile adds the lead back (owner, 2026-11-02:
    // the tiles shouldn't change with light sync; TV sync is perfect at 0 offset). LABEL: lights-card-debug
    // + Playback > Tiles sync (e.tile_ms; - is earlier). LABEL: tiles-sync
    const t = (m.at + (m.lead ?? 0)) * 1000 + (e.tile_ms ?? 0), q = LIGHTS.st[m.ip] || (LIGHTS.st[m.ip] = { from: { h: 0, s: 0, b: 0 }, to: { h: 0, s: 0, b: 0 }, t0: 0, ms: 0, pulse: null });
    if (m.k === "c") {
      const cur = lightAt(m.ip, t);
      Object.assign(q, { from: cur, to: { h: m.h, s: m.s, b: m.b }, t0: t, ms: m.ms, pulse: null });
      if (m.why) q.why = { text: m.why, t0: t };   // e.g. "swap": a note change moved this bulb's role
    } else {
      q.pulse = { h: m.h, s: m.s, b: m.b, ms: Math.max(1, m.ms), sq: m.sq, duty: m.duty ?? 0.5, t0: t };
      if (m.why) q.why = { text: m.why, t0: t };   // the hit's name, shown on the tile for HIT_LABEL_MS
    }
  }
}
const hsv = (h, s, v) => {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return `rgb(${Math.round(f(5) * 255)},${Math.round(f(3) * 255)},${Math.round(f(1) * 255)})`;
};
// LABEL: lights-card-debug
// A HIT NAMES ITSELF (owner, 2026-11-01: On a kick, show its label in the top-left square for one second): a flash tagged by
// nas-tv lifx.py (kick, snare, hats, swap) writes its name top left for 1 s.
const HIT_LABEL_MS = 1000;
// The living room seen from the owner's seat (TV wall at the top): [column, row].
// Owner, 2026-11-02: three should sit below C2, and two below three.
const ROOM_COLS = 3, ROOM_ROWS = 3;
const ROOM_CELL = { Charlie: [0, 0], C2: [1, 0], C1: [2, 0], Three: [1, 1], Four: [2, 1], Two: [1, 2], One: [2, 2] };
// One tile per bulb, laid out to fill the box; its name and role in a corner.
// Tiles touch, no gaps (owner, 2026-11-01: No gaps between the light squares).
function LightTiles(props) {
  let canvas, raf;
  const draw = () => {
    raf = requestAnimationFrame(draw);
    if (!canvas || !canvas.offsetParent) return;
    // LABEL: grain-batch: the strip keeps this card laid out off screen; it drew ~200 calls a frame unseen
    const r = canvas.getBoundingClientRect();
    if (r.right <= 0 || r.left >= innerWidth || r.bottom <= 0 || r.top >= innerHeight) return;
    const W = canvas.clientWidth, H = canvas.clientHeight, dpr = devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const t = Date.now();
    const tiles = LIGHTS.bulbs.map(([ip, name, role]) => {
      const w = LIGHTS.st[ip]?.why;
      return { name, role, c: lightAt(ip, t), hit: w && t - w.t0 < HIT_LABEL_MS ? w.text : "" };
    });
    // AS THE ROOM IS (owner, 2026-11-02: Place each light square where its light actually is in the room.;
    // DMX tiles off for now): named bulbs in their cell of a ROOM_COLS x
    // ROOM_ROWS grid, the rest in the free cells in reading order.
    const n = tiles.length, gap = props.gap ?? 14;
    if (!n) return;
    const taken = new Set(), cell = [];
    tiles.forEach((tl) => { const at = ROOM_CELL[tl.name]; if (at) taken.add(at.join(",")); });
    let free = 0;
    const nextFree = () => { while (taken.has(`${free % ROOM_COLS},${Math.floor(free / ROOM_COLS)}`)) free++; return [free % ROOM_COLS, Math.floor(free++ / ROOM_COLS)]; };
    tiles.forEach((tl) => cell.push(ROOM_CELL[tl.name] || nextFree()));
    const cols = ROOM_COLS, rows = Math.max(ROOM_ROWS, ...cell.map((c) => c[1] + 1));
    const th = (H - gap * (rows - 1)) / rows, tw = (W - gap * (cols - 1)) / cols;
    const fs = Math.max(12, Math.min(28, th / 7));
    g.font = `700 ${fs}px "JetBrains Mono", monospace`;
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {   // empty cells: plain dark squares
      g.fillStyle = "#0b1212"; g.beginPath(); g.roundRect(q * (tw + gap), r * (th + gap), tw, th, props.radius ?? 18); g.fill();
    }
    tiles.forEach(({ name, role, c, hit }, i) => {
      const x = cell[i][0] * (tw + gap), y = cell[i][1] * (th + gap);
      g.fillStyle = "#0b1212";
      g.beginPath(); g.roundRect(x, y, tw, th, props.radius ?? 18); g.fill();
      if (c.b > 0.003) {
        g.fillStyle = hsv(c.h, c.s, Math.min(1, c.b));
        g.beginPath(); g.roundRect(x, y, tw, th, props.radius ?? 18); g.fill();
      }
      g.fillStyle = c.b > 0.5 && c.s < 0.5 ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.55)";
      // Name, main role, second role, one line each, bottom left (owner,
      // 2026-11-01: text cuts off; split into 2 or 3 lines: light name, main and secondary); a line too wide for the tile is shrunk to fit.
      const lines = [name, ...(role ? role.split(" + ") : [])];
      lines.forEach((ln, k) => {
        const yy = y + th - fs * 0.7 - (lines.length - 1 - k) * fs * 1.25;
        const room = tw - fs * 1.4, wide = g.measureText(ln).width;
        if (wide > room) { g.save(); g.translate(x + fs * 0.7, yy); g.scale(room / wide, 1); g.fillText(ln, 0, 0); g.restore(); }
        else g.fillText(ln, x + fs * 0.7, yy);
      });
      if (hit) g.fillText(hit.toUpperCase(), x + fs * 0.7, y + fs * 1.5);
    });
  };
  onMount(() => { raf = requestAnimationFrame(draw); });
  onCleanup(() => cancelAnimationFrame(raf));
  return <canvas class="lighttiles" ref={canvas} />;
}
function LightsCard(props) {
  const [tick, setTick] = createSignal(0);
  const timer = setInterval(() => setTick((n) => n + 1), 1000);
  onCleanup(() => clearInterval(timer));
  const live = () => (tick(), Date.now() - LIGHTS.at < 3000 && (LIGHTS.bulbs.length || LIGHTS.leds.length));
  return (
    <div class="cardshadow lightsshadow songcard" data-card="lights" classList={{ focus: props.focus }}>
      <div class="pcard lightscard">
        <div class="lighthead"><span>Lights</span><span class="lightscene">{live() ? `${LIGHTS.scene || ""}${LIGHTS.moment ? " / " + LIGHTS.moment : ""}` : ""}</span></div>
        <Show when={live()} fallback={<div class="lightsoff" aria-label="The lights are off"><Icon name="lightbulb" class="officon" /></div>}>
          <LightTiles gap={0} radius={0} />
        </Show>
      </div>
    </div>
  );
}
// Expanded: the whole screen, no margins. It OPENS FROM THE CARD as a clip:
// the full-screen layer starts clipped to the card's own rounded rectangle
// and the clip opens to the screen's edges while the corners square off; Back
// closes it into the card again. Only clip-path animates (the compositor's
// job): nothing reflows, the tiles keep drawing underneath.
function LightsFull(props) {
  let el;
  const clipOf = () => {
    const c = document.querySelector(".lightsshadow");
    const r = c ? c.getBoundingClientRect() : { top: 0, left: 0, right: innerWidth, bottom: innerHeight };
    const R = c ? parseFloat(getComputedStyle(c.firstElementChild || c).borderTopLeftRadius) || 28 : 0;
    return `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round ${R}px)`;
  };
  const ease = { duration: 260, easing: "cubic-bezier(.22, 1.04, .36, 1)", fill: "both" };
  onMount(() => {
    markMoving(300);
    el.animate([{ clipPath: clipOf() }, { clipPath: "inset(0px 0px 0px 0px round 0px)" }], ease);
  });
  createEffect(() => {
    if (props.closing) {
      markMoving(300);
      el.animate([{ clipPath: "inset(0px 0px 0px 0px round 0px)" }, { clipPath: clipOf() }], { ...ease, duration: 220 })
        .finished.then(() => props.done?.()).catch(() => props.done?.());
    }
  });
  return (
    <Portal>
      <div class="lightsfull" ref={el}>
        <LightTiles gap={0} radius={0} />
      </div>
    </Portal>
  );
}

// LABEL: stem-speakers: which part of the song plays on which speaker (owner,
// 2026-11-09: add a card for mapping stems to speakers; put vocals on the Soundcore in one click). nas-tv's `stems` event:
// on (the mode), parts (true: from the split, false: the mix while it splits,
// null: off or nothing playing), soundcore (the pink jack on). OK toggles (nas-tv).
const [stemsMap, setStemsMap] = createSignal({ on: false, parts: null, soundcore: null });
const STEM_ROWS = [["Drums", "#f2c14e"], ["Bass", "#ff8a3d"], ["Other", "#a77bff"], ["Vocals", "#ffffff"]];
function SpeakersCard(props) {
  const s = stemsMap;
  // LABEL: lead-vocals: with <HOST-be641d>'s lead split, the dry lead alone is on
  // the Soundcore; harmonies, adlibs and reverb (backing) play with the band.
  const lead = () => s().on && s().parts === "lead";
  const rows = () => lead() ? [...STEM_ROWS.slice(0, 3), ["Backing vocals", "#9fb4c8"], ["Lead vocal", "#ffffff"]] : STEM_ROWS;
  const voice = (part) => part === "Vocals" || part === "Lead vocal";
  const where = (part) => !s().on ? "Every speaker"
    : voice(part) ? (s().soundcore === false ? `${spk().front} (${spk().centre} off)` : `${spk().centre} only`)
    : `${spk().front}, ${spk().rear}, ${spk().sub}`;   // LABEL: speaker-names
  const note = () => !s().on ? "" : s().parts === false ? "Not split yet: the mix plays until it is" : s().soundcore === false ? `${spk().centre} is switched off` : "";
  return (
    <div class="cardshadow speakersshadow songcard" data-card="speakers" classList={{ focus: props.focus }}>
      <div class="pcard speakerscard">
        <div class="lighthead"><span>Speakers</span><span class="lightscene">{s().on ? "Vocals on Soundcore" : "Normal mix"}</span></div>
        <div class="stemmap">
          <For each={rows()}>{([part, colour]) => (
            <div class="stemrow" classList={{ lit: s().on && voice(part) }}>
              <span class="stemdot" style={{ background: colour }} />
              <span class="stemname">{part}</span>
              <span class="stemwhere">{where(part)}</span>
            </div>
          )}</For>
        </div>
        <div class="stemnote">{note()}</div>
        <div class="stemok">OK: {s().on ? "back to the normal mix" : "vocals on the Soundcore only"}</div>
      </div>
    </div>
  );
}

// LABEL: minicard: the mini bar's columns as a song panel card (owner, 2026-11-09).
// LABEL: kick-bump: Chaos mode's switch, from nas-tv's `chaos` event.
const [chaosOn, setChaosOn] = createSignal(false);
// LABEL: speaker-names: stable slots, the names a person gave them (nas-tv speaker_names, event "speakernames")
const [spk, setSpk] = createSignal({ front: "Rolands", rear: "Edifiers", centre: "Soundcore", sub: "Athena" });
// LABEL: chaos-cards: song panel cards shown only while Chaos is on (owner, 2026-11-19: The speakers tile and the lights tile in song panels show only in Chaos mode.; "make changing panels into chaos a tool": tools/chaoscards).
// A hidden card keeps its number (nas-tv acts on the number the page reports); Left/Right step over it.
const CARD_IDS = { [-2]: "queue", [-1]: "lyrics", 0: "cover", 1: "lr", 2: "mini", 3: "now", 4: "facts", 5: "lights", 6: "speakers" };
const CHAOS_CARDS = ["lights", "speakers"];
const cardShown = (n) => n === 0 || chaosOn() || !CHAOS_CARDS.includes(CARD_IDS[n]);
document.head.appendChild(Object.assign(document.createElement("style"), {
  textContent: CHAOS_CARDS.map((id) => `.panel:not(.chaos) .songcard[data-card="${id}"] { display: none; }`).join("\n") }));

function MiniCard(props) {
  // Two stacked cards in the slot (owner, 2026-11-09: Split the space between two cards, not one big card): the columns on top, edge to edge; the one
  // below is empty, kept for later.
  return (
    <div class="songcard ministack" data-card="mini">
      <div class="cardshadow minipart" classList={{ focus: props.focus }}><div class="pcard minicard">
        <MiniRaster hid={props.p.hid} clock={props.clock} w={812} h={462} noLine smooth flash stems share />
      </div></div>
      {/* The L/R card's stereo difference, clean and smaller (owner, 2026-11-09: The lower panel shows the histogram, reusing the L/R one at a smaller size). */}
      <div class="cardshadow minipart"><div class="pcard minicard minihist">
        <NativeTimeline view="stereo_diff" hid={props.p.hid} manifest={props.manifest} clock={props.clock} active={true} />
      </div></div>
    </div>
  );
}

function SoundInfo(props) {
  const s = () => props.p.sound || {};
  const [visual, setVisual] = createSignal(null);
  // The wide card's render is asked for only when the owner opens it (OK on
  // the frequency card), never just by playing a song: playing queued a render
  // for every song and loaded the NAS under the page (owner, 2026-10-25,
  // what's done rendering? show what is finished showed 7 queued he never opened).
  // Warmed from the moment the frequency card is highlighted, not entered:
  // homeui draws the wide atlases on demand (0.5-0.9 s each at first), and
  // warming on OK left the card blank for about 1.5 s (owner, 2026-10-25:
  // Chrome takes a while to show it).
  const wideOpen = () => (props.selectedCard ?? 0) === 3;   // LABEL: minicard: the analyser is card 3
  // A short flash on each OK press of the full-screen hint.
  const [pressFlash, setPressFlash] = createSignal(false);
  createEffect(() => { if (screenPress()?.n) { setPressFlash(true); setTimeout(() => setPressFlash(false), 350); } });
  createEffect(() => {
    const hid = props.p.hid, warm = wideOpen();
    if (!hid) return;   // a panel between songs: asking for "null" was a 400 in nas-tv's log every few seconds
    if (!warm) setVisual(old => (old && old.hid === hid ? old : null));
    let timer, active = true;
    const ask = (first) => fetch(`/visuals?hid=${encodeURIComponent(hid)}&view=manifest` +
        (first && warm ? `&warm=wide&at=${Math.floor(untrack(() => props.clock()) || 0)}` : ""))
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      // Same version keeps the old object (no redraw), unless the card video
      // or its job moved on: then the new one, re-asked every 5 s while the
      // wide card is open and its video is not built, so the progress counts
      // up and the video appears.
      .then(m => { if (active) {
        m.hid = hid;
        // Whole-manifest compare: screen_job and stems_job move too (the
        // full-screen ask showed nothing while its job counted up).
        setVisual(old => {
          if (old && JSON.stringify(old) === JSON.stringify(m)) return old;
          // Logged: what changed (the idle slide hunt, 2026-10-31).
          if (old) log(`panel visuals changed (${hid}): ${Object.keys(m).filter((k) => JSON.stringify(m[k]) !== JSON.stringify(old[k])).join(", ")}`);
          return m;
        });
        const busy = (j) => j && ["queued", "blocked", "running"].includes(j.state);
        timer = setTimeout(() => ask(false), m.stems_job || busy(m.screen_job) ? 3000 : 20000); } })
      .catch(() => { if (active) timer = setTimeout(() => ask(first), 3000); });
    // An OK press asks for the full-screen render: look again now, so its
    // job shows at once instead of on the next 20 s poll.
    createEffect(() => { if (screenPress()?.hid === hid && screenPress().state === "asked") { clearTimeout(timer); timer = setTimeout(() => ask(false), 500); } });
    ask(true);
    onCleanup(() => { active = false; clearTimeout(timer); });
  });
  createEffect(() => {
    const next = props.p.next?.hid;
    if (next) fetch(`/visuals?hid=${encodeURIComponent(next)}&view=manifest`).catch(() => {});
  });
  const st = () => s().format?.stream || {};
  const ct = () => s().format?.container || {};
  const tags = () => s().format?.tags || {};
  const nextDrop = () => {
    const t = props.now(), d = (s().drops || []).find((x) => x > t);
    return d == null ? "none left" : `next in ${Math.max(0, Math.round(d - t))} s`;
  };
  const rows = () => [
    ["Loudness", s().loudness ? `${s().loudness.i.toFixed(1)} LUFS` : "--"],
    ["Range", s().loudness?.lra != null ? `${s().loudness.lra.toFixed(1)} LU` : "--"],
    ["True peak", fmt.db(s().loudness?.tp, "dBTP")],
    ["Peak", fmt.db(s().peak_db, "dBFS")],
    ["Average", fmt.db(s().rms_db, "dBFS")],
    ["Stereo width", fmt.pct(s().width)],
    ["Tempo", s().bpm ? `${s().bpm} BPM  ${Math.round((s().beat_sure ?? 0) * 100)}% sure` : "--"],
    ["Drops", !s().drops ? "--" : s().drops.length ? `${s().drops.length}, ${nextDrop()}` : "none"],
    // The card had room for about a third more (owner, 2026-10-26: The facts card can hold more facts; use the free space).
    ["Lead-ups", s().builds ? `${s().builds.length}` : "--"],
    ["Crest factor", s().peak_db != null && s().rms_db != null ? `${(s().peak_db - s().rms_db).toFixed(1)} dB` : "--"],
    ["Loud part", s().loud != null ? `${Math.round(s().loud * 100)}% of the song` : "--"],
    ["Duration", s().duration ? mmss(s().duration) : "--"],
    ["Codec", st().codec_long_name || st().codec_name || "--"],
    ["Sample format", [st().sample_fmt, st().bits_per_raw_sample || st().bits_per_sample ? `${st().bits_per_raw_sample || st().bits_per_sample}-bit` : null].filter(Boolean).join("  ") || "--"],
    ["Sample rate", fmt.hz(st().sample_rate)],
    ["Channels", st().channel_layout ? `${st().channel_layout} (${st().channels})` : st().channels ?? "--"],
    ["Bitrate", fmt.kbps(st().bit_rate || ct().bit_rate)],
    ["Container", ct().format_long_name || ct().format_name || "--"],
    ["Size", fmt.mb(ct().size)],
    ["Profile", st().profile || "--"],
  ];
  // The tags people read (genre, date, label, track...), not the database
  // ids and sort keys; eight at most, what the card holds.
  const tagRows = () => Object.entries(tags())
    .filter(([k]) => !["title", "artist", "album"].includes(k) && !/id$|_id|sort|length|encoder|barcode/.test(k))
    .slice(0, 8);
  const selected = () => props.selectedCard ?? 0;
  return (
    <>
    {/* The L/R bars; entered (OK), the stereo timeline is their inside: the
        left and right channels' frequencies over ten seconds (owner,
        2026-10-25: the left/right panel could be a child of the L/R bar). */}
    <div class="cardshadow levelshadow songcard" data-card="lr" classList={{ focus: selected() === 1 }}><div class="pcard lrcard">
      <Show when={props.inside && selected() === 1} fallback={<LiveMeters hid={props.p.hid} clock={props.clock} />}>
        <div class="stereo-timeline lrinside"><NativeTimeline view="stereo_diff" hid={props.p.hid} manifest={visual()} clock={props.clock} active={true} /></div>
      </Show>
    </div></div>
      {/* LABEL: minicard (owner, 2026-11-09: Move the visualizer to last; put a bigger mini bar in its place). */}
      <MiniCard p={props.p} clock={props.clock} manifest={visual()} focus={selected() === 2} />
      {/* LABEL: minicard: the analyser card, right after the mini card (owner,
          2026-11-09: it went last, then "move it back so its right after").
          Its data loads with the song; drawing waits until it is on screen. */}
      <div class="cardshadow nowshadow songcard" data-card="now" classList={{ focus: selected() === 3 }}>
        <div class="pcard now">
          {/* Entered (OK), the card turns 90 degrees counter-clockwise: time
              runs left to right to the screen's edge, low notes at the bottom,
              the analyser the right-hand strip where "now" is (owner,
              2026-10-25: rotate 90 degrees counter-clockwise, so the spectrogram runs right and goes to the end of the screen). The strip view
              stacks them with no gap (rows fill the card). */}
          {/* Entered (OK): the same card at full width, drawn one band per
              pixel from homeui's wide views (owner, 2026-10-25: Show the spectrum unrotated, at high quality, 0 to 20 kHz, wide): the analyser across the top, the waterfall falling from
              it, newest row at the top. */}
          <Show when={props.inside && selected() === 3} fallback={<>
            <NativeGraphic view="spectrogram" cut={0.1} rows={952} hid={props.p.hid} manifest={visual()} clock={props.clock} />
          </>}>
            {/* homeui's prerendered card video when it is built (frame n =
                song frame n). Until then the normal card stays, never the
                wide atlases drawn live: that fallback cost the page 5-64 ms a
                frame (owner, 2026-10-25: Question: fall back to a slowdown on the main screen?). */}
            {/* While it renders: the status and a progress bar on the left,
                the normal analyser and waterfall on the right (owner,
                2026-10-25: spectrogram on the right, text on the left, and a nice progress bar). */}
            {/* Drawn live by Chrome from homeui's wide views, one band per
                pixel (owner, 2026-10-25: Chrome can draw the big card without video; use video only for 1080p). cog could not (5-64 ms a frame); Chrome holds 60. */}
            <NativeGraphic view="spectrogram_wide" cut={0.1} rows={952} hid={props.p.hid} manifest={visual()} clock={props.clock} />
            {/* The full-screen render (owner, 2026-10-25: A button to request a full 1080p render, played full screen in mpv): OK asks for it,
                then plays it in mpv with the song's audio once it exists. */}
            <div class="screenhint" classList={{ pressed: screenPress()?.hid === props.p.hid && pressFlash() }}>
              <span class="okkey">OK</span>
              {/* Asked and not built yet: a small spinner until it is there
                  (owner, 2026-10-25: Starting a render shows a spinner with progress). */}
              <Show when={!visual()?.screen_video && (screenPress()?.hid === props.p.hid || (visual()?.screen_job && !["failed", "dead", "done"].includes(visual().screen_job.state)))}>
                <span class="spinner small" />
              </Show>
              <span>{screenPress()?.hid === props.p.hid && screenPress().state === "playing" ? "Opening full screen..."
                : visual()?.screen_video ? "Full screen"
                : visual()?.screen_job ? `Full screen: ${cardJobText(visual().screen_job).toLowerCase()}`
                : screenPress()?.hid === props.p.hid ? "Asked, starting the render" : "Render full screen"}</span>
              <Show when={!visual()?.screen_video && visual()?.screen_job && !["failed", "dead"].includes(visual().screen_job.state)}>
                <Bar job={visual().screen_job} small />
              </Show>
            </div>
          </Show>
          {/* The bars shoot up from the card's bottom edge (260 px at most) and
              their tips go on as faint beams to the top edge, across the
              waterfall (owner, 2026-10-28). One canvas over the whole card. */}
          <LiveAnalyser class="beamed" cut={0.1} hid={props.p.hid} clock={props.clock} barH={260} bare smooth lineWidth={3} />
          {/* LABEL: spinners: automatic loading gets the soft teal spinner (owner, 2026-11-03) */}
          <Show when={!visual()}><div class="swait"><span class="spinner auto" /></div></Show>
          {/* LABEL: stems-progress: the gutter bar was removed (owner, 2026-11-04: Remove that bar). */}
        </div>
      </div>
      <div class="cardshadow factshadow songcard" data-card="facts" classList={{ focus: selected() === 4 }}>
        <div class="pcard facts">
        {/* The file is this card's header (owner, 2026-10-25). */}
        {/* Too long for the card, it glides to show its end (Glide). */}
        <Glide class="fpath" text={s().path || ""} />
        {/* LABEL: stems-bar (owner, 2026-11-14: Show one status bar for the current song whenever it isn't 100%, in the song info stats panel): homeui's whole-split progress, gone at 100. */}
        <Show when={visual()?.stems_progress && visual().stems_progress.pct < 100}>
          <div class="stembar"><span>{visual().stems_progress.text}</span>
            <div class="wwbar"><div style={{ width: `${Math.max(2, visual().stems_progress.pct)}%` }} /></div></div>
        </Show>
        <div class="factgrid">
          {/* LABEL: panel-tick-quiet: rows() is rebuilt on every clock tick (the drop countdown reads it); <For>
              re-made all 22 rows 4x a second, each Glide forcing a layout. Kept by place, a row's text updates
              only when it changes (tools/pressprobe.mjs WHO=1). */}
          <Index each={rows()}>{(r) => { const k = createMemo(() => r()[0]), v = createMemo(() => String(r()[1]));
            return <div class="fact"><span class="fk">{k()}</span><Glide class="fv" text={v()} /></div>; }}</Index>
          <Index each={tagRows()}>{(r) => { const k = createMemo(() => r()[0]), v = createMemo(() => String(r()[1]));
            return <div class="fact"><span class="fk">{k()}</span><Glide class="fv" text={v()} /></div>; }}</Index>
        </div>
        </div>
      </div>
      {/* The Lights card, the strip's last (owner, 2026-11-01: Make it the right-most panel). */}
      <LightsCard focus={selected() === 5} />
      <SpeakersCard focus={selected() === 6} />{/* LABEL: stem-speakers */}
      {/* The strip ended at facts (owner, 2026-10-31: The last two music slides: the last one is the big analyzer): the waterfall-alone
          and analyser-alone cards were removed. */}
    </>
  );
}

// THE STATUS LINE (owner, 2026-10-25: Show lag measurements at all times in the bottom-right, red when something goes wrong, like the statusline): the page's frames and event delay, then the
// NAS (nas-tv /vitals). Each part turns amber, then red, past its limit; the
// statusline's 70/80 for CPU, RAM and heat.
function StatusLine() {
  const [v, setV] = createSignal({});
  const tick = () => {
    fetch("/vitals").then((r) => r.json()).then(setV).catch(() => setV({}));
  };
  tick();
  const t = setInterval(tick, 2000);
  onCleanup(() => clearInterval(t));
  const lvl = (x, amber, red, low) => (low ? (x < red ? "bad" : x < amber ? "warn" : "") : (x >= red ? "bad" : x >= amber ? "warn" : ""));
  return (
    <>
    <div class="statusline" aria-hidden="true">
      {/* LABEL: temp-sustained (owner, 2026-11-17: Show temperature only when it's high; skip RAM and CPU): the hottest temperature held 5 min in the last 24 h, only when high */}
      <Show when={(v().temp24 ?? 0) >= 70}><span class={lvl(v().temp24, 70, 80)}>{v().temp24}C held</span></Show>
      <span>{__BUILD__}</span>
    </div>
    {/* Boomla, the GPU box upstairs, while it is connected (it posts its
        numbers to nas-tv /peer; owner, 2026-10-25: show <HOST-be641d>'s debug info in the bottom left). */}
    <Show when={v().<HOST-be641d>}>
      {(b) => (
        <div class="statusline peerline" aria-hidden="true">
          <span class="peername"><HOST-be641d></span>
          {/* LABEL: <HOST-be641d>-jobs: only its jobs, running and waiting (owner, 2026-11-17) */}
          <span>{b().running ?? 0} running</span>
          <span>{b().queued ?? 0} queued</span>
          <Show when={(b().temp24 ?? 0) >= 75}><span class={lvl(b().temp24, 75, 85)}>{b().temp24}C held</span></Show>
        </div>
      )}
    </Show>
    </>
  );
}

// THE FRAME CORNER, top right (owner, 2026-10-25: Top-right debug: frame-rate figures (p99 etc.) in fps; stutters shown there too): over the last 600 frames (10 s
// at 60 Hz), frames a second now, the 5% and 1% lows in fps, and how late
// the picture is (sync RMS). A steady 60 reads 60 / 60 / 60.
function FrameCorner() {
  const [s, setS] = createSignal({ fps: 0, p50: 0, p95: 0, p99: 0, max: 0, stutters: 0, sync: null });
  // Sync: the card video's drift when it plays, else the analyser's.
  const t = setInterval(() => {
    const st = syncStats(2000);
    // THE WORST CARD (owner, 2026-10-25: When Chrome is busy it lags components in a way the main-thread fps rating can't see; measure that):
    // the view whose picture is furthest behind the clock over the last 2 s
    // (its image late from homeui), by p99.
    const worst = Object.entries(st).sort((a, b) => b[1].p99 - a[1].p99)[0];
    setS({ fps: meter.fps, ...gapStats(), sync: st.video || st.analyser || null,
           worst: worst ? { name: worst[0], p99: worst[1].p99 } : null });
  }, 1000);
  onCleanup(() => clearInterval(t));
  const lvl = (x, amber, red) => (x >= red ? "bad" : x >= amber ? "warn" : "");
  const toFps = (ms) => (ms > 0 ? Math.min(60, Math.round(1000 / ms)) : "--");
  const lowLvl = (ms) => (ms >= 50 ? "bad" : ms >= 25 ? "warn" : "");   // under 20 / 40 fps
  return (
    <div class="statusline framecorner" aria-hidden="true">
      {/* Frame rate as fps (owner, 2026-10-25: Show p95 and p99 in fps):
          now, and the 5% and 1% lows (the rate the slowest 5% / 1% of frames
          ran at, 1000 / their gap); then how late the picture is. */}
      <span class={s().fps < 50 ? "bad" : s().fps < 58 ? "warn" : ""}>{s().fps} fps</span>
      <span class={lowLvl(s().p95)}>5% low {toFps(s().p95)}</span>
      <span class={lowLvl(s().p99)}>1% low {toFps(s().p99)}</span>
      <Show when={s().sync}><span class={lvl(s().sync.rms, 17, 34)}>late {s().sync.rms} ms</span></Show>
      <Show when={s().worst}><span class={lvl(s().worst.p99, 17, 34)}>worst {s().worst.name} {s().worst.p99} ms</span></Show>
    </div>
  );
}

// A LIVE STREAM PLAYS HERE, in the page (owner, 2026-10-26: Chrome is faster and copes better under load): a full-screen <video> fed by
// hls.js, under the toasts and notices, so they all draw over it as they do
// over home. nas-tv's kept `live` event says what and whether it is hidden
// (Home over it: the picture goes, the sound plays on, the mini bar shows it).
// Its sound leaves Chrome on ALSA "music" (nas-tv-web.service), the same
// level and light tap as the songs.
const log = (line) => fetch("/log", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ line }) }).catch(() => {});
// EVERY PAGE ERROR IS LOGGED (nas-tv log, "phone <IP-bbcf57>:"): home's cards
// vanished after Back from Live's All and nothing said why (2026-10-26).
window.addEventListener("error", (e) => log(`page error: ${e.message} at ${e.filename?.split("/").pop()}:${e.lineno}:${e.colno}`));
window.addEventListener("unhandledrejection", (e) => log(`page rejection: ${e.reason?.stack?.split("\n").slice(0, 2).join(" | ") ?? e.reason}`));
// LABEL: live-bars (owner, 2026-11-28: Clicking the new 3.5 mm live stream channel shows a panel): the
// laptop channel (url teca:laptop) draws this card instead of a video: his lines as whisper hears them and Claude
// Haiku's bar ideas (nas-tv `bars` event, from tools/barassist.py). Both are guesses, so the card says so and the
// ideas sit dimmer (nas-tv CLAUDE.md: a guess shows it).
// LABEL: live-bars-meter: the stream's 100 bands (nas-tv /laptop-bands, from dmx.py's FFT), 15 a second, fetched only
// while the panel shows; one canvas of 100 columns, the loudest band in the accent.
function BarsMeter(props) {
  let canvas;
  const draw = (b) => {
    const g = canvas?.getContext("2d");
    if (!g) return;
    const W = canvas.width, H = canvas.height, w = W / 100;
    g.clearRect(0, 0, W, H);
    if (!b) return;
    g.fillStyle = getComputedStyle(canvas).color;
    for (let i = 0; i < 100; i++) {
      const v = Math.max(0, (b[i] - 64) / 191);   // the quietest quarter is nothing, like the MiniCard's gate
      if (v > 0) g.fillRect(i * w + 1, H * (1 - v), w - 2, H * v);
    }
  };
  const timer = setInterval(async () => {
    if (props.hidden) return;
    try {
      const r = await fetch("/laptop-bands");
      draw(r.status === 200 ? new Uint8Array(await r.arrayBuffer()) : null);
    } catch { draw(null); }
  }, 66);
  onCleanup(() => clearInterval(timer));
  return <canvas class="barsmeter" width="600" height="80" ref={canvas} />;
}

function BarsPanel(props) {
  return (
    <div class="barspanel" classList={{ hidden: !!props.live.hidden }}>
      <div class="barscard">
        <div class="barshead">
          <div class="barstitle">{props.live.title || "3.5mm live stream"}</div>
          <div class="barssub">His lines as whisper hears them (may be off) · ideas by Claude Haiku</div>
          <BarsMeter hidden={!!props.live.hidden} />
        </div>
        <div class="barslist">
          <Show when={props.items.length} fallback={<div class="barsempty">Waiting for his first line: rap into the laptop, or play a track with vocals.</div>}>
            {/* his lines only, so none is pushed out by ideas (owner, 2026-11-28: The display is missing many bars) */}
            <For each={props.items.filter((it) => it.kind === "line").slice(-6)}>{(it) => <div class="barsrow line">{it.text}</div>}</For>
          </Show>
        </div>
        <Show when={props.items.filter((it) => it.kind === "idea").at(-1)} keyed>
          {(it) => <div class="barsrow idea"><span class="barstag">idea</span>{it.text}</div>}
        </Show>
      </div>
    </div>
  );
}

const LIVE_IRIS = { pending: false };   // LABEL: video-iris: set by a starting event, taken by LivePlayer
function LivePlayer(props) {
  let el, hls, fields, deint;   // fields: the deinterlace canvas over the video (LABEL: live-deinterlace)
  // LABEL: live-sync: Chrome draws the picture later than it plays the sound,
  // so the sound goes through a WebAudio delay set from nas-tv (Menu > Song
  // sync > Live sound, live.audio_ms). Made once per element; a new value only
  // moves the delay, it never reloads the stream.
  let actx, delay;
  // LABEL: film-zoom: nas-tv's live.zoom, 0 = the whole picture, 1 = fill the
  // screen (the black bars traded for a crop), like mpv's panscan.
  const [vsize, setVsize] = createSignal(null);
  const zoomScale = () => {
    const z = props.live.zoom || 0, v = vsize();
    if (!z || !v) return 1;
    const W = innerWidth, H = innerHeight, fit = Math.min(W / v.w, H / v.h), fill = Math.max(W / v.w, H / v.h);
    return (fit + z * (fill - fit)) / fit;
  };
  onMount(() => el?.addEventListener("loadedmetadata", () => setVsize({ w: el.videoWidth, h: el.videoHeight })));
  createEffect(() => {
    const ms = props.live.audio_ms ?? 0;
    if (!el) return;
    if (!actx) {
      try {
        actx = new AudioContext({ latencyHint: "playback" });
        delay = actx.createDelay(1.5);
        // LABEL: flat-chain (owner, 2026-11-27: Keep it simple and flat, and no audio chipping): the film plays untouched,
        // only delayed to meet the picture; no lift, no compressor (its 30 dB knee bent every loud line).
        actx.createMediaElementSource(el).connect(delay).connect(actx.destination);
        actx.resume().catch(() => {});
      } catch (e) { log(`live: audio delay unavailable: ${e}`); return; }
    }
    delay.delayTime.value = ms / 1000;
    log(`live: sound held ${ms} ms`);
  });
  onCleanup(() => actx?.close());
  const liveUrl = createMemo(() => props.live.url);
  // LABEL: live-deinterlace: each channel is judged afresh from its pixels.
  createEffect(() => {
    const url = liveUrl();
    deint?.stop();
    deint = el && fields && url && !props.live.film ? deinterlace(el, fields, log) : null;
  });
  createEffect(() => deint?.hide(!!props.live.hidden));
  onCleanup(() => deint?.stop());
  createEffect(() => {
    const url = liveUrl();
    // LABEL: live-reload-once: only a new url restarts the stream. The rest of the live event is read untracked: Home
    // re-sends it with hidden: true, and tracking props.live.start reloaded a film in the page from where it first
    // started (owner, 2026-12-03, The Death of Stalin jumped back 12 minutes).
    untrack(() => startLive(url));
  });
  function startLive(url) {   // hoisted: the effect above may run before this line
    hls?.destroy();
    hls = null;
    if (!el || !url) return;
    el.removeAttribute("crossorigin");   // only homeui's film stream is asked for with CORS
    if (props.live.film) {
      // LABEL: film-page: homeui's browser stream, a fragmented mp4 that
      // starts at live.at; where we are goes back to nas-tv every 10 s.
      // Asked for with CORS (homeui answers Access-Control-Allow-Origin: *):
      // without it Chrome feeds the WebAudio delay/lift silence, and films in
      // the page had no sound (2026-11-10, Tom & Jerry).
      el.crossOrigin = "anonymous";
      el.src = url;
      const hid = props.live.id, at = props.live.start || 0;
      const say = () => fetch("/filmpos", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ hid, pos: at + el.currentTime }) }).catch(() => {});
      const tick = setInterval(say, 10000);
      onCleanup(() => { clearInterval(tick); if (el.currentTime > 1) say(); });
    }
    else if (Hls.isSupported()) {
      // AN ENCRYPTED STREAM (nas-tv docs/encrypted.md): live.drm = {system,
      // license}. homeui's own is ClearKey via /api/license; public test
      // streams bring Widevine with Google's test license server. Chrome's CDM
      // decrypts; the page needs a secure context (nas-tv-web.service flag).
      // hls.js 1.5 has no init data for a ClearKey playlist key, so that
      // request names the KID (keyids).
      const drm = props.live.drm;
      const keyids = (type, data, ctx) => data ? { initDataType: type, initData: data } : { initDataType: "keyids",
        initData: new TextEncoder().encode(JSON.stringify({ kids: [btoa(String.fromCharCode(...ctx.decryptdata.keyId))
          .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")] })) };
      const eme = drm ? { emeEnabled: true, drmSystems: { [drm.system]: {
        licenseUrl: drm.license, ...(drm.system === "org.w3.clearkey" ? { generateRequest: keyids } : {}) } } } : {};
      if (drm) log(`live: ${props.live.id} encrypted, ${drm.system}`);
      hls = new Hls({ lowLatencyMode: false, startLevel: 0, capLevelToPlayerSize: false, ...eme });
      hls.on(Hls.Events.ERROR, (_, d) => {
        log(`live: hls error ${d.type} ${d.details}${d.fatal ? " FATAL" : ""}`);
        if (d.fatal && d.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (d.fatal && d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      });
      // STEREO FIRST: a 5.1 track downmixed to the two speakers loses its
      // centre channel, where the dialogue is (owner, 2026-10-26: Video and audio don't match; I think it's a centre channel issue). Pick the
      // 2-channel track of the default's language when the stream has one.
      hls.once(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        const ts = hls.audioTracks, cur = ts[hls.audioTrack] ?? ts.find((t) => t.default) ?? ts[0];
        const ch = (t) => parseInt(t?.attrs?.CHANNELS || "2", 10);
        if (!cur || ch(cur) <= 2) return;
        const i = ts.findIndex((t) => ch(t) <= 2 && t.lang === cur.lang);
        if (i >= 0) { hls.audioTrack = i; log(`live: ${props.live.id} audio ${ch(cur)} ch -> stereo track ${i} (${ts[i].lang})`); }
      });
      window.__liveHls = hls;   // for tools probing the TV page over CDP
      hls.loadSource(url);
      hls.attachMedia(el);
    } else el.src = url;
    const t0 = performance.now();
    el.addEventListener("waitingforkey", () => log(`live: ${props.live.id} waiting for key`));
    el.addEventListener("playing", () => {
      log(`live: ${props.live.id} playing after ${Math.round(performance.now() - t0)} ms`);
      // LABEL: video-iris: a channel plays inside the page, so nothing else
      // opens teca after the starting iris; without this it sat black until
      // the 12 s fallback (owner, 2026-11-06: The last transition has a lot of black).
      // The video often plays (~90 ms) before the iris out has closed, so
      // wait for its black card, up to 3 s.
      // Only the black a channel start made: a page booting has its own
      // entrance, and opening it early flashed video frames (2026-11-06).
      if (!LIVE_IRIS.pending) return;
      LIVE_IRIS.pending = false;
      const t1 = performance.now();
      const open = () => {
        if (document.getElementById("hellocard")) tecaIris(false);
        else if (performance.now() - t1 < 3000) setTimeout(open, 50);
      };
      open();
    }, { once: true });
    el.play().catch(() => {});
  }
  onCleanup(() => hls?.destroy());
  return <>
    <video class="liveplayer" classList={{ hidden: !!props.live.hidden }} ref={el} autoplay playsinline
           style={{ transform: zoomScale() === 1 ? "" : `scale(${zoomScale()})` }} />
    <canvas class="liveplayer livefields" classList={{ hidden: !!props.live.hidden }} ref={fields} />
  </>;
}

// STATS FOR NERDS (owner, 2026-10-26: In debug mode, a frame drop shows stats-for-nerds info on screen): a solid card, left,
// for TIMEOUT.m after a dropped frame (a gap past DROP_CARD_MS): the drop itself,
// the frame rate and lows, what each renderer cost, how late each synced view
// is, what is playing, the NAS, and where the page is.
function NerdStats(props) {
  const [s, setS] = createSignal(null);
  const [v, setV] = createSignal({});
  let shownFor = 0;
  const t = setInterval(() => {
    const d = meter.drop;
    if (!d || Date.now() - d.at > TIMEOUT.m) return setS(null);
    if (d.n !== shownFor) { shownFor = d.n; fetch("/vitals").then((r) => r.json()).then(setV).catch(() => {}); }
    setS({ d, fps: meter.fps, gaps: gapStats(), draws: drawStats().slice(0, 4), sync: syncStats(2000) });
  }, 250);
  onCleanup(() => clearInterval(t));
  const toFps = (ms) => (ms > 0 ? Math.min(60, Math.round(1000 / ms)) : "--");
  return (
    <Show when={s()}>
      <div class="nerds" aria-hidden="true">
        <div class="nerdhead">Frame drop {s().d.ms} ms{s().d.moving ? ", while moving" : ", still"}, {Math.round((Date.now() - s().d.at) / 1000)} s ago</div>
        <div>Frames {s().fps} fps, 5% low {toFps(s().gaps.p95)}, 1% low {toFps(s().gaps.p99)}, worst {s().gaps.max} ms</div>
        <div>Drops in 10 s {s().gaps.stutters}</div>
        <For each={s().draws}>{(r) => <div>Draw {r.name}: max {r.max} ms, avg {r.avg} ms, {r.calls}x</div>}</For>
        <For each={Object.entries(s().sync)}>{([n, x]) => <div>Late {n}: {x.rms} ms rms, {x.p99} ms p99</div>}</For>
        <div>Playing {props.np?.title ?? "nothing"}{props.video ? ` / video ${props.video}` : ""}</div>
        <Show when={(v().temp24 ?? 0) >= 70}><div>NAS held {v().temp24}C (24 h)</div></Show>   {/* LABEL: temp-sustained */}
        <div>Screen {innerWidth}x{innerHeight} @{devicePixelRatio}x, build {__BUILD__}</div>
        <div>Where {props.where}</div>
      </div>
    </Show>
  );
}

// What the wide card's render job is doing, in words (owner, 2026-10-25: Show whether a job will finish or not).
function cardJobText(j) {
  if (!j) return "Not queued yet";
  if (j.state === "running") return j.detail.match(/\d+%/) ? `Rendering, ${j.detail.match(/\d+%/)[0]}` : "Starting the render";
  if (j.state === "queued" || j.state === "blocked") return j.ahead ? `Queued, ${j.ahead} ahead` : "Queued, next up";
  if (j.state === "failed" || j.state === "dead") return "The render failed";
  return "Almost ready";
}
// Where it renders (owner, 2026-10-25: Show where the job is running): the
// worker's name says the machine; gpu- workers are <HOST-be641d>'s 4060 Ti.
// The last OK on the full-screen hint (nas-tv "screen" event).
const [screenPress, setScreenPress] = createSignal(null);

// A job's bar: filled to its percent while it reports one, else a sliding
// stripe, since the time is unknown (owner, 2026-10-25: For parts with unknown time, use a spinner or a sliding bar).
function Bar(props) {
  const pct = () => (props.job?.state === "running" ? (props.job.detail.match(/(\d+)%/) || [])[1] : null);
  return (
    <div class="wwbar" classList={{ small: !!props.small, sliding: pct() == null && props.job?.state !== "done" }}>
      <div style={pct() != null ? { width: `${pct()}%` } : {}} />
    </div>
  );
}

// The looks menu (the clapboard key; nas-tv looks.py holds it): the woven
// ground behind the song panel, each row showing its own pattern, and the
// debug corners. Up/Down, OK picks (stays open to compare), Back closes.
function LooksMenu(props) {
  return (
    <div class="appmenu looksmenu">
      <div class="menutitle">Looks</div>
      <For each={props.l.items}>
        {(it, i) => (
          <div class="menurow" classList={{ focus: i() === props.l.sel, lit: !!it.on }}>
            <Show when={it.ground} fallback={<Icon name="gear" class="menuicon" />}>
              <span class="lookswatch" style={{ "background-image": it.ground === "plain" ? "none" : `url("img/weave-${it.ground}.png")` }} />
            </Show>
            <span class="menuname">{it.title}</span>
            <Show when={it.on && it.ground}><span class="menuhere">on</span></Show>
          </div>
        )}
      </For>
    </div>
  );
}

function Neighbour(props) {
  return (
    <div class="nb" classList={{ none: !props.n, focus: !!props.focus }}>
      <Show when={props.n?.art} fallback={<div class="nbart">{props.icon && <Icon name={props.icon} />}</div>}><img class="nbart" src={props.n.art} alt="" /></Show>
      <div class="nbtext">
        <div class="nblabel">{props.label}</div>
        <div class="nbtitle">{props.n?.title || " "}</div>
        <div class="nbcap">{props.n?.artist || " "}</div>
      </div>
    </div>
  );
}

// THE SYNC CHECK (owner, 2026-10-25: A steady blink that stops when the audio clicks): nas-tv plays a click every half second;
// this flashes on each one, held back by the av-delay. Keys 1-4 move the
// delay until flash and click land together; Back ends it. The flash is
// drawn from the clock every frame, never from an event.
function SyncCheck(props) {
  // The Sync test song plays behind this card (nas-tv sync_set): each click
  // is a stripe across the analyser and waterfall, drawn the way music is.
  return (
    <div class="synccheck">
      <div class="synccard">
        <div class="synctitle">Sync</div>
        <div class="syncdelay">{Math.round(props.s.delay * 1000)} ms</div>
        <div class="synchelp">Each click should land with its stripe.</div>
        <div class="synckeys"><span>PgUp  +10 ms</span><span>PgDn  -10 ms</span></div>
        <div class="synchelp">Back: done, your song comes back</div>
      </div>
    </div>
  );
}

// Who wrote the words down: LRCLIB (people, synced), whisper (teca's own,
// heard from the vocals stem), or a person's pick.
function lyricSource(src) {
  if (!src) return "";
  if (src.startsWith("lrclib")) return "LRCLIB";
  if (src.startsWith("whisper")) return "";   // ours: no credit line (owner, 2026-11-19: Don't show an attribute when it's our own)
  if (src === "person") return "picked by hand";
  if (src.startsWith("web:")) return src.slice(4);   // an Arabic lyrics site: its name, not homeui's source key
  return src;
}

// The song's lines, the lit one a third of the way down (transform-only
// scroll), or teca's note when there are none. The lyrics card and the
// lyrics face (a phone's panel can still ask for it) both draw it.
function LyricLines(props) {
  let list;
  createEffect(() => {
    const i = props.current();
    if (!list) return;
    const el = list.children[Math.max(0, i)];
    if (!el || !list.parentElement) return;   // detached (the page going away mid-deploy)
    markMoving(600);
    list.style.transform = `translateY(${list.parentElement.clientHeight * 0.38 - el.offsetTop - el.offsetHeight / 2}px)`;
  });
  return (
    <div class="plyrics">
      <Show when={(props.lines || []).length} fallback={
        <div class="pnone">
          <Icon name={props.state === "instrumental" ? "pianoKeys" : "textTSlash"} />
          <span>{props.state === "instrumental" ? "Instrumental" : "No lyrics for this song"}</span>
        </div>
      }>
        <div class="plines" ref={list}>
          <For each={props.lines}>{(l, i) => (
            <div class={`pline ${i() === props.current() ? "lit" : i() < props.current() ? "past" : ""}`}>{l.text}
              {/* LABEL: lyrics-english: a non-English line's English under it (homeui lyrics/translation) */}
              <Show when={l.en}><div class="pen">{l.en}</div></Show></div>
          )}</For>
        </div>
      </Show>
    </div>
  );
}

const LEFT_CARDS = 2;   // the queue (-2) and lyrics (-1) cards, left of the cover
const LEFT_PEEK = 48;   // px of the lyrics card left showing beside the cover

// LABEL: song-mv. THE COVER MOVES (owner, 2026-11-02: Show music videos and visualizer videos instead of the thumbnail; the thumbnail only for the first 5 s, then artwork again at the end): homeui's music video (or visualizer) for the song,
// silent, over the cover art, held on the song clock (video time = song time +
// offset, re-seeked when it drifts past 0.2 s). The art shows the first 5 s
// (longer if the video is still loading) and the last 8 s, the video fades
// in between; a song with no video keeps its art.
const MV_IN_S = 5, MV_OUT_S = 8, MV_DRIFT_S = 0.2;
const mvSeen = new Map();   // hid -> {info|null, at}: the hero remounts often; ask homeui once a song (none: again after 10 min)
function HeroVideo(props) {
  const [info, setInfo] = createSignal(null);
  const [ready, setReady] = createSignal(false);
  let v, asked = "";
  createEffect(() => {
    const hid = props.hid;
    if (!hid || hid === asked) return;
    asked = hid; setInfo(null); setReady(false);
    let tries = 0;
    const seen = mvSeen.get(hid);
    if (seen && (seen.info || Date.now() - seen.at < 600000)) { setInfo(seen.info); return; }
    const ask = () => panelCalm().then(() => fetch(`/mv_info?hid=${encodeURIComponent(hid)}`)).then((r) => r.json()).then((j) => {   // LABEL: panel-calm
      if (asked !== hid) return;
      if (j.src || j.error === "none") mvSeen.set(hid, { info: j.src ? j : null, at: Date.now() });
      if (j.src) setInfo(j);
      else if (j.error === "pending" && ++tries < 20) setTimeout(ask, 15000);   // the worker is on it
    }).catch(() => {});
    ask();
  });
  const show = () => {
    const i = info(), t = props.now(), d = props.dur();
    if (!i || !ready()) return false;
    const vt = t + (i.offset || 0);
    return t >= MV_IN_S && (!d || t <= d - MV_OUT_S) && vt >= 0 && vt <= (i.duration || 0) - 0.3;
  };
  createEffect(() => {
    const i = info(), t = props.now();
    if (!v || !i || !ready()) return;
    const vt = t + (i.offset || 0);
    if (props.paused()) { if (!v.paused) v.pause(); }
    else if (v.paused && vt >= 0) v.play().catch(() => {});
    if (vt >= 0 && Math.abs(v.currentTime - vt) > MV_DRIFT_S) v.currentTime = vt;
    // LABEL: mv-wide (owner, 2026-11-07: Expanded artwork: the video fills its full aspect ratio; the bar sits at the bottom of the frame and shows for the first and last 10 s): inside the card (OK)
    // a playing video grows to its own shape across the card, the title and
    // caption step aside (they show while the art does, the song's ends), and
    // the bar sits on the frame's bottom edge. Elsewhere it lies exactly over
    // the cover, whatever shape the hero has (strip).
    const a = props.art?.(), card = props.card?.(), bar = props.scrub?.();
    const wide = !!(props.inside && show() && card && v.videoWidth);
    card?.classList.toggle("mvwide", wide);
    if (wide) {
      const P = 32, cw = card.clientWidth, ch = card.clientHeight;
      let w = cw - 2 * P, h = w * v.videoHeight / v.videoWidth;
      if (h > ch - 2 * P) { h = ch - 2 * P; w = h * v.videoWidth / v.videoHeight; }
      const l = (cw - w) / 2, tp = (ch - h) / 2;
      Object.assign(v.style, { left: `${l}px`, top: `${tp}px`, width: `${w}px`, height: `${h}px`, borderRadius: "18px" });
      if (bar) Object.assign(bar.style, { position: "absolute", left: `${l + 24}px`, width: `${w - 48}px`, top: `${tp + h - bar.offsetHeight - 16}px`, zIndex: 2 });
    } else {
      if (a) Object.assign(v.style, { left: `${a.offsetLeft}px`, top: `${a.offsetTop}px`, width: `${a.offsetWidth}px`,
                                      height: `${a.offsetHeight}px`, borderRadius: getComputedStyle(a).borderRadius });
      if (bar && bar.style.position) bar.removeAttribute("style");
    }
  });
  return (
    <Show when={info()}>
      <video class="partvideo" ref={v} src={info().src} muted playsinline preload="auto"
             classList={{ on: show() }} on:canplay={() => setReady(true)} on:error={() => setInfo(null)} />
    </Show>
  );
}

function HeroTitle(props) {
  let element, inner;
  const [lines, setLines] = createSignal([]), [size, setSize] = createSignal(54);
  // TYPE THAT FILLS ITS SPACE, LINES THAT DO NOT CHANGE FOR IT (owner,
  // 2026-10-31: the title text in the music hero card fills the space (dynamic text size), without adding lines). The number of lines is what the title
  // needs at the normal size (NORMAL px, at most 3); that split is then set
  // as big as the box allows, as wide as the box and as tall as the room
  // under the square cover (flex: 1 1 0, so the box does not depend on its
  // own text), up to FILL_MAX px. Entered (the calm hero) keeps 3 balanced
  // lines at 75.6 px as before.
  const NORMAL = 54, FILL_MAX = 132;
  const measure = () => {
    // Hidden (the warm panel asleep, a restarted page still building it): its height reads 0, which fitted the
    // title by width alone, too big over the cover for a moment (2026-11-19). The ResizeObserver measures it shown.
    if (!element || !element.offsetParent) return;
    const base = props.inside ? 75.6 : NORMAL;
    const context = document.createElement("canvas").getContext("2d");
    context.font = `800 ${base}px ${getComputedStyle(element).fontFamily}`;
    const wide = (s) => context.measureText(s).width;
    const width = Math.max(1, element.clientWidth);
    const height = element.clientHeight > 0 ? element.clientHeight : Infinity;
    const fitOf = (r) => props.inside ? Math.min(base, base * width / Math.max(1, ...r.map(wide)))
      : Math.min(FILL_MAX, base * width / Math.max(1, ...r.map(wide)), height / (r.length * 1.1));
    let rows = null;
    if (props.inside) rows = titleLines(props.title, wide, 3);
    else if (height === Infinity) for (const n of [1, 2, 3]) {
      rows = titleLines(props.title, wide, n);
      if (!rows.length || Math.max(...rows.map(wide)) <= width) break;   // fits at the normal size: that many lines
    }
    else {
      // LABEL: hero-title-fit (owner, 2026-11-08, a screenshot): in a short box
      // (a two-line Next under it) three lines came out at 22 px where two
      // gave 33. The split with the biggest type wins; fewer lines keep it
      // unless one more line is 10% bigger, so no line is added for nothing.
      let best = 0;
      for (const n of [1, 2, 3]) {
        const r = titleLines(props.title, wide, n);
        if (r.length < n && n > 1) break;
        const f = fitOf(r);
        if (!rows || f > best * 1.1) { rows = r; best = f; }
      }
    }
    if (!rows?.length) return;
    let fit = fitOf(rows);
    const old = size(), same = untrack(lines).join("|") === rows.join("|");
    setLines(rows);
    setSize(fit);
    // LABEL: title-true-width: the canvas measured at one size and scaled up, but laid out Chrome rounds each letter to
    // a whole pixel, up to 8 px wider over a line ("Shoreline Mafia", 568 px in 560, 2026-11-19). The page's width wins.
    const real = Math.max(0, ...[...(inner?.children || [])].map((s) => s.scrollWidth));
    if (real > width) { fit *= width / real; setSize(fit); }
    // SMOOTH WHEN THE ROOM CHANGES (owner, 2026-10-31: When prev/next disappear, the title transitions smoothly): the new
    // size is laid out once, and the lines are scaled from the old size to
    // it by the compositor, with the footer's own move (450 ms, same curve).
    if (inner && old > 0 && Math.abs(old - fit) > 0.5 && same)
      inner.animate([{ transform: `scale(${old / fit})` }, { transform: "scale(1)" }], { duration: 450, easing: "cubic-bezier(.22,.68,0,1)" });
  };
  createEffect(() => { props.title; props.inside; queueMicrotask(measure); });
  onMount(() => {
    const observer = new ResizeObserver(measure); observer.observe(element);
    document.fonts.ready.then(measure);
    onCleanup(() => observer.disconnect());
  });
  return <div class="ptitle balanced-title" ref={element} style={{ "font-size": `${size()}px` }} aria-label={props.title}>
    <div class="tlines" ref={inner}><For each={lines()}>{(line) => <span>{line}</span>}</For></div>
  </div>;
}

function SpeakerPixels(props) {
  let canvas, generation = 0, painted = 0, disposed = false;
  createEffect(() => {
    const frame = props.frame;
    if (!frame || !canvas) return;
    const mine = ++generation;
    const image = new Image();
    image.onload = () => {
      if (disposed || mine <= painted || !canvas) return;
      painted = mine;
      const g = canvas.getContext("2d");
      g.drawImage(canvas, 0, 320, 1768, 567, 0, 321, 1768, 567);
      g.drawImage(image, 0, 320, 1768, 1, 0, 320, 1768, 1);
      g.drawImage(image, 0, 0, 1768, 320, 0, 0, 1768, 320);
    };
    image.src = "data:image/png;base64," + frame;
  });
  onCleanup(() => { disposed = true; });
  return <canvas class="speaker-pixels" ref={canvas} width="1768" height="888" aria-label="Post-processing analyser and spectrogram" />;
}

// eslint-disable-next-line no-unused-vars -- hidden on purpose, kept (nas-tv docs/remote.md: speaker-cards)
function AudioHandoff(props) {
  const a = () => props.audio || {};
  const [frames, setFrames] = createSignal({});
  let pending = {}, timer, sending = false;
  const flush = async () => {
    if (sending || !Object.keys(pending).length) return;
    const set = pending; pending = {}; sending = true;
    try { await fetch("/audio-setup", { method: "POST", body: JSON.stringify({ set }) }); }
    catch (e) { console.error("speaker controls", e); }
    finally { sending = false; if (Object.keys(pending).length) flush(); }
  };
  const change = (key, value) => {
    pending[key] = value;
    clearTimeout(timer); timer = setTimeout(flush, 80);
  };
  createEffect(() => {
    if (!props.active) return;
    const stream = new EventSource("/audio-visuals");
    stream.onmessage = (e) => { try { setFrames(JSON.parse(e.data)); } catch (error) { console.error("speaker pixels", error); } };
    onCleanup(() => stream.close());
  });
  onCleanup(() => clearTimeout(timer));
  const choose = (sel, apply = false) => fetch("/audio-setup", { method: "POST", body: JSON.stringify({ sel, apply }) });
  const focused = (sel) => !!a().editing && a().sel === sel;
  const slider = (sel, label, value, min, max, step, unit, update) =>
    <div class="speaker-control audio-choice" classList={{ focus: focused(sel) }} data-owner="/audio-setup" data-sel={sel}
      onClick={(e) => { e.stopPropagation(); choose(sel); }}>
      <label><span>{label}</span><strong>{value}{unit}</strong></label>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value}
        disabled={!a().ready} onInput={(e) => update(Number(e.currentTarget.value))}
        onChange={flush} />
    </div>;
  const button = (sel, label, on) =>
    <button class="speaker-toggle audio-choice" classList={{ focus: focused(sel), on }} data-owner="/audio-setup" data-sel={sel}
      disabled={!a().ready} onClick={(e) => { e.stopPropagation(); choose(sel, true); }}><span>{label}</span><strong>{on ? "On" : "Off"}</strong></button>;
  const xAt = (hz) => Math.log1p(hz / 20) / Math.log1p(1000) * 1768;
  const curveY = (hz) => {
    const points = (a().curves?.[a().side ? 1 : 0] || "").split(" ").filter(Boolean).map(p => p.split(",").map(Number));
    const x = xAt(hz);
    if (!points.length) return 280;
    const hi = points.findIndex(p => p[0] >= x);
    if (hi <= 0) return points[Math.max(0,hi)][1];
    const l = points[hi-1], r = points[hi];
    return l[1] + (r[1]-l[1]) * (x-l[0]) / (r[0]-l[0]);
  };
  const drag = (event, band) => {
    event.preventDefault(); event.stopPropagation();
    const node = event.currentTarget; node.setPointerCapture(event.pointerId);
    const startY = event.clientY, startGain = band < 0 ? 0 : (a().eq?.[band] || 0);
    const move = (e) => {
      const bounds = node.ownerSVGElement.getBoundingClientRect();
      if (band === -1) {
        const ratio = Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width));
        change((a().side ? "sub" : "main") + "_hz", Math.max(40, Math.min(250, Math.round(20 * Math.expm1(ratio * Math.log1p(1000))))));
      } else {
        const eq = [...(pending.eq || a().eq || [0,0,0,0,0])];
        eq[band] = Math.max(-12, Math.min(6, Math.round((startGain + (startY - e.clientY) * 72 / bounds.height) * 2) / 2)); change("eq", eq);
      }
    };
    node.onpointermove = move; node.onpointerup = node.onpointercancel = () => { node.onpointermove = null; flush(); };
  };
  return <><div class="speaker-device-stack"><For each={["main", "sub"]}>{(side, index) => {
    const sub = side === "sub", base = sub ? 3 : 0;
    return <Show when={(a().side || 0) === index()}><div class="cardshadow audio-placeholder" classList={{ focus: props.active && !a().editing && (a().side || 0) === index() }}
      role="group" aria-label={sub ? "Athena sub" : "Motion+"}>
      <div class="pcard speaker-card" classList={{ sub }}>
        <header><strong>{sub ? "Sub" : "Speaker"}</strong><span>{!a().ready ? "Connecting" : ""}</span></header>

        <div class="speaker-controls">
          {slider(base, sub ? "Low-pass" : "High-pass", a()[side + "_hz"] ?? 120, 40, 250, 1, " Hz", (v) => change(side + "_hz", v))}
          <Show when={!sub}><button class="speaker-toggle audio-choice" classList={{ focus: focused(12) }} data-owner="/audio-setup" data-sel="12"
            disabled={!a().ready} onClick={(e) => { e.stopPropagation(); choose(12, true); }}><span>Handoff slope</span><strong>{(a().order || 8) * 6} dB/oct</strong></button></Show>
          {slider(base + 1, "Volume", a()[side + "_db"] ?? 0, -24, 0, 1, " dB", (v) => change(side + "_db", v))}
          {button(base + 2, "Crossover bypass", !!a()[side + "_bypass"])}
          <Show when={sub}>
            <div class="speaker-eq-title">Bass EQ</div>
            <For each={[40, 63, 80, 100, 125]}>{(hz, i) =>
              slider(6 + i(), hz + " Hz", a().eq?.[i()] ?? 0, -12, 6, .5, " dB", (v) => {
                const eq = [...(pending.eq || a().eq || [0, 0, 0, 0, 0])]; eq[i()] = v; change("eq", eq);
              })
            }</For>
            {button(11, "EQ bypass", !!a().eq_bypass)}
          </Show>
          <div class="speaker-error">{a().error ? "Could not apply setting" : ""}</div>
        </div>
      </div>
    </div></Show>;
  }}</For></div><div class="cardshadow speaker-graph-card"><div class="pcard speaker-graph">
    <header><button onClick={() => choose(0)} classList={{ on: !a().side }}><img class="device-photo" src="/img/speaker-photo.jpg" alt="" />Speaker</button><button onClick={() => choose(3)} classList={{ on: !!a().side }}><img class="device-photo" src="/img/sub-photo.jpg" alt="" />Sub</button></header>
    <SpeakerPixels frame={frames().overlay} />
    <svg class="speaker-response" viewBox="0 0 1768 320"><For each={a().curves || []}>{(points, i) => <polyline points={points} fill="none" stroke={i() ? "#ffd23f" : "#29b8a8"} stroke-width="3" />}</For><circle class="eq-handle cutoff-handle" cx={xAt(a()[a().side ? "sub_hz" : "main_hz"] || 120)} cy={curveY(a()[a().side ? "sub_hz" : "main_hz"] || 120)} r="13" onPointerDown={(e) => drag(e, -1)} /><Show when={a().side}><For each={[40,63,80,100,125]}>{(hz,i) => <circle class="eq-handle" cx={xAt(hz)} cy={curveY(hz)} r="11" onPointerDown={(e) => drag(e,i())} />}</For></Show></svg>
  </div></div></>;
}

// LABEL: song-panel. The music panel: a row of cards (queue, lyrics, cover,
// stereo timeline, frequency, facts, lights), Left/Right along it.
function Panel(props) {
  const p = () => props.panel;
  const [now, setNow] = createSignal(0);
  let heroArt, heroScrub;   // LABEL: song-mv: the cover the music video lies over
  const clock = () => {
    const np = props.np;
    if (np && np.hid === p().hid && np.started) {
      // Held back by nas-tv's `delay`: the sound reaches the speakers that
      // long after the player starts (nas-tv av_delay, tuned by eye).
      const d = p().delay || 0;
      return np.paused ? np.position : Math.max(0, (Date.now() / 1000 - np.started - d) * (np.rate ?? 1));  // the song clock runs at the tempo (knob 8)
    }
    return p().pos + Math.max(0, Date.now() / 1000 - p().at) * p().rate;
  };
  const timer = setInterval(() => setNow(clock()), 250);
  // Where the clock is, how fast it runs, how long the song is: one value
  // that changes only on play, pause, seek or a new song (the playhead's
  // animation restarts from it), never on the tick.
  const head = createMemo(() => {
    const np = props.np, live = np && np.hid === p().hid && np.started;
    const rate = live ? (np.paused ? 0 : np.rate ?? 1) : p().rate;
    return { at: clock(), rate, dur: p().duration || 0,
             key: (live ? `${np.started}|${np.paused}|${np.rate}` : `${p().pos}|${p().at}|${p().rate}`) + `|${p().delay}` };
  }, undefined, { equals: (a, b) => a.key === b.key && a.dur === b.dur });
  onCleanup(() => clearInterval(timer));
  const dur = () => p().duration || 0;
  // The lit line: the last one that has started (teca's Lyrics.current). A memo (LABEL: panel-tick-quiet): it
  // changes when the lit line does, not on every 250 ms tick, so the lines' classes are not rewritten 4x a second.
  const current = createMemo(() => {
    const ls = p().lines || [], t = now();
    let at = -1;
    for (let i = 0; i < ls.length && ls[i].t <= t; i++) at = i;
    return at;
  });
  // THE COVER SLIDES TO MAKE ROOM (owner, 2026-10-18: Animate the artwork moving on the TV when lyrics appear): switching face re-centres the flex row in
  // one frame, so the cover is moved back to where it was and eased home.
  // LABEL: hero-slide. ONLY A FACE CHANGE SLIDES IT (2026-11-03, found with
  // tools/framelog.mjs after many guesses: "the artwork song card still
  // shifting when exiting song panel"): this ran on every panel update and
  // measured the card on screen, so the strip's own placement (0 -> 1240 px,
  // and again on each reopen) read as a move and the card slid in from the
  // right. Now it slides only when the face really changed, measured inside
  // its row (offsetLeft), where the strip's offset never shows.
  let side, lastLeft = null, lastFace = null;
  createEffect(() => {
    const face = p().face;
    if (!side) return;
    const left = side.offsetLeft;
    const changed = lastFace !== null && face !== lastFace;
    lastFace = face;
    if (changed && lastLeft !== null && Math.abs(lastLeft - left) > 1) {
      markMoving(600);
      side.animate([{ transform: `translateX(${lastLeft - left}px)` }, { transform: "none" }],
                   { duration: 550, easing: "cubic-bezier(.22, 1.04, .36, 1)" });
    }
    lastLeft = left;
  });
  // Lazy scroll: the strip moves only when the picked card would be cut off,
  // and only as far as it takes to show it (owner, 2026-10-25: Scroll only when the user needs to see the new card).
  let track, morph;
  const [shift, setShift] = createSignal(0);
  let placed = false;   // the strip has been put in place once (no slide on mount)
  log(`panel mounted (${props.panel?.hid})`);
  // The safety net for .panel:not([data-shown]): seen after 600 ms even if no iris ran.
  const shownNet = setTimeout(() => { const el = document.querySelector(".panel"); if (el && !el.dataset.shown) el.dataset.shown = "1"; }, 600);
  onCleanup(() => clearTimeout(shownNet));
  onCleanup(() => log(`panel unmounted (${props.panel?.hid})`));
  // Entering a card (OK) or leaving it (Back), as one move (owner,
  // 2026-10-25: the mask fades the card to teal; the layout underneath switches and transforms to the new width; other cards fade away; the mask unfades with the new shape): mask in 80 ms while the others fade, then the
  // layout switches and the card morphs from its old box (180 ms; owner:
  // make it much faster, the mask the card's own colour, not teal), then the
  // mask fades out. lay() is the layout actually shown; p().inside the goal.
  const [lay, setLay] = createSignal(!!untrack(() => p().inside));
  const [masking, setMasking] = createSignal(false);
  // The cards' CONTENT follows settled(), which changes only after the move
  // (the card is hidden during it): building a video or new canvases in the
  // middle of the 180 ms move stalled its frames (2026-10-25, "there is jank").
  const [settled, setSettled] = createSignal(untrack(lay));
  let morphTimers = [];
  const [go, setGo] = createSignal(0);   // re-runs the move once a strip slide has landed
  createEffect(() => {
    go();
    // The Lights card opens full screen its own way (LightsFull), not by
    // the strip's width morph.
    const want = !!p().inside && (props.selectedCard ?? 0) !== 5;
    if (want === untrack(lay)) return;
    morphTimers.forEach(clearTimeout);
    // A strip slide still running (Right then Left, then OK at once) would
    // be cut short by the mask and the card jumped sideways (owner,
    // 2026-10-25: the hero card does jerky horizontal jumps): let it land first.
    const sliding = track ? track.getAnimations().filter((x) => x.playState === "running") : [];
    if (sliding.length) {
      Promise.all(sliding.map((x) => x.finished.catch(() => {}))).then(() => { if (!!p().inside === want) setGo((n) => n + 1); });
      return;
    }
    markMoving(500);
    setMasking(true);
    // TRANSFORM ONLY (ui.md "motion is perfect"): the card is hidden and a
    // stand-in in its colour moves instead: two ends with the rounded
    // corners that only slide, and a flat middle that only stretches
    // sideways (a plain colour stretches pixel-perfectly). Card heights never
    // change (952 px), only widths. The real card reappears settled.
    morphTimers = [setTimeout(() => {
      const el = track && track.querySelector(".songcard.focus");
      const a = el && el.getBoundingClientRect();
      setLay(want);
      if (el && morph) {
        const b = el.getBoundingClientRect();
        const R = parseFloat(getComputedStyle(el.firstElementChild || el).borderTopLeftRadius) || 28;
        const ease = { duration: 180, easing: "cubic-bezier(.22, 1.04, .36, 1)", fill: "both" };
        const [left, mid, right] = morph.children;
        Object.assign(morph.style, { display: "block", top: `${b.top}px`, height: `${b.height}px` });
        Object.assign(left.style, { left: `${b.left}px`, width: `${R}px` });
        Object.assign(right.style, { left: `${b.right - R}px`, width: `${R}px` });
        Object.assign(mid.style, { left: `${b.left + R}px`, width: `${b.width - 2 * R}px` });
        el.classList.add("morphhide");
        left.animate([{ transform: `translateX(${a.left - b.left}px)` }, { transform: "none" }], ease);
        right.animate([{ transform: `translateX(${a.right - b.right}px)` }, { transform: "none" }], ease);
        mid.animate([{ transform: `translateX(${a.left - b.left}px) scaleX(${(a.width - 2 * R) / (b.width - 2 * R)})` },
                     { transform: "none" }], ease);
        morphTimers.push(setTimeout(() => {
          setSettled(want);
          // Hold the card-colour cover until the contents have painted, then
          // CSS fades it off (owner, 2026-10-25: Keep the minimum render time, but cap the maximum): images decoded, a
          // video's first frame, two refreshes; never longer than 1.5 s.
          el.classList.add("hold");
          const wait = [...el.querySelectorAll("img")].map((im) => im.decode?.().catch(() => {}))
            .concat([...el.querySelectorAll("video")].map((v) => v.readyState >= 2 ? null
              : new Promise((ok) => v.addEventListener("loadeddata", ok, { once: true }))));
          Promise.race([Promise.all(wait), new Promise((ok) => setTimeout(ok, TIMEOUT.s))])
            .then(() => requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("hold"))));
          el.classList.remove("morphhide");
          morph.style.display = "none";
          for (const c of morph.children) c.getAnimations().forEach((x) => x.cancel());
        }, 190));
      }
      else setSettled(want);
    }, 80), setTimeout(() => setMasking(false), 290)];
  });
  onCleanup(() => morphTimers.forEach(clearTimeout));
  // LABEL: idle-centre. 2 s after the idle fade, the cards whole on screen slide to the centre (owner, 2026-11-22:
  // after everything has settled by 2 seconds, centre whatever is left on screen); a key stops
  // the strip where it is and carries on from there ("any key just stops movement and continues from there").
  let centreTimer;
  const centreShown = () => {
    if (!track || !document.documentElement.classList.contains("idle")) return;
    const shown = [...track.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width && r.left >= 0 && r.right <= innerWidth);
    const d = shown.length ? innerWidth / 2 - (shown[0].left + shown.at(-1).right) / 2 : 0;
    log(`panel idle-centre: ${shown.length} cards ${Math.round(shown[0]?.left)}-${Math.round(shown.at(-1)?.right)}, slide ${Math.round(d)}`);
    if (d) setShift((x) => x - d);
  };
  const settle = () => { clearTimeout(centreTimer); centreTimer = setTimeout(centreShown, 2000); };
  const stop = () => {
    clearTimeout(centreTimer);
    const at = track ? -new DOMMatrix(getComputedStyle(track).transform).m41 : 0;
    if (!track || Math.abs(at - untrack(shift)) < 1) return;   // at rest: nothing to stop, the key's slide animates as usual
    track.style.transition = "none";
    setShift(at);
    requestAnimationFrame(() => requestAnimationFrame(() => { track.style.transition = ""; }));
  };
  window.addEventListener("teca-idle", settle);
  window.addEventListener("teca-wake", stop);
  onCleanup(() => { clearTimeout(centreTimer); window.removeEventListener("teca-idle", settle); window.removeEventListener("teca-wake", stop); });
  createEffect(() => {
    const i = props.selectedCard ?? 0;
    if (p().face !== "cover" || lay() || !track) return setShift(0);
    const cards = track.querySelectorAll(".songcard"), el = cards[i + LEFT_CARDS];
    if (!el) return;
    const t = track.getBoundingClientRect(), r = el.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(track.closest(".panel")).paddingLeft) || 76;
    const view = window.innerWidth - 2 * pad;
    const left = r.left - t.left, right = left + r.width;
    // The cards left of the cover stay off screen until one is highlighted,
    // all but their edge (owner, 2026-10-25: Keep everything at the same default look., then "i want the edges of left carss to be visible").
    const cover = cards[LEFT_CARDS].getBoundingClientRect().left - t.left - LEFT_PEEK;
    let x = untrack(shift);
    // FIRST PLACEMENT JUMPS (owner, 2026-10-31: On the music main card, the hero card jerks (it disappears and slides in from the right); fix it): a new panel (opened, or rebuilt after a page
    // reload such as a deploy) started at 0 and slid 450 ms to the cover.
    // The first move is made with the transition off; later ones animate.
    if (!placed) {
      placed = true;
      track.style.transition = "none";
      requestAnimationFrame(() => requestAnimationFrame(() => { track.style.transition = ""; }));
    }
    // Every strip move is logged with what it saw (owner, 2026-10-31: the
    // idle slide it should be detectable in logs).
    const was = x, why = (to, r) => { if (Math.abs(to - was) > 1) log(`panel strip ${Math.round(was)} -> ${Math.round(to)} (${r}; card ${i}, cover at ${Math.round(cover)}, card left ${Math.round(left)} w ${Math.round(r && el.getBoundingClientRect().width)}, placed ${placed})`); };
    if (i >= 0 && x < cover) { why(cover, "cover"); x = cover; setShift(cover); }
    // The strip starts one margin (pad) in from the screen's left, so the
    // card's right edge lands one margin short of the screen's right with
    // 2 * pad (the far-right card touched the TV edge, owner 2026-10-26).
    if (right - x > view) { why(right - view, "right edge"); setShift(right - view); }
    else if (left - x < 0) { why(left, "left edge"); setShift(left); }
    if (document.documentElement.classList.contains("idle")) settle();   // a new song while idle: settle, centre again
  });
  // LABEL: kick-bump (owner, 2026-11-09: On kit kicks, the cards can move.,
  // then "more fluid and natural, each card gets its own kick not all in sync
  // and they can interact with each other, also shake the background maybe on
  // lower deeper kicks, background/cards move based on their size and
  // frequency"). Each card is a mass on a spring: its mass is its width (the
  // cover and the 812 px cards are heavy and slow, L/R is light and quick),
  // neighbours are joined by a soft spring so motion passes between them, and
  // a kick reaches each card later the further it sits from the analyser
  // (35 ms a card), so it ripples out. Deep kicks (most energy under 60 Hz)
  // also shake the panel's background. One step a display frame; animates
  // the `translate` property, never the strip's own transform.
  const phys = { y: [], v: [], due: [], bg: { x: 0, y: 0, vx: 0, vy: 0 }, raf: 0 };
  const physStep = () => {
    phys.raf = 0;
    const panelEl = track && track.closest(".panel");
    if (!track || !panelEl) return;
    const cards = [...track.querySelectorAll(".songcard")], n = cards.length, now = performance.now(), dt = 1 / 60;
    let moving = false;
    // Every card's state first: reading a neighbour not yet set gave NaN and no card moved.
    for (let i = 0; i < n; i++) { if (!Number.isFinite(phys.y[i])) phys.y[i] = 0; if (!Number.isFinite(phys.v[i])) phys.v[i] = 0; }
    for (let i = 0; i < n; i++) {
      const w = cards[i].offsetWidth || 400, m = w / 400, k = 260 / Math.sqrt(m), c = 2 * 0.22 * Math.sqrt(k * m);
      phys.y[i] ??= 0; phys.v[i] ??= 0;
      for (const d of phys.due) if (d.i === i && !d.done && now >= d.at) { phys.v[i] += d.imp / m; d.done = true; }
      const left = i > 0 ? phys.y[i - 1] - phys.y[i] : 0, right = i < n - 1 ? phys.y[i + 1] - phys.y[i] : 0;
      const a = (-k * phys.y[i] - c * phys.v[i] + 90 * (left + right)) / m;
      phys.v[i] += a * dt; phys.y[i] += phys.v[i] * dt;
      if (Math.abs(phys.y[i]) > 0.05 || Math.abs(phys.v[i]) > 0.5) moving = true;
      cards[i].style.translate = `0 ${phys.y[i].toFixed(2)}px`;
    }
    phys.due = phys.due.filter((d) => !d.done);
    const b = phys.bg;   // the background: a heavier, slower spring in two directions
    b.vx += (-120 * b.x - 6 * b.vx) * dt; b.vy += (-120 * b.y - 6 * b.vy) * dt;
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (Math.abs(b.x) + Math.abs(b.y) > 0.05 || Math.abs(b.vx) + Math.abs(b.vy) > 0.5) moving = true;
    panelEl.style.backgroundSize = "calc(100% + 32px) calc(100% + 32px)";
    panelEl.style.backgroundPosition = `calc(50% + ${b.x.toFixed(1)}px) calc(50% + ${b.y.toFixed(1)}px)`;
    if (moving || phys.due.length) phys.raf = requestAnimationFrame(physStep);
  };
  const onKick = (e) => {
    // Only in Chaos mode (owner, 2026-11-09: Those are fine; show them only in Chaos mode).
    if (!chaosOn() || !track || lay() || p().face !== "cover") return;
    const { strike = 0.5, depth = 0 } = e.detail || {};
    const cards = [...track.querySelectorAll(".songcard")], src = 3 + LEFT_CARDS, now = performance.now();
    cards.forEach((_, i) => phys.due.push({ i, at: now + Math.abs(i - src) * 35, imp: 260 * (0.4 + 0.6 * strike) * (0.85 + 0.3 * Math.random()) }));
    if (depth > 0.35) {
      const ang = Math.random() * Math.PI * 2, kick = 160 * depth * strike;
      phys.bg.vx += Math.cos(ang) * kick; phys.bg.vy += Math.sin(ang) * kick;
    }
    if (!phys.raf) phys.raf = requestAnimationFrame(physStep);
  };
  window.addEventListener("teca-kick", onKick);
  onCleanup(() => { window.removeEventListener("teca-kick", onKick); cancelAnimationFrame(phys.raf); });
  const lightsWant = () => !!p().inside && (props.selectedCard ?? 0) === 5;
  const [lightsShown, setLightsShown] = createSignal(untrack(lightsWant));
  createEffect(() => { if (lightsWant()) setLightsShown(true); });
  return (
    <div class={`panel ${p().face}`} classList={{ inside: lay(), masking: masking(), chaos: chaosOn() }}>
      <Show when={lightsShown()}><LightsFull closing={!lightsWant()} done={() => setLightsShown(false)} /></Show>
      <div class="morph" ref={morph}><div class="mleft" /><div class="mmid" /><div class="mright" /></div>
      <div class="panellevels" classList={{ lower: p().level === 1 }}>
      <div class="paneltrack" ref={track} style={{ transform: `translateX(-${shift()}px)` }}>
      {/* Left of the cover: the queue, then the song's lyrics (its own card,
          owner 2026-10-26; the action card was here, the Menu key has those
          now). Off screen until Left reaches them; OK goes in, wide. */}
      <div class="cardshadow sideshadow songcard" data-card="queue" classList={{ focus: props.selectedCard === -2 }}><div class="pcard leftcard queuecard">
        <div class="lchead">Up next</div>
        <Show when={(p().queue || []).length} fallback={<div class="lcnote">Nothing queued after this song</div>}>
          {/* LABEL: queue-scroll: the card stays its size and the rows slide
              under it so the picked song is always in view, one row of the
              songs before it showing (owner, 2026-11-08: Improve the up-next card.; the ask: "scrolling rows ... card fixed, rows
              lazy-scroll"). Pictures load as they come near. */}
          <FadeList class="flat" sel={props.qsel} count={(p().queue || []).length}>
            {/* LABEL: queue-rows: THE search list's own Row, not a copy (owner, 2026-11-19: After ten tries, it still doesn't match the search lists) */}
            <For each={p().queue}>
              {(q, i) => <Row focus={props.selectedCard === -2 && i() === props.qsel}
                              row={{ hid: q.hid, type: "song", shape: "square", title: q.title, art: q.art,
                                     caption: q.ready === false ? "Downloading, plays when ready" : q.next ? "Playing next" : q.artist }} />}
            </For>
          </FadeList>
        </Show>
      </div></div>
      <div class="cardshadow sideshadow songcard" data-card="lyrics" classList={{ focus: props.selectedCard === -1 }}><div class="pcard leftcard lyricleft">
        {/* LABEL: vocal-transcript: where the words came from, top right
            (owner, 2026-11-02: Show the source in the top right). */}
        <div class="lchead">Lyrics<span class="lcsrc">{lyricSource(p().source)}</span></div>
        <LyricLines lines={p().lines} state={p().lyrics} current={current} />
      </div></div>
      <div class="cardshadow sideshadow songcard" classList={{ focus: p().face === "cover" && props.selectedCard === 0 && p().hood == null }}><div class="pside pcard" ref={side}>
        <img class="part" src={p().art} alt="" ref={heroArt} />
        <HeroVideo hid={p().hid} now={now} dur={dur} paused={() => !!props.np?.paused || !!props.asleep} art={() => heroArt}
                   inside={!!p().inside} card={() => side} scrub={() => heroScrub} />
        <HeroTitle title={p().title} inside={!!p().inside} />
        {/* One line in the strip; in the expanded hero artist and album each
            take their own line (owner, 2026-10-26: Expanded hero card: artist and album on separate lines). */}
        <Glide class="pcaption">
          <span class="partist">{p().artist}</span>
          <Show when={p().artist && p().album}><span class="psep">{"  \u00b7  "}</span></Show>
          <span class="palbum">{p().album}</span>
        </Glide>
        <div class="pscrub" ref={heroScrub}>
          {/* Inside the card (OK): the calm hero, cover left, words right, no
              numbers (owner, 2026-10-25). */}
          <div class="pbar"><div style={{ width: `${dur() ? Math.min(1, now() / dur()) * 100 : 0}%` }} /></div>
          <div class="ptimes"><span>{mmss(now())}</span><span>{mmss(dur())}</span></div>
        </div>
        {/* The songs before and after, under the clock (the right side is the
            sound's now). Only when the TV plays this song. */}
        {/* Down from the cover card highlights a tile, OK acts (nas-tv
            hood_move): Before/Next skip; a song alone in its queue gets Radio
            and Random instead, a way out of the loop (owner, 2026-10-25). The
            highlight stays on its tile when the next song's card loads. */}
        <Show when={p().prev || p().next || p().lone}>
          <div class="hood" classList={{ neighbours: !p().lone, single: !p().lone && (!p().prev || !p().next) }}>
            <Show when={!p().lone} fallback={<>
              <Neighbour label="Radio" icon="radio" n={{ title: "Songs like this", artist: "Endless" }} focus={p().hood === 0} />
              <Neighbour label="Random" icon="shuffle" n={{ title: "Surprise", artist: "A fresh mix" }} focus={p().hood === 1} />
            </>}>
              <Show when={p().prev}><Neighbour label="Before" n={p().prev} focus={p().hood === 0} /></Show>
              <Show when={p().next}><Neighbour label="Next" n={p().next} focus={p().hood === 1} /></Show>
            </Show>
          </div>
        </Show>
      </div></div>
      <Show when={p().face !== "lyrics"}>
        <SoundInfo p={p()} clock={clock} now={now} dur={dur} head={head}
          selectedCard={props.selectedCard} inside={settled()}
          started={() => props.np?.started} paused={() => !!props.np?.paused} rate={() => props.np?.rate ?? p().rate ?? 1} />
      </Show>
      </div>
      {/* LABEL: speaker-cards: AudioHandoff (Speaker / Sub crossover and EQ) hidden
          under the song panel (owner, 2026-11-03: Hide the bottom panel; today's goal is cleanup). nas-audio still keeps the settings. */}
      </div>
      <Show when={p().face === "lyrics"}>
        <div class="cardshadow lyricshadow"><div class="pcard lyricscard">
          <LyricLines lines={p().lines} state={p().lyrics} current={current} />
        </div></div>
      </Show>
    </div>
  );
}

// Columns a rail shows at once (plus the peek). The CSS width says the same.
const VISIBLE = 2; // wide rows: more room for titles (owner, 2026-10-17)

// Decode every picture a home needs BEFORE it is shown, so nothing pops in
// late (teca's Keeper fills the cache ahead of need). Bounded at 8s: a dead
// picture must not hold the screen back.
function preload(home) {
  const urls = new Set();
  const add = (r) => r.art && !decoded.has(r.art) && urls.add(r.art);
  (home.live ?? []).forEach(add);
  for (const p of home.parts) for (const c of p.columns) {
    (c.rows ?? []).forEach(add);
    (c.offers ?? []).forEach(add);
  }
  const jobs = [...urls].map((u) => {
    const img = new Image();
    img.decoding = "async";
    img.src = u;
    decoded.set(u, img);
    return img.decode().catch(() => {});
  });
  return Promise.race([Promise.all(jobs), new Promise((ok) => setTimeout(ok, TIMEOUT.l))]);
}

// THE TOUR: no remote yet, so the page shows itself. Each section scrolls to
// the top of the screen, then its rail pans one column at a time, then on to
// the next section. Loops forever. Transform-only motion.
//
// EVERY PAN LANDS ON A COLUMN EDGE (teca's .viewAligned scroll target). It
// used to clamp the last pan to "whatever width is left", which stopped
// between columns from the third pan on. Now a rail stops once its last
// VISIBLE columns are on screen, and every shift is a column's own offset.
// ONLY THE CURRENT SECTION SHOWS ITS CONTENTS (owner, 2026-10-17: Only indicate that the section below exists). The others keep their heads, so the
// next one's head under the mini bar says there is more; their rails fade in
// when the tour arrives (opacity only, the cheap animation).
function setCurrent(sections, sec) {
  for (const s of sections) s.classList.toggle("current", s === sec);
  // A search "to get" card fetches only once reached (nas-tv search.py fetch).
  if (sec?.dataset.lazy) {
    const id = sec.dataset.lazy; delete sec.dataset.lazy;
    fetch("/search", { method: "POST", body: JSON.stringify({ fetch: id }) });
  }
}

const FADE_MS = 250;    // theme.css --fade
const SCROLL_MS = 1200; // theme.css .page transition

function makeTour(getPage) {
  let timer;
  // MOVING TO A NEW SECTION IS A SEQUENCE (owner): the old section's
  // contents fade out, THEN the page scrolls, THEN the new one fades in.
  // Overlapping them read as the old rows sliding away half-drawn.
  const arrive = (sections, si) => {
    const sec = sections[si % sections.length];
    const page = getPage();
    const leaving = sections.find((s) => s.classList.contains("current") && s !== sec);
    if (leaving) leaving.classList.remove("current");
    timer = setTimeout(() => {
      // Now invisible: put the old rail back on its first column unseen.
      const old = leaving?.querySelector(".rail");
      if (old) old.style.transform = "translateX(0)";
      markMoving(SCROLL_MS);
      page.style.transform = `translateY(${-(si % sections.length === 0 ? 0 : sec.offsetTop)}px)`;
      timer = setTimeout(() => {
        setCurrent(sections, sec);
        timer = setTimeout(() => step(sections, si, startCol(sec), true), FADE_MS);   // LABEL: live-list
      }, SCROLL_MS);
    }, leaving ? FADE_MS : 0);
  };
  const step = (sections, si, ci, arrived = false) => {
    if (ci === 0 && !arrived) return arrive(sections, si);
    const sec = sections[si % sections.length];
    // SOMETHING IS ALWAYS HIGHLIGHTED (owner, 2026-10-21): the tour carries
    // the highlight, so the first remote press goes on from what is shown.
    Object.assign(pos, { si: si % sections.length, ci, ri: 0, pan: ci });
    focus(itemsOf(sec, ci)[0]);
    markMoving(1000);
    const rail = sec.querySelector(".rail");
    const cols = rail ? [...rail.children] : [];
    const lastStart = Math.max(0, cols.length - VISIBLE);
    if (rail) placeRail(rail, ci);   // LABEL: rail-centre
    const more = rail && ci < lastStart;
    timer = setTimeout(() => {
      if (more) return step(sections, si, ci + 1);
      step(sections, si + 1, 0); // its rail resets once it has faded out
    }, ci === 0 ? 4000 : 2500);
  };
  return {
    // ?at=N opens on section N; ?still holds it there (checks, and later
    // follow mode, which is this same move driven by the phone).
    start(waited) {
      clearTimeout(timer);
      // The saved place comes in the same burst of events as Home; give it a frame.
      if (!homePlace && !waited) return void requestAnimationFrame(() => this.start(true));
      const q = new URLSearchParams(location.search);
      const sections = [...getPage().querySelectorAll("[data-tour]")];
      if (!sections.length) return;
      const at = Number(q.get("at") ?? 0);
      // The saved place wins (the TV's Chrome is started at ?at=0&still, which
      // held Home on Live TV and ignored it, 2026-11-01); ?check keeps the
      // old pinned start for test renders.
      if (homePlace && !q.has("check")) return this.back(sections);
      if (q.has("still")) {
        // Re-placed until the page settles (late layout would otherwise
        // leave it a row off, as a check found).
        const c0 = startCol(sections[at]), rail = sections[at].querySelector(".rail");   // LABEL: live-list
        Object.assign(pos, { si: at, ci: c0, ri: 0, pan: c0 });
        focus(itemsOf(sections[at], c0)[0]);
        const hold = () => {
          setCurrent(sections, sections[at]);
          if (rail) placeRail(rail, c0);
          getPage().style.transition = "none";
          getPage().style.transform = `translateY(${-(at === 0 ? 0 : sections[at].offsetTop)}px)`;
        };
        hold();
        timer = setInterval(hold, 500);
      } else step(sections, at, 0);
    },
    // Back to the saved place: its section by title, its column by title,
    // its item by hid, each falling back to the saved index. No tour after.
    back(sections) {
      const hp = homePlace;
      let si = sections.findIndex((x) => x.dataset.title === hp.sec);
      if (si < 0) si = Math.max(0, Math.min(sections.length - 1, hp.si || 0));
      const cols = columnsOf(sections[si]);
      let ci = hp.col ? cols.findIndex((c) => c.dataset?.title === hp.col) : -1;
      if (ci < 0) ci = hp.ci == null ? startCol(sections[si]) : Math.max(0, Math.min(cols.length - 1, hp.ci));
      this.move({ section: si, column: ci, force: true });
      const el = hp.hid ? sections[si].querySelector(`[data-hid="${CSS.escape(hp.hid)}"]`) : null;
      if (el) requestAnimationFrame(() => this.point(el));
    },
    stop() { clearTimeout(timer); clearInterval(timer); },
    // LABEL: panel-out: an instant move to a column, no fade or slide, for
    // when the panel covers Home: the iris then knows where the row is from
    // its first frame and closes at one speed.
    jump(si, ci) {
      clearTimeout(timer); clearInterval(timer);
      const page = getPage();
      const sections = [...page.querySelectorAll("[data-tour]")];
      const sec = sections[si];
      if (!sec) return;
      page.classList.add("nomove");
      for (const x of sections) x.classList.add("nofade");
      page.style.transform = `translateY(${-(si === 0 ? 0 : sec.offsetTop)}px)`;
      const rail = sec.querySelector(".rail");
      const cols = rail ? [...rail.children] : [];
      const pan = Math.max(0, Math.min(ci, cols.length - VISIBLE));
      if (rail) placeRail(rail, pan);   // LABEL: rail-centre
      setCurrent(sections, sec);
      Object.assign(pos, { si, ci, ri: 0, pan });
      focus(itemsOf(sec, ci)[0]);
      void page.offsetHeight;
      requestAnimationFrame(() => { page.classList.remove("nomove"); for (const x of sections) x.classList.remove("nofade"); });
    },
    // THE CURSOR (owner, 2026-10-21: Build cursor navigation into teca): what it hovers becomes the highlight AND the remote's place, so
    // arrows carry on from there. A section's head (the next one peeking)
    // brings that section in, like an arrow into it.
    point(el) {
      clearTimeout(timer); clearInterval(timer);
      const sections = [...getPage().querySelectorAll("[data-tour]")];
      const sec = el.closest("[data-tour]");
      const si = sections.indexOf(sec);
      // The mini bar and its buttons live outside the sections: they just
      // take the highlight (OK then acts on them), the place stays.
      if (el.closest(".minibar")) return focus(el);
      if (el.classList.contains("sfopt") || el.classList.contains("searchfield")) return focus(el);   // LABEL: search-drop: pointed at, OK takes it
      if (si < 0) return;
      if (el.classList.contains("sectionhead")) {
        if (si !== pos.si) this.move({ section: si });
        return;
      }
      const item = el.closest(".row, .searchfield") ?? el;
      const cols = columnsOf(sec);
      const ci = Math.max(0, cols.findIndex((c) => c === item || c.contains(item)));
      const ri = Math.max(0, itemsOf(sec, ci).indexOf(item));
      Object.assign(pos, { si, ci, ri, pan: si === pos.si ? pos.pan : ci });
      focus(el);
    },
    // THE REMOTE (teca's TV controls, POST /move). ONE ITEM IS HIGHLIGHTED
    // and it is the scroll anchor (owner, 2026-10-17): up/down walk the rows
    // of a column and spill into the next section, left/right walk columns
    // (Continue's tiles count as columns of one), and the rail pans only as
    // far as keeps the highlight on screen. The first press ends the tour.
    move(m) {
      // Held while a list's card shrinks back into Home: a move then ran with
      // the page's slide switched off and jumped (owner, 2026-10-26: Allow navigation only after the card is back to its original size).
      if (!m.force && Date.now() < navHold) return;
      if (m.dir && m.dir !== "ok") document.body.classList.remove("drophold");   // LABEL: search-drop: a key ends the pointer's hold
      clearTimeout(timer); clearInterval(timer);
      const sections = [...getPage().querySelectorAll("[data-tour]")];
      if (!sections.length) return;
      // THE REMOTE'S OWN POSITION IS THE TRUTH once it has one. Mid-move no
      // section is .current (it is set when the scroll lands), and reading
      // the DOM then sent a quick second press back to section 0.
      const cur = pos.si >= 0 && pos.si < sections.length ? pos.si
        : Math.max(0, sections.findIndex((s) => s.classList.contains("current")));
      if (pos.si !== cur) Object.assign(pos, { si: cur, ci: 0, ri: 0, pan: 0 });
      // PAGE UP / DOWN: a whole section at a time (owner, 2026-10-21).
      if (m.dir === "pageup" || m.dir === "pagedown") {
        const si = Math.max(0, Math.min(sections.length - 1, pos.si + (m.dir === "pageup" ? -1 : 1)));
        if (si === pos.si) return;
        m = { section: si };
      }
      // BACK goes to the mini player; OK acts on the highlight (owner,
      // 2026-10-17: like the simple controls). Any arrow leaves the mini
      // player for the item it came from.
      const mini = document.querySelector(".minibar");
      // A "TO GET" ROW'S BUTTONS ARE ENTERED WITH OK ONLY (owner, 2026-10-21:
      // entering is limited, to make page jumps easier): arrows always move
      // between rows and pages. Inside, left/right walk the buttons, OK
      // presses one; Back, up/down, or left past the first leave to the row.
      if (focused?.classList?.contains("searchfield") && m.dir === "right") return;   // no X, no inline completion
      // LABEL: search-drop: the dropdown's own keys.
      const sfopts = [...document.querySelectorAll(".sfdrop .sfopt")];
      const sfield = document.querySelector(".searchfield");
      if (focused === sfield && m.dir === "ok") return searchExact();   // LABEL: search-exact
      if (sfield && m.dir === "back" && searchBack()) return focus(sfield);   // LABEL: search-back: hide, clear, then out
      if (focused === sfield && m.dir === "down" && sfopts.length) return focus(sfopts[0]);
      if (focused?.classList?.contains("sfopt")) {
        const at = sfopts.indexOf(focused);
        if (m.dir === "ok" || m.dir === "right") { takeCompletion(focused); return focus(sfield); }
        if (m.dir === "up") return focus(at > 0 ? sfopts[at - 1] : sfield);
        if (m.dir === "down" && at >= 0 && at < sfopts.length - 1) return focus(sfopts[at + 1]);
        focus(sfield);   // Back, Left: to the field; Down past the last: on to the results from there
        if (m.dir !== "down") return;
      }
      // THE MINI BAR'S BUTTONS: right from the bar reaches them, left/right
      // walk them, OK presses, left past the first or Back returns to the bar.
      if (focused?.classList?.contains("mbtn")) {
        const btns = [...mini.querySelectorAll(".mbtn")];
        const at = btns.indexOf(focused);
        if (m.dir === "ok") return press(focused);
        if (m.dir === "right") return at < btns.length - 1 ? focus(btns[at + 1]) : undefined;
        if (m.dir === "left" || m.dir === "back") return focus(at > 0 && m.dir === "left" ? btns[at - 1] : mini);
        focus(mini); // up/down: as from the bar
      }
      if (focused && focused === mini && m.dir === "right" && mini.querySelector(".mbtn")) return focus(mini.querySelector(".mbtn"));
      rehome();
      const inBtn = focused?.classList?.contains("obtn");
      const orow = focused?.closest?.(".offer");
      if (inBtn) {
        const btns = [...orow.querySelectorAll(".obtn")];
        const at = btns.indexOf(focused);
        if (m.dir === "ok") return press(focused);
        if (m.dir === "back") return focus(orow);
        if (m.dir === "right" && at < btns.length - 1) return focus(btns[at + 1]);   // Right past the last button goes on to the next column
        if (m.dir === "left") return focus(at > 0 ? btns[at - 1] : orow);
        focus(orow); // up/down: leave the buttons, then move as usual
      }
      // OK PLAYS THE ROW (owner, 2026-11-10: Music suggestions can't be played (bug).:
      // the first OK only stepped into the row's buttons, a hidden second
      // step). A row that can play (in the library, or a preview) plays on
      // OK like any row; Right steps into its buttons (Get, the red purge).
      if (m.dir === "ok" && orow) {
        const verbs = (orow.dataset.verbs ?? "").split(" ");
        if (orow.dataset.have || verbs.includes("preview") || verbs.includes("trailer")) return press(orow);
        const first = orow.querySelector(".obtn");
        return first ? focus(first) : press(orow);
      }
      // Right steps into the buttons only on a Free up space row (its red
      // purge lives there); elsewhere one Right goes to the next card (owner,
      // 2026-11-10: it needs two rights to go to the next card).
      if (m.dir === "right" && orow && !inBtn && orow.querySelector('.obtn[data-verb="purge"]')) return focus(orow.querySelector(".obtn"));
      // LABEL: home-card-first (owner, 2026-11-17: Require an extra press on a home card before drilling down, so navigation between sections stays smooth): on Home the arrows move card to card; OK
      // goes into a card, its rows then scroll in its fade-list; Back, Left/Right or Up past the top come out.
      const inCardSec = cardSec(sections[pos.si]);
      if (inCardSec && !pos.card && focused && focused !== mini && focused.closest?.(".column")) {
        const out = m.dir === "back" || m.dir === "left" || m.dir === "right"
          || (m.dir === "up" && (focused.classList.contains("showall") || (pos.ri === 0 && !focused.closest(".column").querySelector(".showall"))));
        if (out) {
          pos.card = true;
          if (m.dir === "back" || m.dir === "up") return focus(columnsOf(sections[pos.si])[pos.ci]);
        }
        if (m.dir === "down" && !focused.classList.contains("showall") && pos.ri >= itemsOf(sections[pos.si], pos.ci).length - 1) return;
      }
      if (inCardSec && pos.card && focused?.classList?.contains("column")) {
        if (m.dir === "ok") {
          const rows = itemsOf(sections[pos.si], pos.ci);
          if (!rows.length) return;
          pos.card = false; pos.ri = 0;
          return focus(rows[0]);
        }
      }
      if (m.dir === "back") {
        // In search, Back is the field's X; elsewhere the mini player.
        if (document.querySelector(".searchfield")) return fetch("/search", { method: "POST", body: JSON.stringify({ close: true }) });
        return mini && focus(mini);
      }
      // "ALL N" IS A STOP (owner, 2026-10-21): up from a column's first row
      // reaches its All; OK opens it, down comes back, up goes on as usual.
      if (focused?.classList?.contains("showall")) {
        if (m.dir === "ok") return press(focused);
        const first = itemsOf(sections[pos.si], pos.ci)[0];
        if (m.dir === "down" || m.dir === "back") return focus(first);
        focus(first); pos.ri = 0; // up / left / right: from the first row, as usual
      } else if (m.dir === "up" && pos.ri === 0 && focused && !focused.closest(".plain")) {
        const all = focused.closest(".column")?.querySelector(".showall");
        if (all) return focus(all);
      }
      if (m.dir === "ok") return press(focused);
      if (focused && focused === mini) return focus(cardSec(sections[pos.si]) && pos.card ? columnsOf(sections[pos.si])[pos.ci] : itemsOf(sections[pos.si], pos.ci)[pos.ri]);
      let { si, ci, ri } = pos;
      const atCard = cardSec(sections[si]) && pos.card;
      if (atCard && (m.dir === "up" || m.dir === "down")) {
        if (m.dir === "up" && si > 0) { si -= 1; ci = null; ri = 0; }
        else if (m.dir === "down" && si < sections.length - 1) { si += 1; ci = null; ri = 0; }
        else return;
      } else if (m.dir === "up") {
        if (ri > 0) ri -= 1;
        else if (si > 0) { si -= 1; ci = null; ri = Infinity; }
      } else if (m.dir === "down") {
        if (ri < itemsOf(sections[si], ci).length - 1) ri += 1;
        else if (si < sections.length - 1) { si += 1; ci = null; ri = 0; }
      } else if (m.dir === "left") ci -= 1;
      else if (m.dir === "right") ci += 1;
      else if (m.family !== undefined) {
        // FOLLOW MODE (owner, 2026-10-17): the phone names the section and
        // column nearest its screen's centre; names, so the two homes never
        // have to agree on indexes. An unknown name leaves the TV where it is.
        const fi = sections.findIndex((s) => s.dataset.title === m.family);
        if (fi < 0) return;
        si = fi;
        const named = columnsOf(sections[fi]).findIndex((c) => c.dataset.title === m.column);
        ci = named < 0 ? startCol(sections[fi]) : named; ri = 0;
        if (si === pos.si && ci === pos.ci) return focus(itemsOf(sections[si], ci)[pos.ri]);
      }
      else { si = Math.max(0, Math.min(sections.length - 1, m.section)); ci = m.column ?? startCol(sections[si]); ri = 0; }
      const sec = sections[si];
      const cols = columnsOf(sec);
      const moved = si !== pos.si;
      // LABEL: section-place. EACH SECTION KEEPS ITS PLACE (owner, 2026-11-02:
      // in the home menu, don't reset the card positions in a section when moving between sections): leaving a section remembers its column; coming
      // back lands on it, its rail still panned there.
      if (moved) {
        if (sections[pos.si]) secPlace[sections[pos.si].dataset.title] = pos.ci;
        pos.pan = secPlace[sec.dataset.title] ?? startCol(sec);
      }
      if (ci === null) ci = pos.pan;
      ci = Math.max(0, Math.min(cols.length - 1, ci));
      ri = Math.max(0, Math.min(itemsOf(sec, ci).length - 1, ri));
      // Pan to keep the highlighted column inside the VISIBLE window.
      const rail = sec.querySelector(".rail");
      let pan = pos.pan;
      // THE HIGHLIGHTED COLUMN IS ALWAYS THE FIRST ONE SHOWN (owner,
      // 2026-10-17), the last column too: every left/right pans at once.
      if (rail) pan = ci;
      // LABEL: search-kinds: two kinds show at once (Home's width); pan only
      // to keep the highlighted one on screen.
      if (rail && sec.classList.contains("searchkinds"))
        pan = Math.max(0, Math.min(Math.max(pos.pan, ci - 1), ci));   // two cards a screen: keep the highlighted one whole
      if (moved || m.family !== undefined || m.section !== undefined) pos.card = true;   // arriving: on the card
      Object.assign(pos, { si, ci, ri, pan });
      focus(cardSec(sec) && pos.card ? cols[ci] : itemsOf(sec, ci)[ri]);
      const panTo = (arriving) => {
        if (!rail) return;
        const go = () => { markMoving(1000); placeRail(rail, pan); };
        clearTimeout(railTimer);
        // LABEL: rail-centre: arriving on a rail already on its column but not centred (one left flush by an older
        // page), the centring glide waits until the fade is over: one motion at a time.
        const off = railX(rail, pan) - new DOMMatrix(getComputedStyle(rail).transform).m41;
        if (arriving && Math.abs(off) > 1 && Math.abs(off) < (cols[pan]?.offsetWidth || 0) / 2) railTimer = setTimeout(go, SCROLL_MS);
        else go();
      };
      // Same section: still mark it current. Closing a list rebuilds home
      // with no section current, and Back moves to where the remote already
      // is: Live's contents stayed hidden (2026-10-26, found driving the page).
      if (!moved) { setCurrent(sections, sec); return panTo(); }
      // SCROLL AND FADE TOGETHER (owner): every other section fades out
      // while the page is already scrolling; only their rails' reset waits
      // until they are invisible.
      // (The other sections' rails stay where they were: section-place.)
      const page = getPage();
      markMoving(SCROLL_MS);
      page.style.transition = "";
      page.style.transform = `translateY(${-(si === 0 ? 0 : sec.offsetTop)}px)`;
      panTo(true);
      // The arrival fade-in is its own timer, re-aimed by every move, so a
      // quick second press never leaves the page with no section shown.
      // THE OLD SECTION FADES OUT AND THE NEW ONE FADES IN TOGETHER (owner,
      // 2026-10-17), both at the start of the scroll.
      setCurrent(sections, sec);
    },
  };
}

// Where the remote is: section, column, row, and the rail's first visible column.
const pos = { si: -1, ci: 0, ri: 0, pan: 0, card: true };
let railTimer;   // LABEL: rail-centre: an arriving rail's glide, waiting for the fade
const secPlace = {};   // LABEL: section-place: section title -> its column
// WHERE HOME WAS (owner, 2026-10-31: Remember the last place each section was; return there after a reboot): the highlighted item
// on Home is sent to nas-tv 0.3 s after it settles (/home_place, kept on
// disk); nas-tv sends it back as `homeplace`, and Home starts there instead
// of touring from Live TV.
let homePlace = null, placeTimer, placeSent = "";
function savePlace(el) {
  if (!el?.closest || !el.closest(".viewport:not(.searching):not(.listing)") || pos.si < 0) return;
  const sec = el.closest("[data-tour]");
  if (!sec) return;
  const place = { sec: sec.dataset.title || "", col: el.closest(".column")?.dataset.title || "", hid: el.dataset?.hid || "",
                  si: pos.si, ci: pos.ci, ri: pos.ri };
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => {
    const body = JSON.stringify(place);
    if (body === placeSent) return;
    placeSent = body; homePlace = place;
    fetch("/home_place", { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => {});
  }, 300);   // LABEL: key-log: 1.5 s logged keys against the last place (2026-12-05: OK on Liked logged as "Shows > ...")
}

// LABEL: home-card-first: a Home section of cards (a rail of columns, not search's kinds or field) is walked card
// by card; pos.card says the highlight is on the card itself rather than one of its rows.
function cardSec(sec) {
  // Not inside a drilled-down list: it is one card, so the card level was an extra OK for nothing (owner,
  // 2026-11-26: sometimes I have to click twice to drill down, which is weird; LABEL list-scroll).
  return !!sec && !!sec.querySelector(".rail") && !sec.classList.contains("searchkinds") && !sec.querySelector(".searchfield")
    && !sec.closest(".viewport.listing");
}

// LABEL: rail-centre. Where a Home rail rests with column `pan` first: its two whole cards centred, an even gutter
// and an even peek of the neighbours each side (owner, 2026-11-19: After fading, move uneven tiles smoothly to centre, then continue from there). Search's two kinds and the list views keep the flush-left place.
const flushRail = (rail) => !!rail.closest(".searchkinds, .viewport.listing, .viewport.searching");
function railX(rail, pan) {
  const cols = [...rail.children], c = cols[pan];
  const flush = -(c ? c.offsetLeft - cols[0].offsetLeft : 0);
  if (!c || flushRail(rail)) return flush;
  const gap = cols[1] ? cols[1].offsetLeft - cols[0].offsetLeft - cols[0].offsetWidth : 0;
  const left0 = rail.getBoundingClientRect().left - new DOMMatrix(getComputedStyle(rail).transform).m41;   // cols[0] starts the rail
  return flush + (innerWidth - (2 * c.offsetWidth + gap)) / 2 - left0;
}

const placeRail = (rail, pan) => { rail.style.transform = `translateX(${railX(rail, pan)}px)`; };

// A section's columns: a rail's columns, or search's field.
// LABEL: live-list: a section STARTS at its first card not marked data-before (Live sits left of Liked Music,
// off screen until Left; owner, 2026-11-22: the current view stays about the same; it's just on the negative x axis).
function startCol(sec) {
  return Math.max(0, columnsOf(sec).findIndex((c) => !c.hasAttribute?.("data-before")));
}
function columnsOf(sec) {
  const field = sec.querySelector(".searchfield");
  if (field) return [field];
  const rail = sec.querySelector(".rail");
  return rail ? [...rail.children] : [];
}

function itemsOf(sec, ci) {
  const col = columnsOf(sec)[ci];
  if (!col) return [];
  return col.classList.contains("searchfield") ? [col] : [...col.querySelectorAll(".rows > .row")];
}

// OK: what nas-tv can play, it plays (songs and albums on the speakers, videos
// full screen: nas-tv hands the screen to mpv and cog comes back after);
// on the mini player, it stops. The page asks its own nas-tv, never homeui.
const PLAYS = new Set(["song", "video", "movie", "episode"]);
const CONTAINERS = new Set(["album", "playlist", "brand", "series", "artist"]);
function press(el) {
  if (!el) return;
  const post = (path, body) => fetch(path, { method: "POST", body: JSON.stringify(body ?? {}) });
  if (el.classList.contains("audio-choice")) return post("/audio-setup", { sel: Number(el.dataset.sel), apply: el.tagName === "BUTTON" });
  if (el.classList.contains("audio-placeholder")) return post("/panel", { level: 1 });
  if (el.classList.contains("mbtn")) return post("/music", { cmd: el.dataset.cmd });
  // THE BAR OPENS THE BIG PANEL (owner, 2026-10-21: Show the same screen as the linked phone's open miniplayer), not stop.
  // nas-tv keeps it open while the song plays; Back closes, OK flips lyrics.
  if (el.classList.contains("minibar")) return post("/panel", { open: true, local: true, hid: el.dataset.np, face: "cover" });
  if (el.classList.contains("sfopt")) { takeCompletion(el); return focus(document.querySelector(".searchfield")); }   // LABEL: search-drop
  // "All N" opens that column as a list (nas-tv lists.py), as on the phone.
  // LABEL: reshuffle-fresh: the picks fade out, the shuffle icon spins, and the
  // new deal fades in once its pictures are in (owner, 2026-11-07: Recommendations: fade out, show a spinner, then the new ones).
  if (el.classList.contains("reroll")) {
    const col = el.closest(".column");
    col?.classList.add("rerolling");
    setTimeout(() => col?.classList.remove("rerolling"), 8000);   // never stuck faded
    return post("/home", { reroll: true, column: col?.dataset.title });   // LABEL: explore-card: only this card deals again
  }
  if (el.classList.contains("showall")) return el.dataset.column && post("/list", { column: el.dataset.column });
  // A container OPENS (ContainerScreen), it does not play (owner, 2026-10-21).
  if (CONTAINERS.has(el.dataset.type)) return post("/list", { hid: el.dataset.hid });
  // A "to get" row's own button: Preview, Trailer, Get (ExternalRow).
  if (el.classList.contains("obtn")) {
    const row = el.closest(".offer");
    const v = el.dataset.verb;
    if (v === "open") return post("/play", { hid: row.dataset.have });
    if (v === "get") return post("/search", { ask: row.dataset.option });
    if (v === "queue") return post("/search", { queue: row.dataset.option });
    if (v === "preview" || v === "trailer") return post("/search", { [v]: row.dataset.option });
    // LABEL: cleanup-card: two presses. The first arms the red button ("Delete
    // forever?") for 4 s; only OK on an armed button deletes, so one stray OK
    // never destroys anything.
    if (v === "purge") {
      if (!el.classList.contains("armed")) {
        el.classList.add("armed");
        clearTimeout(el._disarm);
        el._disarm = setTimeout(() => el.classList.remove("armed"), 4000);
        return;
      }
      el.classList.remove("armed");
      row.classList.add("purging");
      return post("/search", { purge: row.dataset.option });
    }
    return;
  }
  // The row itself (ExternalRow.tap): open what the library has, else
  // preview what can be previewed, else its trailer.
  if (el.dataset.type === "option") {
    const verbs = (el.dataset.verbs ?? "").split(" ");
    if (el.dataset.have) return post("/play", { hid: el.dataset.have });
    if (verbs.includes("preview")) return post("/search", { preview: el.dataset.option });
    if (verbs.includes("trailer")) return post("/search", { trailer: el.dataset.option });
  }
  // A channel tunes: nas-tv asks homeui what is on and joins it mid-programme.
  if (el.dataset.type === "channel") return post("/channel", { hid: el.dataset.hid });
  // LABEL: no-auto-panel: a song only plays; the panel opens only when asked
  // (OK on the song already playing, or the minibar). Owner, 2026-11-07:
  // do not open the songs panel automatically anywhere (this replaces 2026-10-26's
  // play-and-open, and recent-stay, which it covers).
  if (el.dataset.type === "song") {
    if (document.querySelector(".minibar")?.dataset.np === el.dataset.hid)
      return post("/panel", { open: true, local: true, hid: el.dataset.hid, face: "cover" });
    // LABEL: pick-queue (owner, 2026-12-04: One click queues the item at the end of the queue): OK queues the song in
    // nas-tv's pick queue; OK again on a queued one plays it now (nas-tv decides; docs/lists.md there).
    // LABEL: pick-list (owner, 2026-12-05: It should default to playing the list as it was before): the
    // row from this song on (then the ones before it), so after the picks the list plays through. LABEL: row-order
    const row = [...(el.parentElement?.children ?? [])].filter((c) => c.dataset?.type === "song" && c.dataset.hid);
    const at = row.indexOf(el);
    const order = at < 0 ? [] : [...row.slice(at), ...row.slice(0, at)].map((c) => c.dataset.hid);
    return post("/music", { pick: el.dataset.hid, order });
  }
  if (PLAYS.has(el.dataset.type)) return post("/play", { hid: el.dataset.hid });
  // Anything else cannot play on the TV yet: a short shake says so.
  el.animate([{ transform: "translateX(0)" }, { transform: "translateX(1.2vh)" },
              { transform: "translateX(-1.2vh)" }, { transform: "translateX(0)" }], { duration: 300 });
}

let focused = null;
let fromCard = null, fromEl = null, navHold = 0;
let grownFrom = null;   // the home card an open list grew out of (hidden meanwhile)   // the home card last highlighted: an "All" list grows out of it
// A row button that goes away when pressed (Get becomes the progress ring)
// left the highlight on a node no longer in the page, and the next key found
// no row and did nothing (owner, 2026-11-01: Pressing down to download the item below failed: selection navigation didn't work). The
// row and the button's place are remembered so the highlight can follow.
let btnHome = null;
function rehome() {
  if (!focused?.classList?.contains("obtn") || focused.isConnected || !btnHome) return;
  const row = btnHome.row.isConnected ? btnHome.row
    : document.querySelector(`.offer[data-option="${CSS.escape(btnHome.option || "")}"]`);
  const btns = row ? [...row.querySelectorAll(".obtn")] : [];
  focus(btns[Math.min(btnHome.at, btns.length - 1)] ?? row ?? null);
}
function focus(el) {
  if (focused && focused !== el) focused.classList.remove("focus");
  focused = el ?? null;
  if (el?.classList?.contains("obtn")) {
    const row = el.closest(".offer");
    btnHome = row && { row, option: row.dataset.option, at: [...row.querySelectorAll(".obtn")].indexOf(el) };
  }
  const card = el?.closest?.(".viewport:not(.searching) .column");
  if (card) { fromCard = card.getBoundingClientRect(); fromEl = card; }
  focused?.classList.add("focus");
  // LABEL: home-card-first: the highlight on a Home card is the card level; on one of its rows, inside it
  if (el?.classList?.contains("column") && el.closest(".rail")) pos.card = true;
  else if (el?.closest?.(".rail .column .rows")) pos.card = false;
  keepInView(el);   // LABEL: search-kinds, fade-list
  savePlace(el);
}

// Every element that gains .focus anywhere (rows, tiles, queue and action
// rows, the hood tiles) gets its corners measured, whoever set the class.
new MutationObserver((ms) => {
  for (const m of ms) {
    const el = m.target;
    if (el.classList?.contains("focus") && !(m.oldValue || "").split(" ").includes("focus")) {
      hlCorners(el); setTimeout(() => el.classList.contains("focus") && hlCorners(el), 700);
    }
  }
}).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });

// THE HIGHLIGHT TAKES THE CARD'S ROUNDING WHERE THE ITEM REALLY SITS IN A
// ROUNDED CORNER of its clipping card, measured, never guessed from its place
// in the list (owner, 2026-10-26: Corners match the card's rounding, not a fixed position). Every other
// corner keeps the item's own radius.
function hlCorners(el) {
  // LABEL: search-cards: a search column is its own card now, so its rows
  // take that card's corners (owner, 2026-11-09: Fix the highlight border).
  const card = el.parentElement?.closest(".column:not(.plain), .searchcards .column, .listcard, .pcard");
  if (!card) return el.style.removeProperty("--hl-r");
  const a = el.getBoundingClientRect(), c = card.getBoundingClientRect();
  const cs = getComputedStyle(card), own = getComputedStyle(el);
  const near = (x, y) => Math.abs(x - y) < 1.5;
  const pick = (h, v, corner) => (near(h[0], h[1]) && near(v[0], v[1]) ? cs[`border${corner}Radius`] : own[`border${corner}Radius`]);
  el.style.setProperty("--hl-r", [
    pick([a.top, c.top], [a.left, c.left], "TopLeft"), pick([a.top, c.top], [a.right, c.right], "TopRight"),
    pick([a.bottom, c.bottom], [a.right, c.right], "BottomRight"), pick([a.bottom, c.bottom], [a.left, c.left], "BottomLeft"),
  ].join(" "));
}

// THE APP PICKER (owner, 2026-10-21): the remote's Home opens a level above
// teca, a row of apps (teca, Controls; more later). nas-tv apps.py holds which
// is chosen and routes the remote's arrows here; the page only draws.
// HELP (owner, 2026-10-23: Info shows help): the remote's
// keys for the screen showing. Info or Back closes it.
const HELP = {
  picker: { title: "App menu", keys: [
    ["Up / Down", "choose an app"], ["OK", "open it"], ["Back or Home", "close the menu"]] },
  lights: { title: "Rooms", keys: [
    ["Up / Down", "choose a row"], ["OK", "Lights: on (white, 100%) / off; Colour: apply; a theme: switch to it"],
    ["Left / Right", "Lights: dim / brighten; Colour: turn the wheel"],
    ["PgDn / PgUp", "add / remove the next room (Living room, C1/C2, Kitchen, Charlie)"], ["Back or Home", "close"]] },
  controls: { title: "Controls", keys: [
    ["Arrows", "choose a switch"], ["OK", "flip it"], ["Back", "app menu"]] },
  loops: { title: "Loops", keys: [
    ["Akai keys", "every pass of the cursor is recorded on top; Record turns recording off / on"],
    ["Up (above the layers)", "the Beat row: Left / Right switch beats, OK starts a new one (all autosaved)"],
    ["Beat row, PgUp / PgDn", "keys and loop on all speakers incl. the Rolands, ~150 ms late / back to the instant Edifiers"],
    ["Up a third time", "the Song row: Left / Right go along Mic 1, Mic 2, then a chip per track (T1, T2...)"],
    ["On a mic", "OK records a vocal take (starts on the loop's next 1 if the song is stopped; OK again stops it), PgDn plays / stops the song from bar 1"],
    ["On a track", "OK: on > alone > off, PgUp / PgDn its volume, Del deletes it"],
    ["Up again", "the Sample row: Left / Right pick Mic 1 / 2 / Teca. Mic: OK records 2.5 s (tuned into a sound for the keys), PgUp / PgDn put the keys on / off it. Teca: OK takes the song playing, from now, for the loop length, as a layer (teca pauses)"],
    ["Up / Down", "choose a layer"], ["OK", "layer on > alone > off"], ["PgUp / PgDn", "layer volume"],
    ["Del", "delete the layer"], ["Left / Right", "pick a note in the layer"],
    ["With a note picked", ""], ["Up / Down", "move it along the scale"],
    ["<< / >>", "move its start"], ["|<< / >>|", "move its end"], ["Akai key", "replace it (OK: add on top instead)"],
    ["Del", "remove it"], ["Back", "put it down"],
    ["Knob 8", "picks the knob page: Play, Shape, Sync"], ["Page Play", "1 master volume, 2 click, 3 tempo, 4 loop length, 5 sound, 6 loops volume, 7 teca volume"], ["Page Shape (green)", "1 duration, 2 human feel, 3 key lock (off, C...B: every key plays in that scale), 4 lock scale, 5 sound, 6 Mic 1 volume, 7 Mic 2 volume"], ["Page Sync (green)", "1 teca tempo, 2 beat offset, 3 layer shift (slides the highlighted layer's notes round the loop), 4 cursor (the playhead jumps to that bar)"], ["Song row (Up from Beat)", "a loop: OK makes or opens its song. A song: arrows walk layers x passes, OK mutes that pass, Prev/Next jump 8 bars, OK on Base opens the loop"], ["Akai Undo", "recording: clear this pass and keep going; recording off: drop the last layer"], ["Akai Redo", "bring back what Undo or Del removed"], ["Akai Stop", "clear all"]] },
};

function Help(props) {
  const h = () => HELP[props.app.app] ?? HELP[props.app.under];
  return (
    <Show when={h()}>
      <div class="menuscrim deep helpscrim" />
      <div class="helpcard">
        <div class="helptitle">{h().title} <span>Info or Back to close</span></div>
        <div class="helpkeys">
          <For each={h().keys}>
            {([k, v]) => (
              <Show when={v} fallback={<div class="helpsub">{k}</div>}>
                <div class="helpkey">{k}</div><div class="helpdo">{v}</div>
              </Show>
            )}
          </For>
        </div>
      </div>
    </Show>
  );
}

// THE QUICK MENU (owner, 2026-10-23): the remote's Menu key opens a mini
// player at the top right over any screen, to control the music without
// leaving it (skip a song from Loops): the song with its cover, Back /
// Play-Pause / Skip, and teca's volume (the music's level in the mixer, also
// the Akai's knob 7). nas-tv quick.py holds it; the page only draws.
function Quick(props) {
  const np = () => props.np;
  const vol = () => props.mix?.music;
  const icon = (b) => (b.id === "toggle" && np()?.paused ? "play" : b.icon);
  return (
    <div class="appmenu quickmenu">
      <div class="quicknow" classList={{ dim: !np() }}>
        <Show when={np()?.art} fallback={<div class="quickart blank"><Icon name="musicNote" /></div>}>
          <img class="quickart" src={np().art} alt="" />
        </Show>
        <div class="quicktext">
          <div class="quicktitle">{np()?.title ?? "Nothing playing"}</div>
          <div class="quickcap">{np() ? [np().artist, np().album].filter(Boolean).join("  \u00b7  ") || "\u00a0" : "\u00a0"}</div>
          {/* The tempo: homeui's guess (with how sure) times the speed it plays at. */}
          <div class="quickcap quicktempo">
            {np()?.bpm ? `${pad(np().bpm * (np().rate ?? 1), 3)} BPM` : "--- BPM"}
            <span class="conf" classList={{ low: (np()?.bpm_sure ?? 0) < 0.5 }}>{np()?.bpm ? ` ${pad((np().bpm_sure ?? 0) * 100, 2)}% sure` : ""}</span>
            {`  x${(np()?.rate ?? 1).toFixed(2)}`}
          </div>
        </div>
      </div>
      <div class="quickbtns">
        <For each={props.q.buttons}>
          {(b, i) => (
            <div class="quickbtn" classList={{ focus: i() === props.q.sel, on: (b.id === "loop" && !!np()?.repeat) || !!b.on, gone: !np() && b.id !== "sleep" }} data-sel={i()} data-owner="/quick">
              <Icon name={icon(b)} />
              <span>{b.id === "toggle" ? (np()?.paused ? "Play" : "Pause") : b.title}</span>
            </div>
          )}
        </For>
      </div>
      <div class="menurow quickvol" classList={{ focus: props.q.sel === props.q.buttons.length }} data-sel={props.q.buttons.length} data-owner="/quick">
        <Icon name="speakerHigh" class="menuicon" />
        <div class="lightbar"><span style={{ width: `${vol() ?? 0}%` }} /></div>
        <span class="menuhere">{vol() == null ? "---" : pad(vol(), 3)}%</span>
      </div>
    </div>
  );
}

// THE APP MENU (owner, 2026-10-23: A small, very clear dropdown from the top-left): opens over the app it was called from, which stays
// visible behind a dark scrim; the current app is marked.
function Picker(props) {
  const [clock, setClock] = createSignal(new Date());
  const t = setInterval(() => setClock(new Date()), 1000);
  onCleanup(() => clearInterval(t));
  const g = () => props.app.glance || {};
  // A reading turns red when it needs a look.
  const stat = (label, v, warn, unit = "%") => (
    <div class="gstat" classList={{ warn: v != null && v >= warn }}>
      <span class="glabel">{label}</span><span class="gval">{v == null ? "---" : pad(v, 3)}{unit}</span>
    </div>
  );
  return (
    <>
      <div class="menuscrim" />
      <div class="appmenu picker">
        {/* QUICK GLANCE (owner, 2026-10-23): time and the box's vitals. */}
        <div class="glance">
          <div class="gclock">{clock().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>
          <div class="gdate">{clock().toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}</div>
          <div class="gstats">
            {stat("CPU", g().cpu, 85)}
            {stat("RAM", g().ram, 85)}
            {stat("Temp", g().temp, 80, "\u00b0C")}
            {stat("Media disk", g().raid, 90)}
            {stat("System disk", g().system, 90)}
          </div>
        </div>
        <For each={props.app.apps}>
          {(a, i) => (
            <div class="menurow" classList={{ focus: i() === props.app.psel, current: a.id === props.app.under }}
              data-sel={i()} data-owner="/app">
              <Show when={a.id === "teca"} fallback={<Icon name={a.icon} class="menuicon" />}>
                <canvas class="menuicon mark" ref={(c) => requestAnimationFrame(() => drawMark(c))} />
              </Show>
              <span class="menuname">{a.title}</span>
              <Show when={a.id === props.app.under}><span class="menuhere">open</span></Show>
            </div>
          )}
        </For>
      </div>
    </>
  );
}

// ROOMS (owner, 2026-10-23): Home Assistant's lights, the TV's room first, a
// dropdown like the app menu. PgDn adds the next room to the control, PgUp
// takes it off; every row acts on all the lit-up rooms.
function Lights(props) {
  return (
    <>
      <div class="menuscrim deep" />
      {/* One card stacked behind per added room (PgDn adds, PgUp removes). */}
      <For each={Array.from({ length: (props.app.rn ?? 1) - 1 }, (_, k) => k + 1)}>
        {(k) => <div class="appmenu stackcard" style={{ transform: `translate(${k * 1.2}vw, ${k * 1.6}vh)`, "z-index": 51 - k }} />}
      </For>
      <div class="appmenu">
        <div class="menuhead"><Icon name="lightbulb" class="menuicon" />
          <span class="roomchips">
            <For each={props.app.rooms ?? []}>
              {(t, i) => <span class="roomchip" classList={{ on: i() < (props.app.rn ?? 1) }}>{t}</span>}
            </For>
          </span>
        </div>
        <For each={props.app.room ?? []}>
          {(r, i) => (
            <>
              <Show when={r.id === "theme:Normal"}><div class="menusub">Themes</div></Show>
              <div class="menurow" classList={{ focus: i() === props.app.lsel, lit: !!r.on }} data-sel={i()} data-owner="/app">
                <span class="menuname">{r.title}</span>
                <Show when={r.id === "lights"}>
                  <span class="lightbar"><span style={{ width: `${r.on ? r.level : 0}%` }} /></span>
                  <span class="menuhere">{r.on ? "on" : "off"}</span>
                </Show>
                <Show when={r.id === "color"}>
                  {/* The wheel: a rainbow strip with a marker at the chosen hue. */}
                  <span class="huebar"><span class="huemark" style={{ left: `${(r.hue / 360) * 100}%`, background: `hsl(${r.hue} 100% 55%)` }} /></span>
                </Show>
                <Show when={r.current}><span class="menuhere">on now</span></Show>
              </div>
            </>
          )}
        </For>
      </div>
    </>
  );
}

// CONTROLS: one switch per device or service, its real state from the box.
function Controls(props) {
  return (
    <div class="appscreen controls">
      <div class="apptitle">Controls</div>
      <div class="ctlgrid">
        <For each={props.app.controls}>
          {(c, i) => (
            <div class={`ctltile ${c.on === "pending" ? "pending" : c.on ? "on" : "off"} ${i() === props.app.sel ? "focus" : ""}`} data-sel={i()} data-owner="/app">
              <Icon name={c.icon} class="ctlicon" />
              <span class="ctlname">{c.title}</span>
              {/* Only what is known: "pending" until the box reads the state back. */}
              <Show when={c.on !== "pending"} fallback={<span class="ctlstate"><span class="ctlspin" />Switching...</span>}>
                <span class="ctlstate"><Icon name={c.on ? "toggleRight" : "toggleLeft"} />{c.on ? "On" : c.on === false ? "Off" : "Unknown"}</span>
              </Show>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

// LOOPS (owner, 2026-10-22: Stacks are hard to read): the keyboard
// looper's layers, one lane each, notes placed by time across the loop and by
// pitch up the lane, with a playhead swept from the loop's own clock. nas-audio
// keys/looper.py owns the loop; nas-tv apps.py forwards its state.
// Icons are characters of the screen's font (JetBrains Mono Nerd Font Mono),
// so they sit in a line of text like a letter (owner, 2026-10-23).
const NF = { keys: "\uEC1A", pads: "\uEE32", rec: "\u{F0EC2}", idle: "\u{F0EC3}", left: "\uF053", right: "\uF054" };

// Fixed-width numbers (owner, 2026-10-23: Placeholders use leading zeros): the
// layout never shifts as a value changes.
const pad = (n, w) => String(Math.max(0, Math.round(n ?? 0))).padStart(w, "0");

// The looper's knobs (keys/knobs.py in nas-audio). LABEL: knob-menu (owner, 2026-11-15: Use knob 8 to cycle through the knob menus): knob 8 picks the page, knobs 1-7 do that page's jobs; each cell below is one job by name.
const KJOB = {
  master: { name: "Master vol", frac: (k) => (k.master ?? 50) / 100, val: (k) => `${pad(k.master ?? 50, 3)}%` },
  click: { name: "Click", frac: (k) => k.click / 127, val: (k) => (k.click ? `${pad(k.click, 3)}/127` : "off"), dim: (k) => !k.click },
  tempo: { name: "Tempo", frac: (k) => (k.tempo - 40) / 160, val: (k) => `${pad(k.tempo, 3)} BPM` },
  bars: { name: "Loop length", frac: (k) => [1, 2, 4, 8].indexOf(k.bars) / 3, val: (k) => `${pad(k.bars, 2)} bars` },
  sound: { name: "Sound", frac: (k) => (k.raw?.["28"] ?? 0) / 127, val: (k) => k.sound ?? "Clean guitar" },
  loops: { name: "Loops vol", frac: (k) => (k.loops ?? 100) / 100, val: (k) => `${pad(k.loops ?? 100, 3)}%` },
  teca: { name: "Teca vol", frac: (k) => (k.teca ?? 100) / 100, val: (k) => `${pad(k.teca ?? 100, 3)}%` },
  ring: { name: "Duration", frac: (k) => k.ring / 127, val: (k) => `${pad(k.ring, 3)}/127` },
  feel: { name: "Human feel", frac: (k) => (k.feel ?? 0) / 100, val: (k) => ((k.feel ?? 0) ? `${pad(k.feel, 3)}%` : "grid") },
  key: { name: "Key lock", frac: (k) => (k.lock_key == null ? 0 : (k.lock_key + 1) / 12), val: (k) => k.lock_name ?? "off" },
  scale: { name: "Lock scale", frac: (k) => (k.raw?.["127"] ?? 0) / 127, val: (k) => k.lock_scale ?? "minor" },
  mic1: { name: "Mic 1 vol", frac: (k) => (k.mic1 ?? 0) / 100, val: (k) => `${pad(k.mic1 ?? 0, 3)}%` },
  mic2: { name: "Mic 2 vol", frac: (k) => (k.mic2 ?? 0) / 100, val: (k) => `${pad(k.mic2 ?? 0, 3)}%` },
  rate: { name: "Teca tempo", frac: (k) => (k.rate ?? 1) - 0.5, val: (k) => `x${(k.rate ?? 1).toFixed(2)}` },
  offset: { name: "Beat offset", frac: (k) => k.offset ?? 0, val: (k) => `${(k.offset ?? 0).toFixed(2)} beat` },
  // LABEL: layer-shift: slides the highlighted layer round its loop (looper.py), the whole turn = the whole loop
  shift: { name: "Layer shift", frac: (k) => (k.shift ?? 0) / 127, val: (k) => `${pad(k.shift ?? 0, 3)}/127` },
  // LABEL: loop-cursor: where the playhead jumps (looper.py), a bar of the loop or song
  cursor: { name: "Cursor", frac: (k) => (k.cursor ?? 0) / 127, val: (k) => `bar ${pad(k.cursor_bar ?? 1, 2)}` },
};
// knobs.py PAGES, knobs 1-7 (null = free); knob 8 is always the page picker
const KPAGES = {
  Play: ["master", "click", "tempo", "bars", "sound", "loops", "teca"],
  Shape: ["ring", "feel", "key", "scale", "sound", "mic1", "mic2"],
  Sync: ["rate", "offset", "shift", "cursor", null, null, null],
};
const knobCell = (k, n) => {
  const pages = k?.pages ?? Object.keys(KPAGES), name = k?.page_name ?? "Play";
  if (n === 8) {
    return { name: "Page", frac: () => (pages.length > 1 ? (k?.page ?? 0) / (pages.length - 1) : 0), val: () => name };
  }
  const j = (KPAGES[name] ?? KPAGES.Play)[n - 1];
  return j ? KJOB[j] : null;
};

// LABEL: tv-knobs (owner, 2026-11-15: Cursor scrolling is still laggy): nas-tv sends a knob turn as its own small
// event; the knobs read it first, the whole app's copy until the first one arrives
const [knobsLive, setKnobsLive] = createSignal(null);

function Loops(props) {
  const l = () => props.app.loops;
  const k = () => knobsLive() ?? l()?.knobs;
  // LABEL: sound-list (owner, 2026-11-14: Knob 5: show the sound list while scrolling; it's long): each turn of knob 5 to a new sound shows the whole list, that one marked,
  // for 2 s after the last turn. Not on opening Loops: only a change after the first value counts.
  const [soundList, setSoundList] = createSignal(null);
  let lastSound, soundTimer;
  createEffect(() => {
    const v = k()?.sound;
    if (v && lastSound !== undefined && v !== lastSound) {
      setSoundList(v); clearTimeout(soundTimer); soundTimer = setTimeout(() => setSoundList(null), 2000);
    }
    if (v) lastSound = v;
  });
  onCleanup(() => clearTimeout(soundTimer));
  // LABEL: loop-cursor (owner, 2026-11-15: The cursor changes instantly on scroll; the playback cursor can follow later): the knob's bar (knobs.py cursor_bar, at once) is a bright line over the lanes
  // while it turns and 1.5 s after; the looper seeks when the knob rests and the playhead follows.
  const [seekBar, setSeekBar] = createSignal(null);
  let lastSeek, seekTimer;
  createEffect(() => {
    const b = k()?.cursor_bar;
    if (b != null && lastSeek !== undefined && b !== lastSeek) {
      setSeekBar(b); clearTimeout(seekTimer); seekTimer = setTimeout(() => setSeekBar(null), 1500);
    }
    if (b != null) lastSeek = b;
  });
  onCleanup(() => clearTimeout(seekTimer));
  const bpm = () => l()?.bpm ?? 100;
  const snap = () => l()?.snap ?? 2;
  const beatLen = () => 60 / bpm();
  const gridStep = () => [1, 2, 4, 8, 16, 32, 64].find((st) => (bars() * 4 * snap()) / st <= 100) ?? 128;   // LABEL: grid-thin
  // THE CURSOR IS ALWAYS THERE (owner, 2026-10-22): it sweeps the loop, or
  // while recording the take, or before any loop the length knob 4 has set,
  // on the click's bar grid. It is the beat display too.
  const bars = () => l()?.bars ?? 2;
  const span = () => l()?.length || bars() * 4 * beatLen();
  // SMOOTH (owner, 2026-10-22: p95 hiccups (frame-time spikes)): the cursor is a CSS animation,
  // run by the compositor, not by JavaScript per frame, so state updates and
  // re-renders cannot make it skip. It restarts only when the loop's start or
  // length changes, at the right phase (a negative delay).
  const recording = () => !!l()?.recording;
  const mode = (i) => l()?.modes?.[i] ?? "on";
  const gain = (i) => l()?.gains?.[i] ?? 1;
  const sweep = createMemo(() => {
    const len = span(), st = l()?.start ?? 0;
    return { key: `${st}:${len}`, len, phase: (((Date.now() / 1000 - st) % len) + len) % len };
  }, undefined, { equals: (a, b) => a.key === b.key });
  // Lanes are kept by their content, so a state update rebuilds none that did
  // not change.
  const layerKeys = createMemo(() => (l()?.layers ?? []).map((n) => JSON.stringify(n)));
  // LABEL: lane-order: highest-sounding layer on top (nas-tv apps.lane_order; Up/Down walk the same order).
  const shown = createMemo(() => {
    const ks = layerKeys(), o = props.app.order;
    const idx = Array.isArray(o) && o.length === ks.length ? o : ks.map((_, i) => i);
    return idx.map((i) => `${i}|${ks[i]}`);
  });
  const liveKey = createMemo(() => (recording() ? JSON.stringify(l()?.live ?? []) : null));
  // LABEL: note-flash (owner, 2026-11-14: Items flash while they're firing):
  // each frame, the notes under the cursor get `on` (the sweep's own clock: start + phase), changed only on a change.
  let flashRaf, root;
  const flash = () => {
    flashRaf = requestAnimationFrame(flash);
    const s = l(); if (!s || !root) return;
    const len = span(), pos = (((Date.now() / 1000 - (s.start ?? 0)) % len) + len) % len;
    for (const el of root.querySelectorAll(".looplane:not(.pass) .loopnote")) {
      const on = pos >= +el.dataset.s && pos < +el.dataset.e;
      if (on !== el.classList.contains("on")) el.classList.toggle("on", on);
    }
  };
  flashRaf = requestAnimationFrame(flash);
  onCleanup(() => cancelAnimationFrame(flashRaf));
  const lane = (notes, live, i) => {
    const keys = notes.map((n) => n[2]);
    const lo = Math.min(...keys, 127), hi = Math.max(...keys, 0);
    // LABEL: lane-zoom (owner, 2026-11-14: Notes are hard to tell apart: each layer's view is zoomed out): a lane spans its own notes plus one step each side, at least 5, so a step reads as a step.
    const range = Math.max(4, hi - lo), padK = (range - (hi - lo)) / 2;   // a lane of one note sits in the middle
    // Channel 10 (index 9) is the pads' drums; the keys play guitar.
    const drums = notes.filter((n) => n[3] === 9).length, tuned = notes.length - drums;
    return (
      <div class={`looplane ${live ? "pass" : ""} ${live && recording() ? "live" : ""}`}
        classList={{ focus: live ? props.app.sel === (l()?.modes?.length ?? 0) : i() === props.app.sel,   /* LABEL: new-lane */
          off: !live && mode(i()) === "off",
          muted: !live && mode(i()) === "on" && l()?.modes?.includes("alone"), alone: !live && mode(i()) === "alone" }}
        data-sel={live ? undefined : i()} data-owner={live ? undefined : "/app"}>
        <Show when={!live && (mode(i()) !== "on" || gain(i()) !== 1 || i() === props.app.sel)}>
          <span class="lanemode">
            {/* With a note picked, what the Akai's keys will do to it. */}
            <Show when={i() === props.app.sel && props.app.note}>
              <b class="keymode">keys {props.app.keymode === "add" ? "add on top" : "replace"}</b>
            </Show>
            <Show when={mode(i()) !== "on"}>{mode(i())} </Show>
            <span class="lanevol"><span style={{ width: `${(gain(i()) / 2) * 100}%` }} /></span>
            {pad(gain(i()) * 100, 3)}%
          </span>
        </Show>
        {/* What was played: the keys by their instrument (LABEL: lane-instrument; owner, 2026-11-14: show the track's instrument in its title, not a generic 'keyboard'), the pads as Pads (2026-10-23). */}
        <Show when={!live}><span class="lanesound">
          {shown().findIndex((x) => x.startsWith(`${i()}|`)) + 1}{"  "}{/* LABEL: lane-number (owner, 2026-11-15: layers get a number prefix; no leading 0 needed): its place on screen, A to Z (nas-tv lane-order) */}
          <Show when={tuned}><span class="nfi">{NF.keys}</span> {l()?.sounds?.[i()] || "Keyboard"}</Show>
          <Show when={tuned && drums}>{"  "}</Show>
          <Show when={drums}><span class="nfi">{NF.pads}</span> Pads</Show>
          {/* LABEL: source-credit (owner, 2026-11-19: Credit the original maker on everything; the maker beats the label):
              who made the sound, from the credits tool via the match file */}
          <Show when={l()?.match?.credits?.[i()]}><span class="lanecredit">{"  "}{l()?.match?.credits?.[i()]}</span></Show>
        </span></Show>
        <div class="laneicons">
          <Show when={tuned}><Icon name="guitar" /></Show>
          <Show when={drums}><Icon name="metronome" /></Show>
        </div>
        <For each={notes}>
          {(n) => (
            <div class="loopnote" data-s={n[0]} data-e={n[0] + Math.max(n[1], 0.08)} classList={{ picked: !live && i() === props.app.sel && !!props.app.note && n[2] === props.app.note[1] && Math.abs(n[0] - props.app.note[0]) < 0.01 }} style={{
              left: `${(n[0] / span()) * 100}%`, width: `${Math.max(0.4, (n[1] / span()) * 100)}%`,
              /* LABEL: lane-fill (owner, 2026-11-14: Notes fill the whole range; the range is dynamic):
                 the lane's lowest to highest note spans its height (6-88%), the label rides over the top */
              bottom: `${((n[2] - lo + padK) / range) * 82 + 6}%` }} />
          )}
        </For>
      </div>
    );
  };
  return (
    <div class="appscreen loops" ref={root} classList={{ recording: recording() }}>
      {/* LAYOUT (owner, 2026-10-23): one padding everywhere; a top bar of the
          icon (left), the header (middle) and the knobs 4 x 2 (right); the
          rest is lanes. */}
      <div class="looptop">
        <div class="loopmid">
          {/* LABEL: loops-cards (owner, 2026-11-15: Top-left line: remove the record icon, layer count, bar count, BPM and the rest): the card is the Song and Beat rows only, cells like the knobs'. */}
          {/* The Song (vocal takes) and Sample (mic into a sound) rows went (owner, 2026-11-14: Remove the mic inputs from teca; that feature needs much more work): the lanes take their space. */}
          {/* THE PROJECT (owner, 2026-10-23): Up past the first layer (drawn next to
              the lanes, so the order on screen is the order Up goes); left/right
              switch beats, OK starts a new one. Everything autosaves. */}
          {/* LABEL: beat-song (owner, 2026-11-15: An easy UI to edit the base: cut whole parts, e.g. drop the 808 for a few bars): the SONG row, above
              the Beat row (Up goes there). On a loop: OK makes its song (arranged) or opens it. On a song: the Base
              cell (OK opens the loop: the song follows it), then base layers x passes, a dark cell is a muted pass;
              arrows move, OK mutes or brings back, Prev/Next jump 8 bars. nas-tv apps.py moves the cursor. */}
          <div class="projrow pick songrow" classList={{ focus: props.app.sel === -2 }} data-sel={-2} data-owner="/app">
            <span class="projlabel">Song</span>
            <Show when={l()?.song} fallback={
              <span class="songhint">{l()?.has_song ? `OK: open ${l()?.project} song` : "OK: make a song from this beat"}</span>}>
              {(sg) => {
                const rows = () => (props.app.order ?? []).filter((i) => i < sg().nbase);
                const cut = (i, p) => (sg().mutes?.[String(i)] ?? []).includes(p);
                const part = (i, p) => sg().partial?.[String(i)]?.[String(p)] != null;   // only some notes (lead-in, outro)
                const block = () => Math.max(1, Math.round(8 / Math.max(1, (l()?.bars ?? 1) / sg().passes)));
                const on = () => props.app.sel === -2;
                return (
                  <>
                    <span class="songbase" classList={{ cur: on() && props.app.scol < 0 }}>Base: {sg().base}</span>
                    <div class="songgrid">
                      <For each={rows()}>
                        {(i) => (
                          <div class="sgrow" classList={{ off: l()?.modes?.[i] === "off", cur: on() && props.app.srow === i }}>
                            <For each={Array.from({ length: sg().passes }, (_, p) => p)}>
                              {(p) => <div class="sgcell" classList={{ mute: cut(i, p), part: part(i, p), blk: p > 0 && p % block() === 0,
                                cur: on() && props.app.srow === i && props.app.scol === p }} />}
                            </For>
                          </div>
                        )}
                      </For>
                    </div>
                  </>
                );
              }}
            </Show>
          </div>
          <div class="projrow pick" classList={{ focus: props.app.sel === -1 }} data-sel={-1} data-owner="/app">
            <span class="projlabel">Beat</span>
            <span class="projarrow nfi">{NF.left}</span>
            <span class="projname">{l()?.project ?? "-"}</span>
            <span class="projarrow nfi">{NF.right}</span>
            <span class="projcount">{pad((l()?.projects?.indexOf(l()?.project) ?? -1) + 1, 2)}/{pad(l()?.projects?.length, 2)}</span>
            {/* LABEL: keys-rolands: the full effect of each key (owner, 2026-12-05: UX rule 1: show the full effect of an action): the speaker path is always shown, live; focused, the row says what OK and PgUp/PgDn do */}
            <span class="projpath" classList={{ on: !!l()?.rolands }}>
              {l()?.routing ? "switching..." : l()?.rolands ? "All speakers" : spk().rear}
            </span>
            <span class="projnew" classList={{ hidden: props.app.sel !== -1 }}>OK: new beat{l()?.routing ? "" : l()?.rolands ? ` | PgDn: ${spk().rear} only` : " | PgUp: all speakers"}</span>
          </div>
        </div>
        {/* THE KNOB BANK (owner, 2026-10-23): it follows the pads' Bank A/B,
            known on the next pad hit. Each switch flashes its name over them (keyed: every switch replays it); no
            page is coloured (owner, 2026-11-15: Don't highlight pages 2 and beyond). Knob numbers run on past 8 (LABEL:
            knob-number; owner: 16 would be the first of the 3rd page): knob 8 is the page knob, page 2 is 9-15, page 3 16-22. */}
        <div class="knobside">
        <Show when={k()?.page_name} keyed>
          {(name) => <div class="kbankflash">{name}</div>}
        </Show>
        <Show when={soundList()}>
          <div class="ksoundlist" style={{ "--rows": Math.ceil((k()?.sounds?.length || 1) / 4) }}>   {/* LABEL: sound-list: 4 columns, rows as needed */}
            <For each={k()?.sounds ?? []}>{(n) => <div classList={{ cur: n === soundList() }}>{n}</div>}</For>
          </div>
        </Show>
        <div class="knobgrid">
          <For each={[1, 2, 3, 4, 5, 6, 7, 8]}>
            {(n) => {
              const kn = () => knobCell(k(), n);
              return (
                <div class="kcell" classList={{ off: !kn() || !!(kn().dim && k() && kn().dim(k())) }}>
                  <span class="kname"><i>{n === 8 || !k()?.page ? n : k().page * 7 + n + 1}</i>{kn() ? kn().name : "free"}</span>
                  <div class="knobbar"><div style={{ width: `${kn() && k() ? kn().frac(k()) * 100 : 0}%` }} /></div>
                  <span class="kval">{kn() ? (k() ? kn().val(k()) : "-") : ""}</span>
                </div>
              );
            }}
          </For>
        </div>
        </div>
      </div>
      <div class="looplanes">
        {/* LABEL: loops-match-view (owner, 2026-11-19: Show what's being built so I can steer it; loops are the interface): the open song's score against its target (nas-tv MATCH_DIR), one cell per pass across
            the song (bright = close, dark = off), under the same cursor sweep as the lanes. */}
        <Show when={l()?.match}>{(m) => (
          <div class="matchbar">
            <span class="matchtext"><b>{m().overall}%</b>{`  vs ${m().ref ?? "target"}   `}
              {Object.entries(m().parts ?? {}).map(([n, v]) => `${n} ${Math.round(v)}`).join("   ")}</span>
            <div class="matchstrip">
              <For each={m().perbar ?? []}>{(v) => <span style={{ opacity: Math.max(0.08, Math.min(1, (v - 40) / 60)) }} />}</For>
            </div>
          </div>
        )}</Show>
        <div class="lanestack">
        {/* The grid: a line per snap point (the looper's SNAP per beat: notes
            land on them), stronger per beat, strongest per bar. LABEL: grid-thin (owner, 2026-11-15: Remove about 75% of the vertical background lines): every 2nd, 4th ... line while there would be over 100,
            so a 184-bar song shows one line per 2 bars and a 2-bar loop keeps every line. */}
        <For each={Array.from({ length: Math.floor((bars() * 4 * snap() - 1) / gridStep()) }, (_, i) => (i + 1) * gridStep())}>
          {(i) => <div class={i % (4 * snap()) === 0 ? "barline" : i % snap() === 0 ? "beatline" : "halfline"} style={{ left: `${(i / (bars() * 4 * snap())) * 100}%` }} />}
        </For>
        <For each={shown()}>{(key) => { const at = key.indexOf("|"), i = +key.slice(0, at); return lane(JSON.parse(key.slice(at + 1)), false, () => i); }}</For>
        <Show when={seekBar()}>{(b) => <div class="seekmark" style={{ left: `${((b() - 1) / bars()) * 100}%` }} />}</Show>
        {/* This pass, being written as the cursor goes; kept when it comes round. */}
        {/* Always there, recording or not, so the lanes never resize. */}
        <Show when={liveKey() ?? "[]"} keyed>{(key) => lane(JSON.parse(key), true)}</Show>
        {/* A full-width track slid by % of its own width (the TV's WPE 2.36 has
            no container units); the cursor is its left edge. */}
        <Show when={sweep()} keyed>
          {(w) => (
            <div class="headtrack" style={{ "animation-duration": `${w.len}s`, "animation-delay": `${-w.phase}s` }}>
              <div classList={{ loophead: true, rec: recording() }} />
            </div>
          )}
        </Show>
      </div>
        </div>
    </div>
  );
}

// THE ACTIONS LIST (owner, 2026-10-21: Info opens an action list for the current item, like iOS teca): ItemActionsSheet's TV rows. nas-tv
// actions.py owns the rows and the choice; the page draws and names the item.
// The side menu's rows (the slide-in sheet and the song panel's action card):
// the item's own rows, then its sections, each opened by a small heading
// (Now playing, Apps, Looks; nas-tv menu_rows). A row Left/Right turns
// (volume, background) shows its arrows.
// IN COLUMNS (owner, 2026-11-01: The menu shows sections side by side in columns): the item's rows, then one column per
// section, split where nas-tv's columns() splits them (a row with a heading).
function ActRows(props) {
  // Grouped by each row's column (nas-tv actions.columns: the item's rows and
  // Loop/Sleep, then Apps with Looks under them); each column's label sits
  // under it, at its foot (owner, 2026-11-01).
  const cols = () => {
    const out = [];
    (props.rows || []).forEach((r, i) => {
      const c = props.columns ? (r.col ?? 0) : 0;
      (out[c] || (out[c] = [])).push([r, i]);
    });
    return out.filter(Boolean);
  };
  // Rows are updated IN PLACE (Index, by position): every key press re-sends
  // the rows, and rebuilding them reset each column's slide for a frame, a
  // twitch on every move (owner, 2026-11-01: It twitches even when no scroll is needed).
  const row = (item) => {
    const r = () => item()[0], i = () => item()[1], on = () => i() === props.sel;
    return (
      <div class="actrow" classList={{ on: !!r().on, pending: !!r().pending, focus: on(), gap: !!r().gap && !!props.columns, editing: on() && !!props.editing }}
           data-sel={i()} data-owner="/actions">
        {/* LABEL: song-rate (Chaos): a liked song's Like bar, the same size, in three parts: the heart with the
            rating (OK: unlike), -1, +1; Left/Right pick one, it fills with the accent (nas-tv actions.py rated). */}
        <Show when={r().rate != null} fallback={<>
          <Icon name={r().icon} class="acticon" />
          <span class="actname">{r().title}</span>
        </>}>
          <div class="actsegs">
            <div class="actseg" classList={{ sel: on() && r().seg === 0 }}><Icon name="heart" class="acticon" /><span class="actrate">{r().rate}</span></div>
            <div class="actseg" classList={{ sel: on() && r().seg === 1 }}><Icon name="minus" class="acticon" /></div>
            <div class="actseg" classList={{ sel: on() && r().seg === 2 }}><Icon name="plus" class="acticon" /></div>
          </div>
        </Show>
        {/* A Left/Right row shows its arrows only once OK has entered it. */}
        <Show when={r().adjust && on() && props.editing}><Icon name="caretLeft" class="actmore" /><Icon name="caretRight" class="actmore" /></Show>
        <Show when={r().adjust && !(on() && props.editing)}><span class="actok">OK</span></Show>
        <Show when={r().more}><Icon name="caretRight" class="actmore" /></Show>
      </div>
    );
  };
  const offs = {};   // each column's slide, kept apart from the DOM
  // THE HIGHLIGHT GLIDES (owner, 2026-11-01: Menu transitions are smooth too): one ring, moved by transform (and sized) to the focused row,
  // 160 ms; the rows' own focus ring is hidden while it does the job.
  let box, ring, timers = [];
  // Measured in the list's own layout (offsets, minus a column's scroll), not
  // screen rects: the sheet sliding in or widening moved the rects and the
  // ring landed off (owner, 2026-11-01: The slide offset can get messed up).
  // Re-measured for 300 ms after a change and whenever the list resizes.
  // LAZY SCROLL (owner, 2026-11-01: Scroll only when needed, with the same bounce as elsewhere): a column's rows slide (transform,
  // the strip's 450 ms house ease) only when the chosen row would be cut off,
  // and only as far as it takes; the ring rides the same move.
  const measure = () => {
    const el = box && box.querySelector(".actrow.focus");
    if (!el || !ring) return;
    const inner = el.closest(".actinner"), view = el.closest(".actcolrows");
    const k = inner ? inner.dataset.col : "0";
    let off = offs[k] || 0, moved = false;
    // LABEL: act-scroll: one list (Add to playlist) has no column box, so the
    // list itself is the window; reading the column's 0 height slid the rows
    // off and left the ring on row 1 (owner, 2026-11-08: Add-to-playlist doesn't scroll properly).
    const viewH = (view && view.clientHeight) || box.clientHeight;
    if (inner) {
      const top = el.offsetTop, bottom = top + el.offsetHeight + (el.nextElementSibling?.classList.contains("actfoot") ? el.offsetHeight : 0);
      if (top < off) { off = top; moved = true; }
      else if (bottom > off + viewH) { off = Math.max(0, bottom - viewH); moved = true; }
      if (moved) { offs[k] = off; inner.style.transform = `translateY(${-off}px)`; }
    }
    let x = 0, y = 0;
    for (let n = el; n && n !== box; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    y -= off;
    const first = !ring.style.width;
    ring.style.transition = first ? "none" : moved ? "transform 450ms var(--card-ease), width 160ms var(--card-ease), height 160ms var(--card-ease), translate 200ms var(--card-ease)" : "";
    Object.assign(ring.style, { width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`, transform: `translate(${x}px, ${y}px)` });
    if (first) requestAnimationFrame(() => { ring.style.transition = ""; });
  };
  // THE BUMP: a press past an end nudges the column (and the ring with it)
  // that way and springs back, like the volume's "Max" bump.
  // Only a NEW bump plays: every update re-sends the last one, and replaying it
  // was a twitch on every move (owner, 2026-11-01: The end bump shows when it isn't needed).
  let bumpSeen = untrack(() => props.bump?.n || 0), bumpRelease, bumpAt = 0;
  createEffect(() => {
    const b = props.bump;
    if (!b?.n || !box || b.n === bumpSeen) return;
    bumpSeen = b.n;
    const col = box.querySelector(".actrow.focus")?.closest(".actcol");
    // Away from the press, as if the end pushed back (owner, 2026-11-01: Flip the direction of the end bump).
    const v = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[b.dir] || [0, 0];
    // HELD, IT HOLDS (owner, 2026-11-01: Holding at the end keeps the animation held): the push stays while the remote keeps
    // repeating the key and springs back 300 ms after the last repeat. The
    // CSS translate property, apart from the transforms the rows already use.
    // (The ring's translate eases in its CSS; its inline transition belongs to its glide.)
    if (col) col.style.transition = "translate 120ms cubic-bezier(.2, .8, .3, 1)";
    for (const el of [col, ring]) if (el) el.style.translate = `${v[0] * 1.2}vh ${v[1] * 1.2}vh`;
    // One press springs back at once (owner, 2026-11-01: Faster feedback for a single click); presses close together (a held key)
    // keep it pushed until 300 ms after the last.
    const now = performance.now(), held = now - bumpAt < 700;
    bumpAt = now;
    clearTimeout(bumpRelease);
    bumpRelease = setTimeout(() => {
      if (col) col.style.transition = `translate ${held ? 280 : 180}ms var(--card-ease)`;
      for (const el of [col, ring]) if (el) el.style.translate = "0 0";
    }, held ? 300 : 110);
  });
  onCleanup(() => clearTimeout(bumpRelease));
  createEffect(() => {
    props.sel; props.rows; props.editing;
    timers.forEach(clearTimeout);
    timers = [0, 60, 160, 320].map((ms) => setTimeout(() => requestAnimationFrame(measure), ms));
  });
  onMount(() => {
    const ro = new ResizeObserver(() => measure()); ro.observe(box);
    onCleanup(() => ro.disconnect());
  });
  onCleanup(() => timers.forEach(clearTimeout));
  return (
    <div class="actrows" classList={{ actcols: !!props.columns }} ref={box}>
      <div class="actring" ref={ring} classList={{ editing: !!props.editing }} />
      {/* Each group's label right under its own rows (owner, 2026-11-01: The 'Apps' label shows below its column): the
          first column's under its rows, Apps under the apps, Looks under looks. */}
      <Index each={cols()}>{(col, k) => (
        <div class="actcol">
          <div class="actcolrows"><div class="actinner" data-col={k}
               ref={(el) => { el.style.transform = `translateY(${-(offs[k] || 0)}px)`; }}>
            <Index each={col()}>{(item, j) => {
              const name = () => item()[0].grp || props.labels?.[0];
              const last = () => { const next = col()[j + 1]?.[0]; return !next || (next.grp || props.labels?.[0]) !== name(); };
              return <>{row(item)}<Show when={props.columns && name() && last()}><div class="actfoot">{name()}</div></Show></>;
            }}</Index>
          </div></div>
        </div>
      )}</Index>
    </div>
  );
}

function Actions(props) {
  const a = () => props.a;
  const [clock, setClock] = createSignal(new Date());
  const t = setInterval(() => setClock(new Date()), 1000);
  onCleanup(() => clearInterval(t));
  const g = () => a().glance || {};
  const stat = (label, v, warn, unit = "%") => (
    <div class="gstat" classList={{ warn: v != null && v >= warn }}>
      <span class="glabel">{label}</span><span class="gval">{v == null ? "---" : pad(v, 3)}{unit}</span>
    </div>
  );
  // THE MENU WIDENS AS A REVEAL (owner, 2026-11-01: The new third column animates in): after the columns change, the sheet's new
  // edge is uncovered by a clip opening to the right (260 ms, house ease);
  // narrowing, the sheet keeps its width while the clip closes, then lets go.
  // Clip only: nothing reflows during the move.
  let sheet, lastW = 0, ncols = 0;
  createEffect(() => {
    const n = new Set((a().rows || []).map((r) => r.col ?? 0)).size;
    // Measured at once, before the browser paints: a frame later, a narrowing
    // sheet would flash narrow before the clip took over.
    queueMicrotask(() => {
      if (!sheet) return;
      const w = sheet.getBoundingClientRect().width;
      if (lastW && n !== ncols && Math.abs(w - lastW) > 4) {
        const ease = { duration: 260, easing: "cubic-bezier(.22, 1.04, .36, 1)" };
        if (w > lastW) {
          markMoving(300);
          sheet.animate([{ clipPath: `inset(0 ${w - lastW}px 0 0)` }, { clipPath: "inset(0 0 0 0)" }], ease);
        } else {
          markMoving(300);
          sheet.style.minWidth = `${lastW}px`;
          sheet.animate([{ clipPath: "inset(0 0 0 0)" }, { clipPath: `inset(0 ${lastW - w}px 0 0)` }], ease)
            .finished.finally(() => { sheet.style.minWidth = ""; });
        }
      }
      lastW = w; ncols = n;
    });
  });
  return (
    <div class="actscreen">
      <div class="actsheet" ref={sheet}>
        {/* Nothing highlighted: the head is the time and the box's vitals
            (the old app menu's quick glance, owner 2026-10-23). */}
        <Show when={!a().item.hid}>
          <div class="glance">
            <div class="gclock">{clock().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>
            <div class="gdate">{clock().toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}</div>
            <div class="gstats">
              {stat("CPU", g().cpu, 85)}{stat("RAM", g().ram, 85)}{stat("Temp", g().temp, 80, "\u00b0C")}
              {stat("Media disk", g().raid, 90)}{stat("System disk", g().system, 90)}
            </div>
          </div>
        </Show>
        <Show when={a().item.hid}><div class="acthead">
          <img class="actart" src={a().item.art} />
          <div class="acttext">
            <div class="acttitle">{a().item.title}</div>
            <div class="actsub">{a().page === "playlists" ? "Add to playlist" : a().item.subtitle}</div>
          </div>
        </div></Show>
        <ActRows rows={a().rows} sel={a().sel} columns={a().page !== "playlists"} labels={a().labels} editing={a().editing} bump={a().bump} />
        <Show when={a().note}><div class="actnote">{a().note}</div></Show>
      </div>
    </div>
  );
}

// The cursor: a ring that follows the air mouse and fades 3 s after it stops.
const HOVERS = ".sfopt, .audio-choice, .obtn, .mbtn, .showall, .row, .minibar, .searchfield, .sectionhead";
function Cursor(props) {
  return (
    <Show when={props.c.shown}>
      <div class="cursor" style={{ transform: `translate(${props.c.x}px, ${props.c.y}px)` }} />
      {/* LABEL: debug-pick: what OK would pick, outlined, its breadcrumbs above it */}
      <Show when={props.c.pick}>
        <div class="debugpick" classList={{ picked: props.c.picked }} style={{ transform: `translate(${props.c.pick.x}px, ${props.c.pick.y}px)`,
          width: `${props.c.pick.w}px`, height: `${props.c.pick.h}px` }}><span>{props.c.pick.crumbs}</span></div>
      </Show>
    </Show>
  );
}

// LABEL: debug-pick (owner, 2026-12-04: With the pointer on the TV, selecting a card or item logs the selection so it can be inspected.; like razautoservice.com's x inspect mode, raz-debug). With
// the air mouse showing, the thing under it is outlined with its breadcrumbs; OK logs it to nas-tv ("debug pick: ...")
// instead of pressing it. The breadcrumbs name each meaningful box from the screen down to the item.
const PICKS = "[data-hid], [data-card], [data-title], .row, .songcard, .column, .panel, .minibar, .sectionhead, .obtn, .mbtn, .showall, .searchfield, .sfopt";
function pickAt(x, y) {
  const under = document.elementFromPoint(x, y);
  const el = under?.closest(PICKS) ?? under;
  if (!el || el === document.body || el === document.documentElement) return null;
  const crumbs = [];
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const d = n.dataset ?? {};
    const name = d.hid ? `${n.classList[0] ?? "item"} ${d.hid}` : d.card ? `card ${d.card}` : d.title ? `${n.classList[0] ?? "box"} '${d.title}'`
      : ["panel", "section", "viewport", "minibar", "list", "searchbar", "app", "menu"].find((c) => n.classList.contains(c));
    if (name) crumbs.unshift(name);
  }
  const r = el.getBoundingClientRect();
  const text = (el.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  return { el, x: r.left, y: r.top, w: r.width, h: r.height, crumbs: crumbs.join(" > ") || el.tagName.toLowerCase(), text };
}

// A card-coloured stand-in that moves between two rectangles (450 ms, the
// song panel's curve), then fades; retarget() starts its move later.
// A card fades in two steps (owner, 2026-10-26: Content fades first, then the card; reverse for showing): out, its contents then the card; in,
// the card then its contents, each half the time. Resolves when done.
function fadeCards(root, show, ms, delay = 0) {
  const half = { duration: ms / 2, easing: "ease", fill: "both" };
  const runs = [];
  for (const card of root.querySelectorAll(".column, .minibar")) {
    const [a, b] = show ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }];
    runs.push(card.animate([a, b], { ...half, delay: delay + (show ? 0 : ms / 2) }));
    for (const kid of card.children)
      runs.push(kid.animate([a, b], { ...half, delay: delay + (show ? ms / 2 : 0) }));
  }
  return Promise.all(runs.map((r) => r.finished.then(() => show && r.cancel()))).catch(() => {});
}

// TRANSFORM ONLY, THE SONG PANEL'S WAY (its card move, ui.md "motion is
// perfect"; owner, 2026-10-26: first, see the music cards implementation): the
// stand-in is cut in nine. The four rounded corners only slide, the four edges
// slide and stretch along their length, the middle stretches both ways; a
// plain colour stretches pixel-perfectly, so the corners never deform and no
// frame resizes a box (the old one-box ghost animated left/top/width/height).
// It sits at the target and starts transformed back to `from`.
function ghost(from, to, done) {
  const g = document.createElement("div");
  g.className = "ghostcard";
  document.body.appendChild(g);
  const R = Math.round(window.innerHeight * 0.026);   // --r-card (2.6vh), whole pixels so seams land on pixel edges
  const ease = { duration: 450, easing: "cubic-bezier(.2,.7,.2,1)", fill: "both" };
  const go = (target) => {
    const a = from, b = target;
    const iw = b.width - 2 * R, ih = b.height - 2 * R;
    const sx = (a.width - 2 * R) / iw, sy = (a.height - 2 * R) / ih;
    const L = a.left - b.left, T = a.top - b.top;
    const Rt = a.left + a.width - (b.left + b.width), B = a.top + a.height - (b.top + b.height);
    g.replaceChildren();
    // [left, top, width, height, start transform, outward sides (t r b l)]
    const parts = [
      [0, 0, R, R, `translate(${L}px, ${T}px)`, "1001"],
      [R + iw, 0, R, R, `translate(${Rt}px, ${T}px)`, "1100"],
      [R + iw, R + ih, R, R, `translate(${Rt}px, ${B}px)`, "0110"],
      [0, R + ih, R, R, `translate(${L}px, ${B}px)`, "0011"],
      [R - 0.5, 0, iw + 1, R, `translate(${L}px, ${T}px) scaleX(${sx})`, "1000"],
      [R - 0.5, R + ih, iw + 1, R, `translate(${L}px, ${B}px) scaleX(${sx})`, "0010"],
      [0, R - 0.5, R, ih + 1, `translate(${L}px, ${T}px) scaleY(${sy})`, "0001"],
      [R + iw, R - 0.5, R, ih + 1, `translate(${Rt}px, ${T}px) scaleY(${sy})`, "0100"],
      [R - 0.5, R - 0.5, iw + 1, ih + 1, `translate(${L}px, ${T}px) scale(${sx}, ${sy})`, "0000"],
    ];
    Object.assign(g.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
    // EACH OUTER PIECE CASTS ITS OWN SIDE OF THE SHADOW, clipped to that side
    // so no two overlap (one filter round all nine darkened while it moved;
    // owner, 2026-10-26: it darkens during the transition). Its shadow box
    // runs E past every inward side, so the clipped part is the shadow of one
    // long card edge: uniform, and a stretch along the edge cannot change it.
    const E = Math.round(window.innerHeight * 0.05);
    const runs = parts.map(([x, y, w, h, t, out]) => {
      const [ot, or, ob, ol] = [...out].map((c) => c === "1");
      const d = document.createElement("div");
      Object.assign(d.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      if (out !== "0000") {
        const sh = document.createElement("div");
        sh.className = "gsh";
        Object.assign(sh.style, {
          left: `${ol ? 0 : -E}px`, top: `${ot ? 0 : -E}px`,
          width: `${w + (ol ? 0 : E) + (or ? 0 : E)}px`, height: `${h + (ot ? 0 : E) + (ob ? 0 : E)}px`,
          borderRadius: [ot && ol, ot && or, ob && or, ob && ol].map((c) => (c ? `${R}px` : "0")).join(" "),
        });
        // The colour may overlap half a pixel (no seam); the shadow may not,
        // or two shadows meet as a dark hairline: the shadow box is clipped
        // to the piece's own stretch of edge (an edge's overlap trimmed off).
        const corner = (ot || ob) && (ol || or);
        const trim = (outward, along) => (outward ? -E : E + (corner || !along ? 0 : 0.5));
        const lr = ot || ob;   // an edge along the top or bottom runs left-right
        sh.style.clipPath = `inset(${trim(ot, !lr)}px ${trim(or, lr)}px ${trim(ob, !lr)}px ${trim(ol, lr)}px)`;
        if (corner) d.style.background = "none";   // its shadow box paints the rounded colour
        else sh.style.background = "none";        // the piece paints the colour
        d.appendChild(sh);
      }
      g.appendChild(d);
      return d.animate([{ transform: t }, { transform: "none" }], ease);
    });
    return Promise.all(runs.map((x) => x.finished))
      // NO CROSSFADE: two cards half-seen at once stack their shadows (owner,
      // 2026-10-26: the shadows stack). The real card shows at once under
      // the stand-in in the same frame.
      .then(() => { done?.(); g.remove(); }, () => {});
  };
  if (from !== to) go(to);
  else {   // held still until retarget(): one plain card
    Object.assign(g.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
    const d = document.createElement("div");
    Object.assign(d.style, { inset: "0", borderRadius: `${R}px`, boxShadow: "0 0 2vh rgb(0 0 0 / 0.8)" });
    g.appendChild(d);
  }
  g.retarget = go;
  return g;
}

// LABEL: panel-out
// THE PANEL IRISES OUT INTO WHERE ITS SONG LANDS (owner, 2026-11-02: The songs panel is one whole card; it squeezes back to the material row in recently edited, which is the anchor.; "the screen shouldnt
// change, just the mask ... tom and jerry end credit zoom"; "its heavy so it
// needs to be slow ... the rounded corners will squeeze like a circle and be
// reduced to nothing"). The live panel stays mounted and is only masked
// (clip-path), so nothing inside moves or fades:
// 1. Home goes, unseen behind it, to Music's Recently updated card, first
//    row (newest first: where the song lands), while the panel's corners
//    round in to IRIS_R px: the panel becomes a card.
// 2. The rounded mask closes onto that row, revealing Home around it.
// 3. It shrinks to nothing on the row's middle.
const PAGE_T0 = Date.now();   // LABEL: panel-boot: when this page started
const BOOTING = new URLSearchParams(location.search).has("boot");   // LABEL: teca-bye: started from Chrome's boot page
const IRIS_R = 48;                     // the window's rounded inner corners, px
// THE BORDER IS THE CORNERS (owner, 2026-11-02: The corners are the mask; make them about 100 px wide.; "way thicker border, the thickness to fill the
// corners of the screen"): a black frame IRIS_EDGE px wide, square outside
// (it fills the screen's corners) and rounded inside, closing in with the mask.
const IRIS_EDGE = 100;
// The frame's outer edge rounds too, IRIS_R, and every step runs at one
// speed (owner, 2026-11-02: The outer edge is round too; no slowing at start or end).
// Slightly faster than the first try (owner, 2026-11-02: Make it slightly faster.; it was 1300, 1500, 450).
const IRIS_T = 550;                    // LABEL: iris-time. EVERY iris, in and out, one length (owner, 2026-11-03: In and out animations should be the same speed)
const IRIS_MS = [0, IRIS_T, 380];         // (no frame-in), close onto the row while Home moves, vanish (owner, 2026-11-03: 2x faster twice, 1900 -> 550, like IRIS_IN_MS)
const IRIS_IN_MS = [380, IRIS_T];         // out of the row, open to the panel (owner, 2026-11-03: speed up card transitions, then animation 2x: 1900 -> 1100 -> 550)

// A shape is the WINDOW (where the panel shows): {left, top, width, height,
// inner (its corner radius), edge (the black frame's width, OUTSIDE it)}.
// The clip is the window grown by the edge, its outer corners IRIS_R. On the
// full screen the frame sits just past the screen's edges, so the iris
// starts and ends on the panel's own rounded corners with nothing popping
// (owner, 2026-11-02: The first and last 5% are broken); at the row's middle
// window and frame close to a point together.

// LABEL: screen-frame. ONE BLACK FRAME (owner, 2026-11-03: The mask and iris are one thing; use just one): the screen's rounded black corners at rest and every iris's black
// are this one element. An iris moves it; when the iris ends it goes back to
// rest (the full screen, IRIS_R corners). Nothing else draws screen corners.
// LABEL: flight-recorder (owner, 2026-11-03: Why is it hard to find the thing I'm describing?): every iris frame of the last 10 s, as the
// owner saw it, so "now" can be read back exactly (tools/framelog.mjs --dump).
const FLIGHT = (window.__flight = []);
function flight(kind, shape, extra) {
  const t = performance.now();
  FLIGHT.push({ t: Math.round(t), kind, l: Math.round(shape.left), tp: Math.round(shape.top),
                w: Math.round(shape.width), h: Math.round(shape.height), r: Math.round(shape.inner ?? -1), ...extra });
  while (FLIGHT.length && FLIGHT[0].t < t - 10000) FLIGHT.shift();
}
function irisEdge() { return null; }        // LABEL: card-iris-model: no frame any more
function frameRest() {}
function frameCorners() {}
// The frame is on screen from the start (the resting corners) and follows a resize.
// (the corners are CSS-sized; nothing to redo on a resize)

const irisFull = () => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight, inner: IRIS_R, edge: IRIS_EDGE });
const irisRow = (row) => {
  // The song's artwork in the row, not the whole row (owner, 2026-11-03: Close on the centre of the artwork in the row).
  const tEl = row.querySelector?.(".thumb") || row;
  const r = tEl.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height, edge: IRIS_EDGE,
           inner: tEl === row ? IRIS_R : parseFloat(getComputedStyle(tEl).borderTopLeftRadius) || 0 };
};
// The window closed to a point; the frame keeps its IRIS_EDGE to the very
// end (owner, 2026-11-02: The card transition's thickness stays constant, always).
const irisDot = (s) => ({ left: s.left + s.width / 2, top: s.top + s.height / 2, width: 0, height: 0, inner: 0, edge: IRIS_EDGE });


// Music's Recently updated card: where a song lands (newest first).
function recentCard() {
  const sections = [...document.querySelectorAll(".page [data-tour]")];
  const si = sections.findIndex((x) => x.dataset.title === "Music");
  const cols = si >= 0 ? columnsOf(sections[si]) : [];
  const ci = cols.findIndex((c) => c.dataset?.title === "Recently updated");
  return { si, ci, col: cols[ci] };
}

// LABEL: panel-boot. A page that starts (a deploy, a restart, 0 0 1) with the
// panel open shows the way in first (owner, 2026-11-02: After deploy or restart: start at the top, scroll down, then open smoothly): Home at
// the top, the scroll down to Recently updated, then the panel irises out of
// the song's row. Returns false when there is no Home to do it on.
function panelBoot(tour, open) {
  const at = recentCard();
  if (!tour || at.si < 0 || at.ci < 0) return false;
  log(`panel boot: from the top to Recently updated, then the panel`);
  tour.move({ section: at.si, column: at.ci, force: true });
  setTimeout(open, SCROLL_MS + 2 * FADE_MS + 300);
  return true;
}

// LABEL: teca-bye. TECA IS A CARD (owner, 2026-11-02: On update, the same animation: teca is a card that exits to a small white-on-black 'right back' message). Before a restart (nas-tv
// sends `bye`, tools/nas-tv-release waits for it) the whole page irises down
// to the middle of the screen, leaving black and a small white "right back",
// the same as Chrome's boot page (boot.html), which the new page irises out
// of when it starts.
// WARM ON THE WAY OUT AND IN (owner, 2026-11-02: Show a warm 'hello' on entering, not 'right back'; keep Archivo, with bigger text).
const BYE_TEXT = "", HELLO_TEXT = "";   // owner, 2026-11-03: remove the bye and back messages (was "brb" / "back")
// LABEL: hello-card. "hello" IS A CARD OF ITS OWN (owner, 2026-11-02: 'Hello' is its own black card, so all animations are card animations): black, full screen, opened and closed with the
// same iris as the song panel (irisPath), never anything else.
const HELLO_Z = 9998;
function helloCard(hello, text) {
  let c = document.getElementById("hellocard");
  if (!c) {
    c = document.createElement("div");
    c.id = "hellocard";
    document.body.appendChild(c);
  }
  c.textContent = text || (hello ? HELLO_TEXT : BYE_TEXT);
  Object.assign(c.style, { position: "fixed", inset: 0, display: "grid", placeItems: "center", zIndex: HELLO_Z, background: "#000",
                           color: "#fff3e6", font: `500 ${hello ? 7 : 3}vh "Archivo SemiCondensed", sans-serif`, pointerEvents: "none" });
  return c;
}
// The page is ready to be seen: Home built, fonts in, the pictures on screen
// decoded, two frames painted (owner: wait for enter: you enter too early while everything is still loading). At most 10 s.
async function pageReady() {
  // The screen it lands on, fully loaded (owner, 2026-11-02: Enter only after the next screen has fully loaded): Home built, the
  // fonts in, every picture loaded, and no request finished for a whole
  // second (the panel's spectrum, stems, art...). At most 15 s.
  const t0 = Date.now();
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  while (!document.querySelector(".page [data-tour] .rows [data-hid]") && Date.now() - t0 < 15000) await wait(100);
  await document.fonts.ready;
  let quiet = performance.now();
  const po = new PerformanceObserver(() => { quiet = performance.now(); });
  po.observe({ type: "resource" });
  while (Date.now() - t0 < 15000) {
    const imgs = [...document.images].filter((im) => !im.complete);
    if (!imgs.length && performance.now() - quiet > 1000) break;
    await wait(100);
  }
  po.disconnect();
  await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  log(`teca ready to come in after ${Date.now() - t0} ms`);
}
// LABEL: teca-bye: the hello card opens over teca (a restart is coming) or
// closes off it (the new page is ready), out of / into the screen's middle.
// LABEL: shell-watch. THE PAGE NEVER STAYS HIDDEN BY ACCIDENT (2026-11-06: a
// nas-tv-only deploy irised teca out and back in over its own hidden shell; the
// volume bar and everything else stayed invisible until the owner noticed).
// Every 5 s: teca's shell hidden, no iris running and no black card up for
// 15 s means a bug, not a transition: say so in nas-tv's log and show it.
let shellHiddenSince = 0;
setInterval(() => {
  const sh = document.querySelector(".shell");
  const stuck = sh && sh.style.visibility === "hidden" && !sh.dataset.iris && !document.getElementById("hellocard");
  if (!stuck) { shellHiddenSince = 0; return; }
  if (!shellHiddenSince) { shellHiddenSince = Date.now(); return; }
  if (Date.now() - shellHiddenSince > 15000) {
    log("shell-watch: teca was hidden 15 s with no transition; shown again");
    sh.style.visibility = "";
    shellHiddenSince = 0;
  }
}, 5000);

function tecaIris(out, landed, text, stay) {
  const full = irisFull(), pt = { ...irisDot(full), edge: 0 };
  const ms = IRIS_IN_MS[1];
  // Going out, teca's window shrinks to the middle in an endless black frame
  // (the black card is left behind; owner, 2026-11-03: squeeze outside in).
  const shell = document.querySelector(".shell");
  if (out) {
    log("teca goes out: its card squeezes to a point");
    irisPath(shell, [full, pt], [0, ms], () => { helloCard(false, text); }, HELLO_Z + 1);
  } else {
    log("teca comes in: its card grows from a point");
    document.getElementById("hellocard")?.remove();
    irisPath(shell, [pt, full], [0, ms], () => { landed?.(); }, HELLO_Z + 1);
  }
  if (out && !stay) setTimeout(() => { if (document.getElementById("hellocard")) tecaIris(false); }, 12000);
}

// LABEL: panel-out. THE IRIS AS A PATH WITH A PLAYHEAD (owner, 2026-11-02:
// make it infinitely reversible; make sure there are no issues with quick home-button clicks): the shape moves along fixed points (shapes[i] reached at
// times[i]) at one speed, drawn every frame from the playhead; a press only
// flips the direction, wherever the playhead is, as often as it comes.
function irisApply(el, edge, r0, card = false) {
  const W = window.innerWidth, H = window.innerHeight;
  // CLOSES AS A CIRCLE (owner, 2026-11-02: Inner and outer borders round to a full circle, with dynamic sizing): the smaller the window (k from 0 on
  // the full screen to 1 at a point), the nearer it is to a square and the
  // nearer its corners to 50%; the frame stays concentric around it.
  const k0 = Math.max(0, Math.min(1, 1 - r0.height / H));
  // LABEL: iris-shape (owner, 2026-11-03: When squeezing, animate to a circle): open it is the card; as soon as it squeezes it
  // rounds, most of the way within the first third.
  // card: an iris in keeps the panel's own corners the whole way (owner,
  // 2026-11-03: when irising in, the new panel never animates its border).
  const k = card ? 0 : 1 - (1 - k0) ** 3;   // a circle early, near the open size (owner, 2026-11-03: Become a circle earlier)
  const side = Math.min(r0.width, r0.height);
  const w = r0.width + (side - r0.width) * k;
  // An opening keeps the card's own corners (IRIS_R) the whole way, a dot
  // included (2026-11-03: the TV-on iris came out square from a 0 px dot).
  const r = { ...r0, left: r0.left + (r0.width - w) / 2, width: w,
              inner: card ? Math.min(r0.inner, w / 2, r0.height / 2)   // the shape's own corners (the hero path's are square)
                          : r0.inner + (Math.min(w, r0.height) / 2 - r0.inner) * k };
  // LABEL: card-iris-model. THE CARD IS THE IRIS (owner, 2026-11-03: Simplify the CSS by thinking about it plainly):
  // every panel is a rounded card on a black screen, and an iris is the card
  // changing its own rounded shape. No frame, no ring, no shadow: the black
  // around it is just the screen.
  const rad = Math.max(0, Math.min(r.inner, r.width / 2, r.height / 2));
  el.style.clipPath = `inset(${r.top}px ${W - r.left - r.width}px ${H - r.top - r.height}px ${r.left}px round ${rad}px)`;
  return { ...r, inner: Math.min(r.inner, r.width / 2, r.height / 2) };   // what was drawn (the flight recorder logs it)
}
function irisPath(el, shapes, times, onEnd, z, name = el.id || el.className?.split?.(" ")[0] || "iris") {
  const edge = irisEdge();   // the one screen frame (z is kept for callers; the frame is always on top)
  el.style.animation = "none";
  el.dataset.iris = "1";
  const total = times[times.length - 1];
  let t = 0, dir = 1, last = performance.now(), raf = 0, alive = true;
  // Growing (forward through a growing step, or back through a shrinking one) is an iris in.
  const at = (t) => {
    let i = 1;
    while (i < times.length - 1 && t > times[i]) i++;
    const a = shapes[i - 1], b = shapes[i], f = Math.max(0, Math.min(1, (t - times[i - 1]) / (times[i] - times[i - 1] || 1)));
    // LABEL: iris-bounce (owner, 2026-11-03: A small Apple-style bounce): a
    // small overshoot (about 4%) and settle, the same curve both ways.
    // Only at the expanded end (owner: at the expanded end); closing is a plain ease.
    const opens = (b.width || 0) > (a.width || 0);
    // Opening overshoots about 5% past the open size and comes back (owner:
    // it should expand further than where it should, and come back).
    // Closing does the mirror: swells about 5% out first, then squeezes
    // (owner: same, opposite direction: it should expand out, then squeeze).
    // Linear apart from the bounce (owner, 2026-11-03: After the bounce, motion is linear): the bounce takes a quarter, out by
    // about 6% and back to rest; the rest is one steady speed.
    // Opening is one steady motion and the new panel's corners are simply
    // there at the end (owner, 2026-11-03: The new panel's border should animate; it never does); only closing bounces.
    // LABEL: iris-ease (owner, 2026-11-03: Remove the bounce: mostly linear in the expanded side, slightly slower at the start of iris-in and the end of iris-out): steady speed, easing over the quarter nearest full size
    // . One curve, mirrored for the two ways.
    // (owner: only the bounce is out: the first ease was too faint) speed
    // 0.3 -> full across the 35% nearest full size.
    const big = (x) => { const c = 1 / 0.8775; return x < 0.35 ? c * (0.3 * x + 0.7 * x * x / 0.7) : c * (0.2275 + x - 0.35); };
    const e = opens ? 1 - big(1 - f) : big(f);
    return Object.fromEntries(Object.keys(b).map((k) => [k, Math.max(k === "left" || k === "top" ? -1e9 : 0, a[k] + (b[k] - a[k]) * e)]));
  };
  if (!el.style.transformOrigin) el.style.transformOrigin = "50% 50%";
  // LABEL: iris-fade (owner, 2026-11-03: Iris-in fades the outgoing panel to black at the end; iris-out starts at black and fades in): a black veil inside the card, so it shrinks
  // with it; closing it darkens over the last 40%, opening it lifts over the
  // first 40%.
  const veil = document.createElement("div");
  Object.assign(veil.style, { position: "absolute", inset: 0, background: "#000", opacity: 0, pointerEvents: "none", zIndex: 2147483000 });
  if (getComputedStyle(el).position === "static") el.style.position = "relative";
  el.appendChild(veil);
  const clear = () => { alive = false; cancelAnimationFrame(raf); frameRest(); veil.remove(); el.style.clipPath = ""; el.style.transform = ""; el.style.opacity = ""; delete el.dataset.iris;
    // Closed: it stays hidden until it is removed (2026-11-03: restoring the
    // clip first showed the whole panel again for a moment before it went).
    if (closedAt()) {
      if ((dir > 0 ? shapes[shapes.length - 1] : shapes[0]).scale !== undefined) {
        // Stacked on the row: hold it there (the clip and slide stay), fade, then hide.
        const end = dir > 0 ? shapes[shapes.length - 1] : shapes[0];
        irisApply(el, edge, end, true);
        el.style.transformOrigin = "0 0"; el.style.transform = `translate(${end.tx}px, ${end.ty}px) scale(${end.scale})`;
        el.style.transition = "opacity 200ms linear"; el.style.opacity = "0";
        setTimeout(() => { el.style.visibility = "hidden"; }, 220);
      } else el.style.visibility = "hidden";
    }
    // LABEL: teca-bye: an iris that ends open shows it again. A nas-tv-only
    // deploy sends bye but keeps the page, so teca came back in over its own
    // hidden shell: only the current rails drew, no volume bar (2026-11-06).
    else el.style.visibility = "";
  };
  const closedAt = () => { const end = dir > 0 ? shapes[shapes.length - 1] : shapes[0]; return (end.width || 0) < window.innerWidth - 1 || (end.scale ?? 1) < 1; };
  // LABEL: iris-smooth (flight recorder, 2026-11-03: the song panel's first
  // frame took 41 ms while the new panel laid out, and the iris jumped 0 ->
  // 15 -> 24%): it holds still for its first two frames (the new content's
  // first paint), and a long frame never makes it skip ahead (at most 20 ms
  // of motion per frame).
  // It starts once the page is calm: three frames in a row under 20 ms
  // (the new panel laid out and painted), 300 ms at most.
  let calm = 0, waited = 0, started = false;
  const frame = (now) => {
    if (!alive) return;
    if (!started) {
      const d = now - last;
      waited += d;
      calm = d < 20 ? calm + 1 : 0;
      started = calm >= 3 || waited > 300;
    }
    const dt = started ? Math.min(20, now - last) : 0;
    t = Math.max(0, Math.min(total, t + dir * dt));
    last = now;
    const cur = at(t);
    // Only the black frame bounces, never the content (owner, 2026-11-03: The screen doesn't bounce; the borders do).
    // One shape rule both ways (owner, 2026-11-03: On iris-in the TV is still square): small is a circle, opening or closing.
    const drawn = irisApply(el, edge, cur, cur.card > 0.5);
    el.dataset.shown = "1";
    if (cur.scale !== undefined) {
      el.style.transformOrigin = "0 0"; el.style.transform = `translate(${cur.tx}px, ${cur.ty}px) scale(${cur.scale})`;
      // Solid all the way (owner, 2026-11-03: Don't fade out at the end; fade only after stacking on top): it fades only once it
      // sits on the row's (plain) artwork, where the fade cannot be seen.
    }
    const g = t / total, grows = (shapes[shapes.length - 1].width || 0) > (shapes[0].width || 0);
    veil.style.opacity = cur.scale !== undefined ? "0" : String(grows ? Math.max(0, 1 - g / 0.4) : Math.max(0, (g - 0.6) / 0.4));
    frameCorners(cur);
    flight(name, drawn, { dir, f: Math.round(t / total * 100) });
    if ((dir > 0 && t >= total) || (dir < 0 && t <= 0)) { clear(); return onEnd(dir > 0 ? "end" : "start"); }
    raf = requestAnimationFrame(frame);
  };
  irisApply(el, edge, shapes[0], shapes[0].card > 0.5);
  if (shapes[0].scale !== undefined) { el.style.transformOrigin = "0 0"; el.style.transform = `translate(${shapes[0].tx}px, ${shapes[0].ty}px) scale(${shapes[0].scale})`; }
  el.dataset.shown = "1";
  frameCorners(shapes[0]);
  raf = requestAnimationFrame((now) => { last = now; frame(now); });
  return {
    go(d) { if (!alive) return; dir = d; },
    get dir() { return dir; },
    stop: clear,
  };
}

// LABEL: quick-facts. QUICK FACTS (owner, 2026-11-02: Every few minutes, flash small debug-pill notifications: time, temperature, quick facts.; "gimme button shortcut": 0 0 4). A small card in the middle: the
// clock, pills above and below; it opens and closes with the card iris.
const FACTS_MS = 6000;
let factsBusy = false;
async function showFacts(np) {
  if (factsBusy || document.getElementById("hellocard")) return;
  factsBusy = true;
  let v = {};
  try { v = await (await fetch("/vitals")).json(); } catch { /* the clock alone */ }
  const now = new Date();
  const c = document.createElement("div");
  c.className = "factscard";
  const pill = (k, val) => val == null || val === "" ? "" : `<span class="fpill">${k}<b>${val}</b></span>`;
  c.innerHTML = `<span class="fclock">${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>`
    + pill("", now.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }))
    + `<span class="fgap"></span>`
    + pill("NAS", v.temp != null ? v.temp + "\u00b0C" : null) + pill("CPU", v.cpu != null ? v.cpu + "%" : null)
    + pill("RAM", v.ram != null ? v.ram + "%" : null) + pill("Load", v.load)
    + pill("Tempo", np?.bpm ? Math.round(np.bpm) + " bpm" : null)
    + pill("Boomla GPU", v.<HOST-be641d>?.gpu_temp != null ? v.<HOST-be641d>.gpu_temp + "\u00b0C" : null);
  document.documentElement.classList.add("showfacts");
  document.body.appendChild(c);
  const r = c.getBoundingClientRect();
  const box = { left: r.left, top: r.top, width: r.width, height: r.height, inner: r.height / 2, edge: 0 };
  const pt = { ...irisDot(box), edge: 0 };
  log("quick facts: shown");
  irisPath(c, [pt, box], [0, IRIS_T], () => setTimeout(() => {
    irisPath(c, [box, pt], [0, IRIS_T], () => { c.remove(); factsBusy = false; document.documentElement.classList.remove("showfacts"); }, 8001);
  }, FACTS_MS), 8001);
}

// LABEL: panel-out: closing.
function panelIris(p, tour, setClosing) {
  const sess = panelIris.session;
  if (sess?.path) {
    // A press mid-way turns it around, as often as it comes: an opening runs
    // back, a reversed closing closes again.
    log(`panel out: ${p.hid} turns around (${sess.kind})`);
    setClosing(p);
    return sess.path.go(sess.kind === "in" ? -1 : 1);
  }
  if (sess) return;                    // a close still measuring its target
  panelIris.cancel?.();
  const el = document.querySelector(".panel");
  if (!el) return;
  setClosing(p);
  // Marked at once, before the iris's first frame: the wake's footer check
  // (150 ms after the press) reads it, and the first press after idle came
  // before the mark (owner, 2026-11-02: The flicker happens only the first time, not every time).
  el.dataset.iris = "1";
  const find = recentCard;
  const at = find();
  if (tour && at.si >= 0 && at.ci >= 0) tour.jump(at.si, at.ci);
  else log(`panel out: no Music / Recently updated to land on (${at.si}, ${at.ci})`);
  let landed = null, landRow = null;
  const target = () => {
    const col = find().col;
    const row = col?.querySelector(".rows [data-hid]") || col;
    if (!row) { log("panel out: nothing to land on"); return null; }
    landed = irisRow(row);
    landRow = row;
    log(`panel out: ${p.hid} irises into ${row.dataset.hid || "the card"} at ${Math.round(landed.left)},${Math.round(landed.top)} ${Math.round(landed.width)}x${Math.round(landed.height)}`);
    return landed;
  };
  // ONE SPEED, ONE BORDER (owner, 2026-11-02: Keep the outer border the same thickness at the end of the transition; make the timing as linear as possible): the black frame is IRIS_EDGE
  // from the first frame to the last, and the window closes onto the row and
  // on to nothing in one straight line (the vanish is the same motion carried
  // on, timed to the same speed).
  requestAnimationFrame(() => {
    const from = irisFull(), to = target();
    if (!to) { panelIris.session = null; return setClosing(null); }
    // From the row, window and ring close to its middle in ONE motion (owner,
    // 2026-11-02: make it close on itself at the end, not just disappear,
    // then "make ring close not do special highlight, just make it go to
    // centre one smooth motion"), at the same speed.
    // ONE STRAIGHT MOTION (owner, 2026-11-02: Zoom straight to the centre, keep the width, no slowdowns or pauses): full screen to the row's middle, the frame
    // IRIS_EDGE throughout, one speed.
    const centre = irisDot(to);
    const hero = heroShapes(el, to);
    if (hero) rowPlain(landRow, true);
    const path = irisPath(el, hero ? hero.shapes : [from, centre], hero ? hero.times : [0, IRIS_MS[1]], (end) => {
      if (hero) rowPlain(landRow, false);
      panelIris.session = null;
      if (end === "end") setClosing(null);   // closed: the panel goes
    });
    panelIris.session = { kind: "out", path };
  });
  panelIris.session = { kind: "out", path: null };
  const stop = () => panelIris.session?.path?.stop();
  panelIris.cancel = () => { stop(); panelIris.cancel = null; setClosing(null); };
}

// LABEL: hero-iris (owner, 2026-11-03: The hero artwork squeezes onto the incoming panel's row artwork, at the same size): the
// panel's card squeezes to its artwork, then the artwork shrinks onto the
// row's artwork (a scale and slide of the whole panel, its clip held on the
// artwork). Opening is the same path backwards. Null when either is missing.
// The row's artwork plain while the panel's lands on it or leaves it (owner,
// 2026-11-03: remove effects and icons from the incoming artwork for a moment, so they match and stack nicely, then show them later): its playing mark
// goes, and fades back half a second after.
function rowPlain(row, on) {
  if (!row) return;
  clearTimeout(row._plainT);
  if (on) row.classList.add("plainart");
  else row._plainT = setTimeout(() => row.classList.remove("plainart"), 500);
}
function heroShapes(el, thumb) {
  const art = el.querySelector(".pside .part");
  if (!art || !thumb) return null;
  const a = art.getBoundingClientRect();
  if (!a.width || !a.height) return null;
  const s = thumb.width / a.width;
  const base = { card: 1, scale: 1, tx: 0, ty: 0, edge: IRIS_EDGE };
  const full = { ...irisFull(), ...base };
  // Square like the row's artwork (owner, 2026-11-03: Don't round artwork corners; it matches cleanly): the row's own radius (0), scaled.
  const onArt = { left: a.left, top: a.top, width: a.width, height: a.height, inner: (thumb.inner ?? 0) / s, ...base };
  const land = { ...onArt, scale: s, tx: thumb.left - a.left * s, ty: thumb.top - a.top * s };
  return { shapes: [full, onArt, land], times: [0, Math.round(IRIS_T * 0.6), IRIS_T] };
}

// LABEL: panel-out: opening, the same iris backwards (owner, 2026-11-02:
// make it the enter animation too, from wherever the row will be on the screen): from the song's row where it is on screen (the highlighted one
// first), else the middle of the screen.
let setClosingRef = null;   // the App's setClosingPanel, for an opening turned all the way back
// LABEL: panel-instant: for now the panel just appears, no iris (owner,
// 2026-11-10: remove the enter-song-card animation and make it instant for now; later make it pop out of the mini-player bar, Apple-island style). The
// iris below is kept for that rework; PANEL_IRIS_IN brings it back.
const PANEL_IRIS_IN = false;
function panelIrisIn(hid) {
  panelIris.cancel?.();
  if (!PANEL_IRIS_IN) { log(`panel in: ${hid} instant (panel-instant)`); return; }
  requestAnimationFrame(() => {
    const el = document.querySelector(".panel");
    if (!el) return;
    const vis = (x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    const rows = [...document.querySelectorAll(`.page [data-hid="${CSS.escape(hid)}"]`)].filter(vis);
    const row = rows.find((x) => x.classList.contains("focus") || x.querySelector(".focus")) || rows[0]
      || [...document.querySelectorAll(".page .focus")].find(vis);
    const start = row ? irisRow(row) : { left: innerWidth / 2 - 1, top: innerHeight / 2 - 1, width: 2, height: 2, inner: 0, edge: IRIS_EDGE };
    log(`panel in: ${hid} irises out of ${row ? row.dataset.hid || "the highlight" : "the middle"}`);
    // The close backwards: out of the row's middle straight to full screen,
    // the frame IRIS_EDGE throughout, one speed.
    const hero = row ? heroShapes(el, start) : null;
    if (hero) rowPlain(row, true);
    const path = irisPath(el, hero ? [...hero.shapes].reverse() : [irisDot(start), irisFull()],
                          hero ? hero.times : [0, IRIS_IN_MS[1]], (end) => {
      if (hero) rowPlain(row, false);
      panelIris.session = null; panelIris.cancel = null;
      if (end === "start") setClosingRef?.(null);   // turned back all the way: the panel goes
    });
    panelIris.cancel = () => { path.stop(); panelIris.cancel = null; panelIris.session = null; };
    panelIris.session = { kind: "in", path };
  });
}

function Home(props) {
  let page;
  const tour = makeTour(() => page);
  // Started ONCE. A refreshed home is merged into this same DOM, and the
  // tour reads positions at every step, so it never needs a restart (a
  // restart every 5 minutes was a jump back to the top).
  onMount(() => { tour.start(); props.bind?.(tour); });
  onCleanup(() => tour.stop());

  // Opening search stops the tour and puts the highlight on the first result;
  // every new answer starts again from the top. Closing restarts the tour.
  // ONLY NEW WORDS RESET THE PLACE: a Get, a preview spinner or an ask's
  // journey also re-sends the results, and resetting on those threw the
  // highlight back to the top (owner, 2026-10-21: Pressing download scrolls to the top (bug)).
  let lastList = null, before = null;
  const [listFrom, setListFrom] = createSignal(null);
  const [listIcon, setListIcon] = createSignal("");   // the home card head's icon, as drawn there
  // The rows fade in only once every column is built (a 400-row list takes a
  // while); until then the card shows its head and a spinner, and Back works.
  const [listReady, setListReady] = createSignal(false);
  createEffect(() => { props.list?.key; props.list?.depth; if (props.list?.loading) setListReady(false); });
  let lastRoot = null;   // LABEL: home-return: the bottom list of the stack while one is open
  createEffect(() => {
    const key = props.list ? `${props.list.depth}:${props.list.key}` : null;
    if (props.list?.root) lastRoot = props.list.root;
    if (key === lastList) return;
    const opened = key !== null;
    const lastWasHome = lastList === null;
    setListReady(false);
    // The list wears the home card's own name ("Liked Music", owner 2026-10-26).
    if (opened && lastWasHome) {
      setListFrom(fromEl?.dataset?.title || null);
      // THE SAME HEAD AS THE HOME CARD (owner, 2026-10-26: The icon and title match): its icon is copied as drawn, colour included.
      setListIcon(fromEl?.querySelector(":scope > .railhead > .icon")?.outerHTML ?? "");
    }
    // Back out of the last list returns to where it was opened from.
    if (opened && lastList === null) before = { ...pos, sec: fromEl?.closest?.("[data-tour]")?.dataset.title };
    lastList = key;
    tour.stop();
    // THE LIST IS THE CARD, SOLO (owner, 2026-10-26: 'All' on a home card with a list expands it solo).
    // A plain card-coloured stand-in grows from the home card to the solo
    // rectangle (and back on Back, the exact reverse), so nothing inside is
    // stretched; the page itself never slides meanwhile.
    const he = window.innerHeight * 64 / 1080;
    const full = { left: he, top: he, width: window.innerWidth - 2 * he, height: window.innerHeight - 2 * he };
    // The page and rails land without sliding until the card is back to size
    // (120 ms wait + 450 ms shrink), and remote moves wait for that too.
    const settle = 120 + 450 + 30;
    if (page) { page.classList.add("nomove"); setTimeout(() => page.classList.remove("nomove"), settle); }
    if (!opened) navHold = Date.now() + settle;
    if (opened && lastWasHome && fromCard) {
      document.documentElement.classList.add("growing");
      // The home card hides while its stand-in leaves it: one shadow, not two.
      if (fromEl) fromEl.style.visibility = "hidden";
      grownFrom = fromEl;   // fromEl follows the highlight into the list; this does not
      ghost(fromCard, full, () => document.documentElement.classList.remove("growing"));
    }
    if (!opened && grownFrom) {
      const fromEl = grownFrom;
      grownFrom = null;
      // Home is rebuilt when the list closes, so the card is found again by
      // its title (the old node is gone; aiming at it cut the shrink short).
      const title = fromEl.dataset?.title, si = before?.si ?? 0;
      const g = ghost(full, full);
      // The other home cards fade back in meanwhile (the reverse of opening).
      requestAnimationFrame(() => page && fadeCards(page, true, 456, 114));
      setTimeout(() => {
        const sec = page?.querySelectorAll("[data-tour]")[si] ?? page;
        const el = [...(sec?.querySelectorAll(".column") ?? [])].find((c) => c.dataset.title === title);
        // The card hidden on open comes back whatever is found: when home was
        // not rebuilt it is the same node, and a missed search left it hidden
        // (Live's card vanished after Back from its All, 2026-10-26: the log
        // said "first Live ... opacity 1 visibility hidden").
        const shown = () => { if (el) el.style.visibility = ""; fromEl.style.visibility = ""; };
        if (!el) { g.remove(); return shown(); }
        el.style.visibility = "hidden";   // shown again as the stand-in lands on it
        g.retarget(el.getBoundingClientRect()).then(shown, shown);
      }, 120);
    }
    if (!opened) setTimeout(() => {
      // Where home landed after a list closed (cards once vanished after Back
      // from Live's All with no error, 2026-10-26): logged to nas-tv.
      const cards = [...(page?.querySelectorAll(".column") ?? [])];
      const c = cards[0], r = c?.getBoundingClientRect(), cs = c && getComputedStyle(c);
      log(`list closed: page ${page?.isConnected ? "attached" : "DETACHED"} ${page?.style.transform || "-"}, ${cards.length} cards, first ${c?.dataset.title} at ${r ? `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}` : "-"} opacity ${cs?.opacity} visibility ${cs?.visibility} anims ${c?.getAnimations().length}`);
    }, 1200);
    if (!opened && before && !props.search) {
      const back = before; before = null;
      // Back to the section the list grew from, found by its title: the
      // saved index could name another section, which then stayed the only
      // "current" one and Live's contents stayed hidden (2026-10-26).
      return requestAnimationFrame(() => {
        const secs = [...(page?.querySelectorAll("[data-tour]") ?? [])];
        // LABEL: home-return (owner, 2026-11-26: Back closed a video while I was browsing music; it shouldn't.; "in any case test or not it shouldnt happen"): land on the Home card that SHOWS the
        // bottom list (its row, or its card for an All), whoever opened it; the saved place only when none does.
        const root = lastRoot; lastRoot = null;
        const hit = root && (page?.querySelector(`.showall[data-column="${CSS.escape(root)}"]`)
          ?? page?.querySelector(`.column [data-hid="${CSS.escape(root)}"]`));
        const col = hit?.closest(".column"), sec = col?.closest("[data-tour]");
        if (col && sec) {
          const si = secs.indexOf(sec), ci = columnsOf(sec).indexOf(col);
          if (si >= 0 && ci >= 0) {
            tour.move({ section: si, column: ci, force: true });
            // a row opened it: back onto that row, not the card around it (found by navwalk, I10)
            const row = hit.closest(".row");
            if (row) requestAnimationFrame(() => {
              const rows = itemsOf(sec, ci), ri = rows.indexOf(row);
              if (ri >= 0 && row.isConnected) { Object.assign(pos, { card: false, ri }); focus(row); }
            });
            return;
          }
        }
        const found = back.sec ? secs.findIndex((x) => x.dataset.title === back.sec) : -1;
        tour.move({ section: found >= 0 ? found : back.si, column: back.ci, force: true });
      });
    }
    requestAnimationFrame(() => {
      const sections = [...page.querySelectorAll("[data-tour]")];
      Object.assign(pos, { si: 0, ci: 0, ri: 0, pan: 0 });
      page.style.transform = "translateY(0)";
      page.querySelectorAll(".rail").forEach((r) => { r.style.transform = "translateX(0)"; });
      // list-place: a remembered row wins over the first one
      const kept = props.list?.focus && page.querySelector(`[data-hid="${CSS.escape(props.list.focus)}"]`);
      if (sections.length) { setCurrent(sections, sections[0]); focus(kept ? (kept.closest(".row") ?? kept) : itemsOf(sections[0], 0)[0]); }
      if (!opened && !props.search) { Object.assign(pos, { si: -1 }); tour.start(); }
    });
  });
  // LABEL: list-return: a list reopened after a video carries `focus`, the
  // episode just watched: the cursor goes to its row (owner, 2026-11-10:
  // when I enter the first season list, I don't know where the cursor is).
  // LABEL: list-land: a list opens as an empty loading card, so the cursor had nothing to land on and stayed on the
  // row underneath: every OK opened the same list again (owner, 2026-11-26, a playlist stacked 6 deep). When the
  // rows arrive and nothing in the list holds the cursor, it goes to the first row (list-place may move it after).
  createEffect(() => {
    const key = props.list?.key, loading = props.list?.loading, n = props.list?.parts?.length ?? 0;
    if (!key || loading || !n || props.list?.focus) return;   // a remembered row (list-place) wins
    let tries = 0;
    const land = () => {
      const view = page?.querySelector(".viewport.listing") ?? document.querySelector(".viewport.listing");
      if (props.list?.key !== key || !view) return;
      if (view.querySelector(".focus")) return;
      const sec = view.querySelector("[data-tour]"), row = sec && itemsOf(sec, 0)[0];
      if (row) { Object.assign(pos, { si: 0, ci: 0, ri: 0, pan: 0 }); focus(row); }
      else if (++tries < 20) setTimeout(land, 50);   // rows still drawing
    };
    requestAnimationFrame(land);
  });
  let focusedFor = null, focusDepth = 0;
  createEffect(() => {
    const f = props.list?.focus, key = props.list?.key, depth = props.list?.depth ?? 0;
    // LABEL: list-place: coming back up (Back) lands on the row again, even one landed on before
    if (depth < focusDepth) focusedFor = null;
    focusDepth = depth;
    if (!f || `${key}|${f}` === focusedFor) return;
    let tries = 0;
    const go = () => {
      const el = page?.querySelector(`[data-hid="${CSS.escape(f)}"]`);
      if (el) { focusedFor = `${key}|${f}`; tour.point(el.closest(".row") ?? el); }
      else if (++tries < 20) setTimeout(go, 100);   // rows still drawing
    };
    requestAnimationFrame(go);
  });
  let wasSearching = false, lastWords = null, lastShape = null;
  createEffect(() => {
    const s = props.search;
    const shape = s ? (s.parts ?? []).map((p) => `${p.id}:${p.columns.length}`).join("|") : null;
    if (s && wasSearching && s.query === lastWords && shape === lastShape) return;
    if (s && wasSearching && s.query === lastWords) {
      // Same words, new answers landed (the outside sources): keep the place.
      lastShape = shape;
      return;
    }
    lastWords = s?.query ?? null; lastShape = shape;
    if (s) {
      tour.stop();
      requestAnimationFrame(() => {
        const sections = [...page.querySelectorAll("[data-tour]")];
        Object.assign(pos, { si: 0, ci: 0, ri: 0, pan: 0 });
        // AT ONCE, NO SLIDE: Home's scroll place reset through the page's
        // 1.2 s transition slid search in from where Home was (2026-11-09).
        const rails = [...page.querySelectorAll(".rail")];
        page.style.transition = "none";
        rails.forEach((r) => { r.style.transition = "none"; r.style.transform = "translateX(0)"; });
        page.style.transform = "translateY(0)";
        page.offsetHeight;   // apply before the transitions come back
        page.style.transition = "";
        rails.forEach((r) => { r.style.transition = ""; });
        // Typing happens on the field, so every answer puts the highlight back there.
        if (sections.length) { setCurrent(sections, sections[0]); focus(itemsOf(sections[0], 0)[0]); }
        else focus(null);
      });
      wasSearching = true;
    } else if (wasSearching) {
      wasSearching = false;
      Object.assign(pos, { si: -1, ci: 0, ri: 0, pan: 0 });
      requestAnimationFrame(() => tour.start());
    }
  });


  // The home card's name already says the kind ("Liked Music"): drop it from
  // the caption, "Music · 12 items" -> "12 items" (owner, 2026-10-26: The liked music panel says 'music' twice).
  // LABEL: list-crumbs: the header's right side is only the count (owner, 2026-11-26: Right header: just 'X items')
  const listCaption = () => {
    const n = (props.list.parts ?? []).reduce((a, p) => a + (p.count ?? 0), 0);
    return n ? `${n} items` : "";
  };

  // LABEL: search-order: the "to get" cards keep THEIR ORDER (Music, Albums,
  // Videos, Shows, Movies) and their places: a card that answered shows at
  // once, a slower one in front of it shows as a spinner card in its slot, so
  // nothing is ever pushed along. A card that answered nothing is skipped.
  const searchShown = () => {
    const parts = props.search?.parts ?? [];
    const isGet = (p) => p.id.startsWith("search/get/");
    const pending = (p) => isGet(p) && !p.columns.length && (p.lazy || p.loading);
    // At most ONE spinner card (owner, 2026-11-01: Show only one spinner):
    // a kind that answered shows at once when at most one slower kind is in
    // front of it (that one holds its slot as the spinner card); behind a
    // second slower kind it waits, so nothing is ever pushed along.
    const out = [];
    let ahead = null, slow = 0;
    for (const p of parts) {
      if (pending(p)) { slow += 1; ahead = ahead ?? p; continue; }
      if (isGet(p) && !p.columns.length) continue;   // answered nothing: no card
      if (slow > 1) break;
      if (slow === 1 && !out.some((o) => o.pending)) out.push({ ...ahead, pending: true });
      out.push(p);
    }
    const waiting = parts.some(pending);
    // Nothing has answered yet: the first kind's card holds the one spinner.
    if (!out.length && waiting) out.push({ ...parts.find(pending), pending: true });
    // Every source answered and nothing found: say so in a card, not a bare
    // bar (only once there ARE answers: a restarted nas-tv has none yet).
    if (!out.length && !waiting && parts.length && !props.search?.searching && props.search?.query)
      out.push({ id: "search/none", title: "No match", count: 0, columns: [] });
    return out;
  };

  return (
    <div class={`viewport ${props.search || props.list ? "searching" : ""} ${props.list ? "listing" : props.search ? "searchcards" : ""}`}>
      <div class="page" ref={page}>
        <Show when={props.list}>
          {/* ContainerScreen / TypeListView: a heading, then the rows in
              pages of four, sideways; Back steps out (nas-tv lists.py). */}
          <ListCard title={props.list.depth === 1 && listFrom() ? listFrom() : props.list.title} caption={listCaption()}
                    trail={props.list.trail ?? []}
                    icon={props.list.depth === 1 && listFrom() ? listIcon() : ""}
                    pending={!!props.list.loading || (!listReady() && props.list.parts?.length > 0)}>
            <For each={props.list.parts}>
              {(part) => (
                <Section title={part.title} count={part.count}>
                  <div class="railview">
                    <div class="rail">
                      <LazyColumns columns={part.columns} playing={props.playing} onDone={() => setListReady(true)} />
                    </div>
                  </div>
                </Section>
              )}
            </For>
          </ListCard>
        </Show>
        <Show when={!props.list}>
        <Show when={!props.search} fallback={<>
          <SearchField query={props.search.query} complete={props.search.complete} busy={props.search.searching || (props.search.parts ?? []).some((p) => p.loading)} />
          {/* Each result kind is one card, the All list's ListCard (owner,
              2026-10-26: search: display a card for results, using the same component); the tour steps card to card. */}
          {/* ONE SPINNER, NO EMPTY CARDS (owner, 2026-11-01: During search, show one spinner, not three): the field's
              spinner says something is still answering; a "to get" card
              shows only once it has something to offer. */}
          {/* LABEL: search-kinds: ONE CARD PER KIND, SIDE BY SIDE (owner,
              2026-11-09: results: one column each for music, albums, videos, etc., side by side; each list scrolls itself only when scrolling down, so we see more types). Left/Right
              walk the kinds, Up/Down the rows; a card scrolls itself only
              to keep the highlight in it, and fades at the bottom while it
              holds more below. */}
          <Show when={searchShown().length}>
            <section class="section searchkinds" data-tour data-title="Results">
              <div class="railview">
                <div class="rail">
                  <For each={searchShown()}>
                    {(part) => <SearchKind part={part} playing={props.playing} />}
                  </For>
                </div>
              </div>
            </section>
          </Show>
        </>}>
        <For each={props.home.parts}>
          {(part) => (
            <Section title={part.title}>
              <div class="railview">
                <div class="rail">
                  {/* The family's name rides on its first card (owner, 2026-10-26: remove it, and have the first card say Liked
                      Movies, Continue Videos). */}
                  {/* LABEL: live-list: Live is the first card of Music's row, one scrolling list of every channel
                      (owner, 2026-11-22: Order of the top-level sections: live, music panel 1, music panel 2, videos). */}
                  <Show when={part.title === "Music" && props.home.live?.length}>
                    <Column col={{ id: "Live", title: "Live", icon: "broadcast", type: "channel", hue: 0, rows: props.home.live, before: true }} playing={props.np?.hid} />
                  </Show>
                  <For each={part.columns}>{(c, i) => <Column col={i() === 0 && c.title ? { ...c, title: `${c.title} ${part.title}` } : c} playing={props.np?.hid} />}</For>
                </div>
              </div>
            </Section>
          )}
        </For>
        </Show>
        </Show>
      </div>
    </div>
  );
}

function App() {
  // The home lives in a STORE and new ones are RECONCILED by id: an unchanged
  // row keeps its DOM node and its decoded picture (teca's equatable roots).
  // Replacing the object rebuilt every row, every 5 minutes.
  const [state, setState] = createStore({ home: null });
  const home = () => state.home;
  const [np, setNp] = createSignal(null);
  const [vnp, setVnp] = createSignal(null);
  const [live, setLive] = createSignal(null);   // nas-tv's `live` event while on
  const [bars, setBars] = createSignal([]);     // LABEL: live-bars: nas-tv's `bars` event
  const [show, setShow] = createSignal(null);
  const [online, setOnline] = createSignal(false);
  const [starting, setStarting] = createSignal(null);
  let startingTimer;
  const [panel, setPanel] = createSignal(null);
  // LABEL: queue-move: the Up next highlight on its own, so a press moves it and nothing else (see the panel event).
  const [qsel, setQsel] = createSignal(0);
  const panelKey = (e) => JSON.stringify({ ...e, kind: 0, seq: 0, at: 0, qsel: 0 });
  const [panelCard, setPanelCard] = createSignal(0);
  const [audioSetup, setAudioSetup] = createSignal(null);
  const [blank, setBlank] = createSignal(false);   // LABEL: tv-blank: "TV off" draws the screen black
  const [debugOn, setDebugOn] = createSignal(true);   // the looks menu's debug corners
  // LABEL: keyshow-dodge: the key chips sit bottom left, and move to the
  // bottom right while what you are on (a .focus) is in the bottom-left
  // corner (owner, 2026-11-08: Move the keypress debug layer to the other corner when I'm using the corner it's in).
  const [keySide, setKeySide] = createSignal("left");
  const keySideFor = () => {
    const W = window.innerWidth, H = window.innerHeight;
    for (const el of document.querySelectorAll(".focus")) {
      // The whole card the focus is in (a Home column), not just the row: a
      // top row left the chips over the rows below it (2026-11-08 screenshot).
      const r = (el.closest(".column") || el).getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.left < W * 0.3 && r.bottom > H * 0.55) return "right";
    }
    return "left";
  };
  const [keyShow, setKeyShow] = createSignal(false);
  const [guestQr, setGuestQr] = createSignal(null);   // LABEL: guest-qr: the scan-to-queue card's url  // Looks > Key presses: each remote key on screen
  const [keys, setKeys] = createSignal([]);
  const [looks, setLooks] = createSignal(null);       // the looks menu (clapboard key)
  const CARDS = ["Panel cover", "SoundInfo lrcard (inside: stereo timeline)", "MiniCard (the big mini bar)", "SoundInfo now (frequency)", "SoundInfo facts", "LightsCard (inside: full screen)", "SpeakersCard (OK: vocals on Soundcore)"];
  // LABEL: chaos-cards: the next card shown that way (a Chaos-only card is stepped over), or stay.
  const stepCard = (n, d) => { for (let k = n + d; k >= -LEFT_CARDS && k <= CARDS.length - 1; k += d) if (cardShown(k)) return k; return n; };
  // Chaos switched off on a hidden card (or a reload landed on one): back toward the cover.
  createEffect(() => { const n = panelCard(); if (!cardShown(n)) setPanelCard(stepCard(n, n > 0 ? -1 : 1)); });
  const where = () => {
    if (sync()) return "SyncCheck";
    if (looks()) return "LooksMenu (clapboard)";
    if (quick()) return "Quick (Menu)";
    if (acts() && !acts().embed) return "Actions";
    const p = panel();
    if (p) {
      if (p.face === "lyrics") return "Panel > lyrics";
      if (p.level === 1) return "Panel > audio setup level";
      const name = { [-1]: "Panel ActionCard", [-2]: "Panel QueueCard" }[panelCard()] || CARDS[panelCard()] || "Panel";
      return p.inside ? `${name} > inside${panelCard() === 0 ? " (hero)" : panelCard() === 3 ? " (wide: analyser_wide + spectrogram_wide, drawn live)" : ""}` : `Panel > ${name}`;
    }
    if (app()) return `App ${app().app || ""}`.trim();
    return "Home";
  };
  // nas-tv needs the highlighted card to know whether OK may go in.
  // Only while a panel shows: a page that just loaded must not report card 0
  // before the replayed panel event has restored the real one.
  createEffect(() => {
    const card = panelCard();
    if (untrack(panel)) fetch("/panel", { method: "POST", body: JSON.stringify({ card }) }).catch(() => {});
  });
  // Search results are RECONCILED by id like the home: a Get or a spinner
  // re-sends them, and rebuilding every row dropped the highlight.
  const [sstate, setSstate] = createStore({ search: null });
  const search = () => sstate.search;
  // A list (All N, an album...: nas-tv lists.py), reconciled the same way.
  const [lstate, setLstate] = createStore({ list: null });
  const list = () => lstate.list;
  const [app, setApp] = createSignal(null);
  // The screen showing: the app, or the app the menu was opened over.
  const view = () => (["picker", "lights"].includes(app()?.app) ? app().under : app()?.app);
  const [acts, setActs] = createSignal(null);
  const [quick, setQuick] = createSignal(null);
  const [mix, setMix] = createSignal(null);
  // INFO: the item the remote is on (the cursor's, while it shows), else the
  // song playing. nas-tv opens its actions list.
  const info = () => {
    const el = (cur.shown && document.elementFromPoint(cur.x, cur.y)?.closest("[data-hid]"))
      || document.querySelector(".focus")?.closest("[data-hid]");   // a row's button counts as its row (search results)
    // The big panel open: its song (owner, 2026-10-21: Info did nothing there).
    // Inside an app (Loops...) the home behind it still has a highlight: not ours.
    const hid = app() ? null : panel()?.hid || el?.dataset.hid || (document.querySelector(".minibar.focus") && np()?.hid);
    // Nothing to act on (an app, an empty spot): the same side menu without an
    // item, its Now playing, Apps and Looks only (owner, 2026-10-26: one menu).
    const real = hid && !String(hid).startsWith("preview:");
    fetch("/actions", { method: "POST", body: JSON.stringify({ hid: real ? hid : null }) });
  };
  // What the TV's video player shows (nas-tv `video` events): a preview
  // playing there marks its "to get" row.
  const [videoHid, setVideoHid] = createSignal(null);
  // Continue's music row outlives a stop (teca's GlobalContinue keeps the
  // last music queue): the last song the TV played stays until another plays.
  const [lastSong, setLastSong] = createSignal(null);
  // The air-mouse cursor (nas-tv `pointer`): moved by the remote, it
  // highlights what it is over; a click presses it.
  const [cur, setCur] = createStore({ x: window.innerWidth / 2, y: window.innerHeight / 2, shown: false, pick: null, picked: false });
  let curTimer, hovered = null, lastEdge = 0, edgeArmed = true;
  // THE POINTER BUTTON IS A TOGGLE (owner, 2026-10-21) and sends nothing
  // itself. While it is on, even a still hand trickles tiny motion; off, the
  // motion stops dead. So: motion after a quiet spell = on (the cursor comes
  // back at the centre); 1.5 s of none = off (hidden). OK clicks under the
  // cursor ONLY while it shows - no clicks anywhere unseen.
  const click = () => {
      // LABEL: debug-pick: OK under the pointer logs what it is on, it does not press it
      const p = pickAt(cur.x, cur.y);
      if (!p) return;
      const cls = [...p.el.classList].slice(0, 4).join(".");
      log(`debug pick: ${p.crumbs} | ${p.el.tagName.toLowerCase()}${cls ? "." + cls : ""} | "${p.text}" | ` +
          `${Math.round(p.w)}x${Math.round(p.h)} at ${Math.round(p.x)},${Math.round(p.y)} | home ${pos.si},${pos.ci},${pos.ri}`);
      setCur("picked", true);
      setTimeout(() => setCur("picked", false), 400);
  };
  const pointer = (e) => {
    // Remote units are about one CSS pixel at 1080p; scale to this screen.
    const k = window.innerWidth / 1920;
    const from = cur.shown ? cur : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    setCur({ x: Math.max(0, Math.min(window.innerWidth - 1, from.x + e.dx * k)),
             y: Math.max(0, Math.min(window.innerHeight - 1, from.y + e.dy * k)), shown: true });
    { const p = pickAt(cur.x, cur.y); setCur("pick", p && { x: p.x, y: p.y, w: p.w, h: p.h, crumbs: p.crumbs }); }   // LABEL: debug-pick
    // LABEL: search-drop: the pointer moving off the bar or the dropdown
    // keeps the dropdown open on its way (crossing the rows below shut it).
    if (focused?.classList?.contains("searchfield") || focused?.classList?.contains("sfopt")) document.body.classList.add("drophold");
    clearTimeout(curTimer);
    curTimer = setTimeout(() => { setCur("shown", false); hovered = null; document.body.classList.remove("drophold"); }, 1500);
    // THE POINTER WORKS ON EVERY SCREEN (owner, 2026-10-21: The pointer works for it too, and for future UI). A screen whose choice nas-tv
    // keeps (actions list, picker, Controls) marks its items data-sel +
    // data-owner: pointing tells nas-tv, and OK (handled there) acts on it.
    if (acts() || app() || panel()) {
      const el = document.elementFromPoint(cur.x, cur.y)?.closest("[data-sel]");
      if (el && el !== hovered) {
        hovered = el;
        fetch(el.dataset.owner, { method: "POST", body: JSON.stringify({ sel: Number(el.dataset.sel) }) });
      }
      return;
    }
    // THE EDGES SCROLL (owner, 2026-10-21: It doesn't scroll up (bug)): the
    // section above is off screen, so there is nothing to point at. Pushing
    // against the top edge brings in the section above, the bottom edge the
    // one below, one section per second at most.
    // ONE STEP PER PUSH (owner, 2026-10-21: It scrolls too far): an edge
    // fires once, then waits until the cursor has left every edge.
    const edge = window.innerHeight * 0.02, now = Date.now();
    const side0 = window.innerWidth * 0.015;
    const atEdge = cur.y <= edge || cur.y >= window.innerHeight - 1 - edge
      || cur.x <= side0 || cur.x >= window.innerWidth - 1 - side0;
    if (!atEdge) edgeArmed = true;
    if (edgeArmed && atEdge && now - lastEdge > 300 && tour) {
      if (cur.y <= edge && e.dy < 0 && pos.si > 0) { lastEdge = now; edgeArmed = false; hovered = null; return tour.move({ section: pos.si - 1 }); }
      if (cur.y >= window.innerHeight - 1 - edge && e.dy > 0) { lastEdge = now; edgeArmed = false; hovered = null; return tour.move({ section: pos.si + 1 }); }
      // Left and right edges page the rail sideways, a column at a time.
      const side = window.innerWidth * 0.015;
      if (cur.x <= side && e.dx < 0) { lastEdge = now; edgeArmed = false; hovered = null; return tour.move({ dir: "left" }); }
      if (cur.x >= window.innerWidth - 1 - side && e.dx > 0) { lastEdge = now; edgeArmed = false; hovered = null; return tour.move({ dir: "right" }); }
    }
    // Not while parked on an edge: there the cursor sits on the column peeking
    // in, and taking that as the place made the next push jump past it (right
    // scrolled several, left one).
    if (atEdge) return;
    const el = document.elementFromPoint(cur.x, cur.y)?.closest(HOVERS);
    // Only what is wholly on screen: the column peeking in at the right is a
    // hint, not a place (pointing at it made the next push skip a column).
    const r = el?.getBoundingClientRect();
    if (r && (r.right > window.innerWidth + 1 || r.left < -1)) return;
    if (el && el !== hovered) { hovered = el; tour?.point(el); }
  };
  // The volume display: every press shows the level for 2 s, at 100 too.
  const [vol, setVol] = createSignal(null);
  // A notice from nas-tv /notify (a deploy warning, the home): a pill at the
  // top centre for its seconds; only a live one shows.
  const [notice, setNotice] = createSignal(null);
  // LABEL: ab-loop: A GAPLESS LOOP WRAPS EVERY CLOCK (owner, 2026-11-01: The timeline and visualizer don't follow the loop (bug)). nas-tv loops a..b
  // inside ffmpeg and says so in nowplaying.loop; each clock on the page runs
  // from np.started, so at each wrap np.started moves on by one loop's length
  // (at the song's rate) and the timeline, visualizer, lyrics and mini bar all
  // wrap with the sound, with nothing of their own to change.
  let loopTimer;
  const loopWatch = () => {
    clearTimeout(loopTimer);
    const n = np();
    if (!n || !n.loop || n.paused || !n.started) return;
    const [a, b] = n.loop, rate = n.rate ?? 1, span = (b - a) / rate;
    const t = (Date.now() / 1000 - n.started) * rate;
    const wait = t >= b ? 0 : (b - t) / rate;
    loopTimer = setTimeout(() => {
      const m = np();
      if (m !== n) return;
      const passes = Math.max(1, Math.floor(((Date.now() / 1000 - m.started) * rate - a) / (b - a)));
      setNp({ ...m, started: m.started + passes * span });
      loopWatch();
    }, wait * 1000);
  };
  let noticeTimer;
  const [delayPop, setDelayPop] = createSignal(null);
  const [playPop, setPlayPop] = createSignal(null);
  let playTimer;
  let delayTimer;
  const [combo, setCombo] = createSignal(null);
  let comboTimer;
  const [sync, setSync] = createSignal(null);
  let volTimer;
  const [grace, setGrace] = createSignal(true);
  setTimeout(() => setGrace(false), GRACE_MS);
  let tour = null, pendingMove = null;
  const [closingPanel, setClosingPanel] = createSignal(null);
  // LABEL: panel-reach: a reloaded page on its way back to the open song panel
  // (Home is built and scrolled to the song's row first): everything greyed
  // and the remote ignored until the panel is there (owner, 2026-11-10:
  // everything greyed out and inputs blocked until we reach it).
  const [reaching, setReaching] = createSignal(false);
  let reachSafety;
  const reach = (on) => {
    setReaching(on); clearTimeout(reachSafety);
    if (on) reachSafety = setTimeout(() => { log("panel-reach: 9 s and not there, ungreyed"); setReaching(false); }, 9000);
  };
  // Each fresh open mounts a NEW Panel (keyed on this): the one still held by
  // a closing iris was reused and its strip slid 0 -> 1240 px on open (owner,
  // 2026-11-02: the hero card disappears and slides right to left).
  const [warmPanel, setWarmPanel] = createSignal(null);   // LABEL: panel-warm: the last panel shown, kept mounted
  createEffect(() => { const x = panel(); if (x) setWarmPanel(x); });
  setClosingRef = setClosingPanel;
  // LABEL: quick-facts: at the top and bottom of every hour (owner,
  // 2026-11-02: they're supposed to show at the top and bottom of the hour).
  let factsSlot = "";
  setInterval(() => {
    const d = new Date(), slot = `${d.getHours()}:${d.getMinutes() < 30 ? 0 : 30}`;
    if ((d.getMinutes() === 0 || d.getMinutes() === 30) && slot !== factsSlot) { factsSlot = slot; showFacts(np()); }
  }, 15000);
  const bootPanel = { done: false, e: null };   // LABEL: panel-boot   // LABEL: panel-out: held while it irises out
  const bind = (t) => {
    tour = t;
    // After start()'s own placement, so the replayed move wins.
    if (pendingMove) setTimeout(() => tour.move(pendingMove), 600);
  };

  // Every event kind's last arrival, for the fallback screen's debug panel.
  const [seen, setSeen] = createStore({});
  // IDLE: 5 s without the remote, the debug pills and any card the screen
  // edge cuts in half fade out over 500 ms; the next key brings them straight
  // back (owner, 2026-10-26: Idle: hide debug pills and half-clipped off-screen cards, fading over 500 ms after 5 s).
  let idleTimer, footerTimer;
  const footerSpace = hidden => {
    const items = [...document.querySelectorAll(".pside > .ptitle, .pside > .pcaption, .pside > .pscrub")];
    const before = items.map(el => el.getBoundingClientRect().top);
    document.documentElement.classList.toggle("idle-footer-hidden", hidden);
    // Layout changes once; the compositor moves the existing content into
    // its new places while the title uses the reclaimed footer space.
    items.forEach((el, i) => {
      const dy = before[i] - el.getBoundingClientRect().top;
      if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
        { duration: 450, easing: "cubic-bezier(.22,.68,0,1)" });
    });
  };
  const goIdle = () => {
    // LABEL: idle-hide: Home's columns hide at the edge like the panel's cards (owner, 2026-11-22: On home, adjacent cards auto-hide).
    for (const el of document.querySelectorAll(".cardshadow, .rail > .column, .paneltrack > *")) {   // the MiniCard is no .cardshadow
      const r = el.getBoundingClientRect();
      el.classList.toggle("offidle", r.width > 0 && (r.left < 0 || r.right > window.innerWidth));
    }
    document.documentElement.classList.add("idle");
    window.dispatchEvent(new Event("teca-idle"));   // LABEL: idle-centre
    clearTimeout(footerTimer);
    footerTimer = setTimeout(() => footerSpace(true), 500);
  };
  let wakeTimer;
  const wake = () => {
    clearTimeout(footerTimer);
    // The footer (Before/Next) comes back a moment later, and not at all when
    // the press closed the panel: bringing it back resized the cover card and
    // the strip slid under the closing iris (owner, 2026-11-02: The hero cover card slides as soon as the button is pressed (bug)).
    if (document.documentElement.classList.contains("idle-footer-hidden"))
      footerTimer = setTimeout(() => { if (!document.querySelector(".panel[data-iris]")) footerSpace(false); }, 300);
    if (document.documentElement.classList.contains("idle")) {
      document.documentElement.classList.add("waking");
      clearTimeout(wakeTimer);
      wakeTimer = setTimeout(() => document.documentElement.classList.remove("waking"), 520);
    }
    window.dispatchEvent(new Event("teca-wake"));   // LABEL: idle-centre
    document.documentElement.classList.remove("idle");
    for (const el of document.querySelectorAll(".offidle")) el.classList.remove("offidle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(goIdle, TIMEOUT.m);
  };
  wake();
  let listWait = 0;
  const take = (e) => {
    if (e && e.kind) setSeen(e.kind, { at: e.at, seq: e.seq, on: e.on, title: e.title, hid: e.hid });
    if ((e.kind === "move" || e.kind === "combo") && Date.now() / 1000 - e.at < 5) wake();
    if (e.kind === "home") {
      // The FIRST home shows at once (nothing to keep showing meanwhile); a
      // REFRESH waits for its pictures, so the screen never swaps to blanks.
      if (!state.home) { setState("home", e); preload(e); }
      else preload(e).then(() => {
        setState("home", reconcile(e, { key: "id" }));
        requestAnimationFrame(() => document.querySelectorAll(".column.rerolling").forEach((c) => c.classList.remove("rerolling")));   // LABEL: reshuffle-fresh
      });
    }
    else if (e.kind === "nowplaying") {
      // Paused or resumed: a flash like the volume's (owner, 2026-10-25:
      // show a pause/play flash like the volume). Same song only, and live.
      const was = np();
      if (was && was.hid === e.hid && !!was.paused !== !!e.paused && Date.now() / 1000 - e.at < 5) {
        setPlayPop({ paused: !!e.paused });
        clearTimeout(playTimer);
        playTimer = setTimeout(() => setPlayPop(null), 1200);
      }
      setNp(e); setShow(null); setStarting(null);
      loopWatch();
      if (!String(e.hid).startsWith("preview:")) setLastSong(e); // a preview is not "last music"
    }
    else if (e.kind === "stopped") { setNp(null); setStarting(null); loopWatch(); }
    // A replayed snapshot older than the phone's 30s heartbeat is stale.
    // A panel opened on the TV (e.tv) stays across a page reload however old;
    // the phone's re-sends every 10 s, so its snapshot goes stale at 40 s.
    else if (e.kind === "bye") tecaIris(true);   // LABEL: teca-bye
    else if (e.kind === "facts") showFacts(np());   // LABEL: quick-facts: 0 0 4
    else if (e.kind === "panel") {
      // LABEL: queue-move: Up/Down in Up next is the whole panel again with qsel changed (nas-tv queue_move).
      // Only the highlight moves: taking it as a new panel rebuilt every card, 1000+ DOM changes a press
      // (tools/pressprobe.mjs; owner, 2026-11-19: the movement response is not the smoothest).
      setQsel(e.qsel || 0);
      if (e.open && panel() && panelKey(e) === panelKey(panel())) return;
      // LABEL: panel-out: the panel stays up as a card and irises out.
      // LABEL: panel-boot: the first open after the page starts waits for
      // Home to be built, then comes in through the scroll and the iris.
      if (e.open && !panel() && !bootPanel.done && BOOTING) {
        // Coming back from "hello": the panel is loaded behind it and the
        // page irises in onto it, already there (pageReady waits for it).
        bootPanel.done = true;
        setPanelCard(e.card != null ? Math.min(e.card, CARDS.length - 1) : 0);
        setPanel(e.tv || Date.now() / 1000 - e.at < 40 ? e : null);
        return;
      }
      else if (e.open && !panel() && !bootPanel.done && Date.now() - PAGE_T0 < 15000 && (e.tv || Date.now() / 1000 - e.at < 40)) {
        bootPanel.done = true;
        bootPanel.e = e;
        reach(true);   // LABEL: panel-reach
        const tries = Date.now();
        const go = () => {
          if (!bootPanel.e) return reach(false);             // closed meanwhile
          const ok = panelBoot(tour, () => {
            const b = bootPanel.e; bootPanel.e = null;
            if (b && !panel()) { setPanel(b); panelIrisIn(b.hid); }
            reach(false);
          });
          if (!ok && Date.now() - tries < 8000) return void setTimeout(go, 250);   // Home not built yet
          if (!ok) { const b = bootPanel.e; bootPanel.e = null; if (b) setPanel(b); reach(false); }
        };
        setTimeout(go, 600);
        if (e.card != null) setPanelCard(Math.min(e.card, CARDS.length - 1));
        return;
      }
      bootPanel.done = true;   // only a page's first panel comes in this way
      if (!e.open) bootPanel.e = null;
      // LABEL: panel-instant: closing is instant too (owner, 2026-11-10: It should also close instantly).
      if (!e.open && panel() && PANEL_IRIS_IN) panelIris(panel(), tour, setClosingPanel);
      else if (!e.open && panel()) { panelIris.cancel?.(); setClosingPanel(null); log(`panel out: ${panel().hid} instant (panel-instant)`); }
      else if (e.open && !panel() && panelIris.session && closingPanel()?.hid === e.hid) {
        // Opened again mid-way: it turns around, as often as presses come.
        const sess = panelIris.session;
        log(`panel in: ${e.hid} turns around (${sess.kind})`);
        sess.path?.go(sess.kind === "out" ? -1 : 1);
      }
      else if (e.open && !panel()) { setClosingPanel(null); panelIrisIn(e.hid); }
      // The card stays put while the panel irises out (owner, 2026-11-02:
      // the hero card in the song panel keeps shifting when I exit: the reset
      // to the cover slid the cards under the iris); a fresh open picks it.
      if (e.open && !panel()) setPanelCard(e.card != null ? Math.min(e.card, CARDS.length - 1) : 0);   // a reloaded page lands on the card it was on
      setPanel(e.open && (e.tv || Date.now() / 1000 - e.at < 40) ? e : null);
    }
    else if (e.kind === "audio_setup") setAudioSetup(e);
    else if (e.kind === "blank") { if (!!e.on !== blank()) tecaIris(!!e.on, null, "", true); setBlank(!!e.on); }   // LABEL: tv-blank: out to black, then the backlight; in after it
    else if (e.kind === "show") setShow(e);
    else if (e.kind === "list") {
      listWait++;   // a newer list event cancels a waiting open
      // An All pressed while the page is still scrolling to the card waits
      // for the scroll to land, so the card grows from where it ends up
      // (owner, 2026-10-26: Show-full-card waits for the first scroll animation to finish).
      if (e.open && !lstate.list && !sstate.search && !e._landed) {
        const pg = document.querySelector(".viewport .page");
        const moving = (pg?.getAnimations({ subtree: true }) ?? []).filter((a) =>
          a instanceof CSSTransition && a.transitionProperty === "transform" && a.playState === "running");
        if (moving.length) {
          const mine = ++listWait;
          // A wait with nothing on screen reads as lag (owner, 2026-10-26: A wait with no action looks like lag; show a spinner): the
          // card's All button wears a ring that fills over exactly the time
          // the scroll has left, so it lands full as the card grows.
          const left = Math.max(...moving.map((a) => {
            const t = a.effect.getComputedTiming();
            return t.endTime - (a.currentTime ?? 0);
          }));
          const btn = fromEl?.querySelector(".showall");
          let ring;
          if (btn && left > 50) {
            ring = document.createElement("span");
            ring.className = "waitring";
            ring.innerHTML = '<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" pathLength="100" /></svg>';
            ring.style.setProperty("--wait", `${left}ms`);
            btn.appendChild(ring);
          }
          Promise.all(moving.map((a) => a.finished.catch(() => {}))).then(() => {
            ring?.remove();
            if (mine === listWait) take({ ...e, _landed: true });
          });
          return;
        }
      }
      // Opening from Home: the home cards FADE out under the growing card
      // instead of vanishing (owner, 2026-10-26: Other cards fade out; they don't cut). Home is rebuilt for the list, so a still copy of it
      // takes its place for the fade.
      // The card is measured NOW, after the scroll has landed (listWait), not
      // when it was highlighted: a highlight taken mid-scroll gave the grow a
      // start where the card had been (owner, 2026-10-26: The expand starts from where the card is mid-scroll).
      if (e.open && !lstate.list && fromEl?.isConnected) fromCard = fromEl.getBoundingClientRect();
      if (e.open && !lstate.list && !sstate.search) {
        const pg = document.querySelector(".viewport .page");
        if (pg) {
          const shot = document.createElement("div");
          shot.className = "viewport homeshot";
          // ...without the card that grows: the stand-in is it (one shadow).
          fromEl?.setAttribute("data-growing", "");
          shot.appendChild(pg.cloneNode(true));
          fromEl?.removeAttribute("data-growing");
          shot.querySelector("[data-growing]")?.style.setProperty("visibility", "hidden");
          document.body.appendChild(shot);
          fadeCards(shot, false, 450).then(() => shot.remove());
        }
      }
      if (!e.open) setLstate("list", null);
      else if (!lstate.list || lstate.list.key !== e.key) setLstate("list", e);
      else setLstate("list", reconcile(e, { key: "id" }));
    }
    else if (e.kind === "search") {
      requestAnimationFrame(rehome);   // a pressed button that went away hands the highlight to what replaced it
      if (!e.open) setSstate("search", null);
      else if (!sstate.search) setSstate("search", e);
      else setSstate("search", reconcile(e, { key: "id" }));
    }
    else if (e.kind === "app") { setKnobsLive(null); setApp(e.app === "teca" ? null : e); }   // LABEL: tv-knobs: the app's knobs are newer
    else if (e.kind === "quick") setQuick(e.open ? e : null);
    else if (e.kind === "mix") setMix(e);
    else if (e.kind === "actions") setActs(e.open ? e : null);
    else if (e.kind === "homeplace") { homePlace = e; placeSent = JSON.stringify({ sec: e.sec, col: e.col, hid: e.hid, si: e.si, ci: e.ci, ri: e.ri }); }
    else if (e.kind === "live") setLive(e.on ? e : null);
    else if (e.kind === "bars") setBars(e.items || []);   // LABEL: live-bars
    else if (e.kind === "video") {
      setVideoHid(e.playing ? e.hid : null);
      // A VIDEO HIDDEN UNDER HOME plays on in the mini bar, shaped like a
      // song (owner, 2026-10-26: A backgrounded video shows the same bar as music).
      setVnp(e.playing && e.hidden ? { video: true, hid: e.hid, title: e.title, art: e.art,
        duration: e.duration, paused: e.paused, position: e.position, rate: e.speed ?? 1,
        started: e.at - (e.position || 0) / (e.speed ?? 1), next: e.next, live: e.live } : null);
    }
    else if (e.kind === "pointer") pointer(e);
    else if (e.kind === "sync") {
      // A changed delay pops like the volume (owner, 2026-10-25: Show delay feedback that pops, like the volume does).
      const before = sync()?.delay;
      setSync(e.on ? e : null);
      if (e.on && before !== undefined && before !== e.delay && Date.now() / 1000 - e.at < 5) {
        setDelayPop({ ms: Math.round(e.delay * 1000), up: e.delay > before });
        clearTimeout(delayTimer);
        delayTimer = setTimeout(() => setDelayPop(null), 2000);
      }
    }
    else if (e.kind === "speakernames") setSpk({ ...spk(), ...(e.names || {}) });   // LABEL: speaker-names
    else if (e.kind === "chaos") setChaosOn(!!e.on);   // LABEL: kick-bump
    else if (e.kind === "picks") setPicks(e.hids ?? []);   // LABEL: pick-queue
    else if (e.kind === "knobs") setKnobsLive(e.knobs);   // LABEL: tv-knobs: a knob turn alone (1 KB, not the 816 KB app)
    else if (e.kind === "stems") setStemsMap({ on: !!e.on, parts: e.parts ?? null, soundcore: e.soundcore ?? null });   // LABEL: stem-speakers
    else if (e.kind === "volume" && Date.now() / 1000 - e.at < 5) {
      // The whole event: picking fields one by one dropped layout and cast (their rows never showed) and front (2026-12-05)
      setVol({ ...e, db: e.db || {}, n: (vol()?.n ?? 0) + 1 });
      clearTimeout(volTimer);
      volTimer = setTimeout(() => setVol(null), 2000);
    }
    else if (e.kind === "notice" && Date.now() / 1000 - e.at < 5) {
      // A toast card for its seconds; a newer one replaces it, secs 0 clears.
      clearTimeout(noticeTimer);
      if (!e.secs || !e.text) { setNotice(null); return; }
      setNotice({ ...e, n: (notice()?.n ?? 0) + 1 });
      noticeTimer = setTimeout(() => setNotice(null), e.secs * 1000);
    }
    else if (e.kind === "combo" && Date.now() / 1000 - e.at < 5) {
      // A digit combo being typed on the remote (remote.py COMBOS): what was
      // pressed and the combos it can still become, gone 3 s after the last key.
      setCombo(e.typed ? e : null);
      clearTimeout(comboTimer);
      comboTimer = setTimeout(() => setCombo(null), e.done ? 1500 : 3000);
    }
    else if (e.kind === "lights") takeLights(e);
    else if (e.kind === "screen" && Date.now() / 1000 - e.at < 5) {
      // OK pressed on the full-screen hint: flash it and say what happened.
      setScreenPress({ hid: e.hid, state: e.state, n: (screenPress()?.n ?? 0) + 1 });
    }
    else if (e.kind === "debug") setDebugOn(e.on !== false);
    else if (e.kind === "keyshow") setKeyShow(!!e.on);
    else if (e.kind === "guestqr") setGuestQr(e.on ? e.url : null);   // LABEL: guest-qr
    else if (e.kind === "key" && Date.now() / 1000 - e.at < 3) {
      // KEY PRESSES (owner, 2026-11-01: Show my button presses): newest first,
      // five at most; each fades after 2.5 s. A repeat of the same key counts up.
      const now = Date.now(), list = keys().filter((k) => now - k.t < 2500);
      if (list[0] && list[0].name === e.name && now - list[0].t < 600) list[0] = { ...list[0], n: list[0].n + 1, t: now };
      else list.unshift({ name: e.name, n: 1, t: now, id: e.seq });
      setKeys(list.slice(0, 5));
      requestAnimationFrame(() => setKeySide(keySideFor()));
      setTimeout(() => setKeySide(keySideFor()), 350);   // the focus moves a beat after the key
      setTimeout(() => setKeys((l) => l.filter((k) => Date.now() - k.t < 2500)), 2600);
    }
    else if (e.kind === "looks") setLooks(e.open ? e : null);
    else if (e.kind === "ground") {   // LABEL: panel-ground: Home's and the song panel's own
      const w = (n) => (n === "plain" ? "none" : `url("img/weave-${n || "mix"}.png")`);
      document.documentElement.style.setProperty("--weave", w(e.name));
      document.documentElement.style.setProperty("--panel-weave", w(e.panel || e.name));
    }
    else if (e.kind === "link") document.documentElement.classList.toggle("linked", !!e.on);
    // A video is about to take the screen: say what, until cog is stopped.
    // Only a live event shows it (a replayed snapshot is old news).
    else if (e.kind === "starting" && Date.now() / 1000 - e.at < 10) {
      // A video takes the screen and the page reloads after, which used to be
      // the only thing that cleared this. Anything else must clear it too: a
      // song starting, a stop, or 15 s at most (owner, 2026-10-21: The starting graphic can't be dismissed (bug)).
      // LABEL: video-iris: teca closes as a card onto black with the film's
      // title, the film then opens out of the middle (nas-tv video.py).
      // No "Starting" card any more: the iris is the whole announcement
      // (owner, 2026-11-02: Don't show 'starting...'; it conflicts with the new animation).
      LIVE_IRIS.pending = true;
      if (!document.getElementById("hellocard")) tecaIris(true, null, " ");   // LABEL: video-iris: plain black, no title (owner, 2026-11-04: Iris-out shows just black, no movie label)
      clearTimeout(startingTimer);
      startingTimer = setTimeout(() => setStarting(null), 15000);
    }
    else if ((e.kind === "move" || e.kind === "combo") && reaching()) log(`panel-reach: ${e.dir || e.kind} ignored, still reaching the panel`);   // LABEL: panel-reach
    // The Menu key (nas-tv /menu; Info's old job, owner 2026-10-25).
    else if (e.kind === "move" && e.dir === "menu") { if (Date.now() / 1000 - e.at < 5) info(); }
    else if (e.kind === "move" && e.dir === "info") { /* free in teca (help cards on app screens are apps.py's) */ }
    else if (e.kind === "move" && e.dir === "ok" && cur.shown && Date.now() / 1000 - e.at < 5) click();
    else if (e.kind === "move" && panel()?.face === "cover" && (!acts() || acts().embed) && !app() && !quick() && !sync() && !panel()?.inside && panel()?.level !== 1
      && panel()?.hood == null
      && Date.now() / 1000 - (panel()?.menu_at || 0) > 2 && Date.now() / 1000 - e.at < 5
      && (e.dir === "left" || e.dir === "right")) {
      setPanelCard((n) => stepCard(n, e.dir === "right" ? 1 : -1));
    }
    else if (e.kind === "move" && panel()?.face === "cover" && (!acts() || acts().embed) && !app() && !quick() && !sync() && !panel()?.inside && panel()?.level !== 1
      && panel()?.hood == null
      && Date.now() / 1000 - (panel()?.menu_at || 0) > 2 && (e.dir === "left" || e.dir === "right")) {
      setPanelCard(e.dir === "right" ? 1 : 0);
    }
    // An OK or Back from the past is never replayed (it would act again).
    else if (e.kind === "move" && (e.dir === "ok" || e.dir === "back") && Date.now() / 1000 - e.at > 3) {}
    else if (e.kind === "move") {
      // A move from the state snapshot replays the last place on reload.
      if (tour) tour.move(e); else pendingMove = e;
    }
    // "remote" (volume) events are ignored: the TV draws its own volume bar.
  };

  const es = new EventSource("/events");
  // A deploy drops the connection for a few seconds: say "reconnecting" only
  // when it has been gone 10s, so an expected blip stays invisible.
  const [lost, setLost] = createSignal(false);
  let lostTimer;
  es.onopen = () => { setOnline(true); clearTimeout(lostTimer); setLost(false); };
  es.onerror = () => { // EventSource reconnects on its own
    setOnline(false);
    clearTimeout(lostTimer);
    lostTimer = setTimeout(() => setLost(true), 10000);
  };
  es.addEventListener("state", (m) => {
    const last = JSON.parse(m.data);
    for (const e of Object.values(last).sort((a, b) => a.seq - b.seq)) take(e);
  });
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    take(e);
  };

  return (
    <div class="shell" classList={{ reaching: reaching() }}>
      <canvas class="ground" ref={(c) => requestAnimationFrame(() => drawBackdrop(c, window.innerHeight * 0.0017 * devicePixelRatio))} />
      {/* The linked ground, drawn once and faded in over the other: linking
          and unlinking are a cross-fade, never a redraw. */}
      <canvas class="ground linkedground" ref={(c) => requestAnimationFrame(() => drawBackdrop(c, window.innerHeight * 0.0017 * devicePixelRatio, true))} />
      <Show
        when={!show()}
        fallback={<div class="screen" style={{ "background-color": show().bg }}><h1 class="title">{show().text}</h1></div>}
      >
        <Show when={home()} fallback={grace() ? <Loading /> : <Debug online={online()} seen={seen} />}>
          <Home home={home()} np={np()} song={np() && !String(np().hid).startsWith("preview:") ? np() : lastSong()} search={search()} list={list()} playing={np()?.hid ?? videoHid()} bind={bind} />
        </Show>
        <Show when={np() || vnp() || live()?.hidden}><MiniBar np={np() || vnp() || { video: true, live: true, hid: live().id, title: live().title, art: live().logo }} /></Show>
        {/* LABEL: panel-warm: after its first open the panel stays mounted and
            is only hidden (display:none: the visualizers skip every frame
            while hidden, native-graphics offsetParent), so the next open is
            just a show (owner, 2026-11-10: Opening is instant too; keep it warm, at least for the card). */}
        <Show when={warmPanel()}>
          <div class="panelwarm" classList={{ asleep: !(panel() || closingPanel()) }}>
            <Panel panel={panel() || closingPanel() || warmPanel()} qsel={qsel()} asleep={!(panel() || closingPanel())} np={np()} selectedCard={panelCard()} acts={acts()} audioSetup={audioSetup()} />
          </div>
        </Show>
      </Show>
      <Cursor c={cur} />
      {/* One layer under every app screen: it fades in only when leaving
          teca, so going from one app to another never flashes teca's home
          through a fading screen (owner, 2026-10-22). */}
      {/* The screen showing: the app, or under the menu, the app it was opened over. */}
      <Show when={view() && view() !== "teca"}><div class="applayer" /></Show>
      <Show when={view() === "controls"}><Controls app={app()} /></Show>
      <Show when={view() === "loops"}><Loops app={app()} /></Show>
      <Show when={app()?.app === "picker"}><Picker app={app()} /></Show>
      <Show when={app()?.app === "lights"}><Lights app={app()} /></Show>
      <Show when={app()?.help}><Help app={app()} /></Show>
      <Show when={acts() && !acts().embed}><Actions a={acts()} /></Show>
      <Show when={quick()}><Quick q={quick()} np={np()} mix={mix()} /></Show>
      <Show when={looks()}><LooksMenu l={looks()} /></Show>
      <Show when={sync()}><SyncCheck s={sync()} /></Show>
      {/* keyed: each press is a new object, so the "Max" bump replays every time */}
      <Show when={playPop()} keyed>
        {(pp) => (
          <div class="volhud playhud">
            <Icon name={pp.paused ? "pause" : "play"} />
            <span class="vollevel">{pp.paused ? "Paused" : "Playing"}</span>
          </div>
        )}
      </Show>
      <Show when={delayPop()} keyed>
        {(d) => (
          <div class="volhud delayhud">
            <span class="delaylabel">Delay</span>
            <div class="volbar delaybar"><div style={{ left: `${50 + Math.max(-50, Math.min(50, d.ms / 10))}%` }} /></div>
            <span class="vollevel">{d.ms > 0 ? "+" : ""}{d.ms} ms</span>
          </div>
        )}
      </Show>
      {/* LABEL: volume-hud: not keyed, so a press updates the card in place;
          keyed, every press remounted it and the fade-in replayed as a flash. */}
      <Show when={vol()}>
        <div class={`volhud ${vol().level >= 100 ? "max" : ""}`}>
          {/* LABEL: volume-layout (owner, 2026-11-26): what plays and how the speakers carry it, on every press */}
          {/* LABEL: volume-layout line removed from the card (owner, 2026-12-05: Remove the top row 'Stereo -> ...') */}
          {/* LABEL: volume-hud (owner, 2026-11-09: Stack them all efficiently, same size; only the master is highlighted yellow): one row per speaker curve, same bars. */}
          <For each={[["Master", vol().muted ? 0 : vol().level ?? 0, true, "master"],
                      ...(vol().muted ? [] : [[spk().front, vol().front, false, "front"], [spk().sub, vol().sub, false, "sub"], [spk().rear, vol().rear, false, "rear"], [spk().centre, vol().centre, false, "centre"],
                                           ["Google", vol().cast, false, "cast"]].filter(r => r[1] != null))]}>
            {([name, v, master, key]) => (
              <div class={`volrow ${master ? "master" : ""}`} classList={{ dim: key === "front" && !!vol().front_note }}>
                {/* LABEL: volume-rolands: in Loops on the instant path, "Rolands, no keys" (they carry music only) */}
                {/* LABEL: speaker-icons: the channel by its place in the room, left of the person's name for it */}
                <span class="volname"><Icon name={{ master: vol().muted ? "speakerX" : "speakerHigh", front: "arrowCircleUp", rear: "arrowCircleDown", centre: "record", sub: "waveSine", cast: "screencast" }[key]} class="volicon" />
                  {key === "front" && vol().front_note ? `${name}, ${vol().front_note}` : name}
                  {/* Master's number beside its name, so every bar ends at the same padding (owner: margins the same on all sides; move the XX number somewhere better) */}
                  {master ? <span class="vollevel">{vol().muted ? "Muted" : v >= 100 ? "Max" : v}</span> : null}</span>
                {/* LABEL: volume-bars (owner, 2026-12-05: Volume menu: a bar chart of the sum of base and volume controls, no technical info): one scale for every row, full = 0 dB, empty =
                    -40 dB (the remote's floor is ~-38), so a bar is how loud that speaker really is (volume + its trim) and
                    the loudest row is the longest. Only Master keeps a number: where the remote is. */}
                {/* Two sections, no info lost (owner: different colours for the two sections on bars): solid = the speaker's
                    real level; the trim in its own colour, faint up to the remote's level (a cut) or orange past it (a lift). */}
                {(() => {
                  const w = (db) => Math.max(0, Math.min(100, (db + 40) / 40 * 100));
                  const m = vol().muted ? 0 : vol().db.master == null ? v : w(vol().db.master);
                  const r = vol().muted ? 0 : vol().db[key] == null ? v : w(vol().db[key]);
                  return <div class="volbar">
                    <div style={{ width: `${Math.min(m, r)}%` }} />
                    <div class={r < m ? "cut" : "lift"} style={{ left: `${Math.min(m, r)}%`, width: `${Math.abs(m - r)}%` }} />
                  </div>;
                })()}
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={live()}>
        <Show when={live().url === "teca:laptop"} fallback={<LivePlayer live={live()} />}><BarsPanel live={live()} items={bars()} /></Show>
      </Show>
      <Show when={notice()} keyed>
        {/* THE TOAST (owner, 2026-10-26: A proper toast card: shown for 5 seconds, OK button auto-highlighted): a solid card at
            the top centre, icon and words, a button already highlighted when
            OK does something (the deploy override, nas-tv DEPLOY), and a
            line that runs out over its seconds. */}
        {(n) => (
          <div class="toast" classList={{ warn: !!n.warn }}>
            <div class="toastrow">
              <Icon name={n.icon || "bell"} />
              <span class="toasttext">{n.text}</span>
              <Show when={n.button}><span class="toastbtn focus" style={{ "--arm": `${n.arm ?? 0}s` }}>{n.button}</span></Show>
            </div>
            <div class="toastclock" style={{ "animation-duration": `${n.secs}s` }} />
          </div>
        )}
      </Show>
      {/* The remote's combo hint (owner, 2026-10-25: Show what was pressed on screen, with the options available, like autocomplete): the keys so
          far, then each combo they can finish, its typed part lit. */}
      <Show when={combo()} keyed>
        {(c) => (
          <div class="combo" aria-hidden="true">
            <div class="combotyped">{c.typed}</div>
            <For each={c.options}>
              {([keys, what]) => (
                <div class="comborow" classList={{ done: c.done }}>
                  <span class="combokeys"><b>{keys.slice(0, c.typed.length)}</b>{keys.slice(c.typed.length)}</span>
                  <span>{c.done ? `${what}...` : what}</span>
                </div>
              )}
            </For>
            <Show when={!c.options.length}><div class="comborow">No combo starts with that</div></Show>
          </div>
        )}
      </Show>
      <Show when={starting()}>
        <div class="starting"><div class="startcard">
          <div class="rcaption">Starting</div>
          <div class="starttitle">{starting()}</div>
        </div></div>
      </Show>
      <div class="link">{lost() ? "reconnecting" : ""}</div>
      <Show when={debugOn()}><StatusLine /><FrameCorner /><NerdStats np={np()} video={videoHid()} where={where()} /></Show>
      {/* What is on screen, by its source name, so "this panel" has a name
          (owner, 2026-10-25: Show the component id in the top-left corner (moved from bottom-left).move breadcrumps top left")
          name so we know what panel im referring to"). */}
      <Show when={debugOn()}><div class="whereline" aria-hidden="true">{where()}</div></Show>
      <Show when={guestQr()}>{(url) => <GuestQr url={url()} />}</Show>
      <Show when={keyShow() && keys().length}>
        <div class="keyshow" classList={{ right: keySide() === "right" }} aria-hidden="true">
          <For each={keys()}>{(k) => <div class="keychip">{k.name}{k.n > 1 ? ` x${k.n}` : ""}</div>}</For>
        </div>
      </Show>
      {/* The page fades in from black when it starts (after a video, the
          TV is re-locking to the new signal meanwhile; nas-tv docs/video.md). */}
      <div class="bootcover" />
    </div>
  );
}

// LABEL: guest-qr (owner, 2026-11-08: A QR card to scan, to add to the queue):
// a solid card top right, the QR on white (phones need the contrast), what it
// does in one line and the address for anyone without a camera. nas-tv serves
// the page it opens (guest.py); Menu > Looks > Guest QR turns it on and off.
function GuestQr(props) {
  const svg = () => {
    const q = qrcode(0, "M");
    q.addData(props.url);
    q.make();
    return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  };
  return (
    <div class="guestqr pcard" aria-hidden="true">
      <div class="gqcode" innerHTML={svg()} />
      <div class="gqtext"><div class="gqhead">Add a song</div>
        <div class="gqsub">Scan with your phone camera, search, tap Add</div>
        <div class="gqurl">{props.url.replace(/^http:\/\//, "")}</div></div>
    </div>
  );
}

startMeter(__BUILD__);
// The shell's "Loading the TV page..." (index.html) goes once the app draws.
const root = document.getElementById("root");
root.textContent = "";
// A picture that fails to load is hidden, never drawn as the browser's
// broken-image icon (owner, 2026-11-01: Album covers show the browser's default icon instead of the image (bug)). Hidden, not removed: the box keeps its
// size and its hue shows through. Error events do not bubble, so capture.
document.addEventListener("error", (e) => {
  const t = e.target;
  if (t instanceof HTMLImageElement) { console.warn("art failed", t.src.slice(0, 160)); t.style.visibility = "hidden"; }
}, true);
document.addEventListener("load", (e) => {
  const t = e.target;
  if (t instanceof HTMLImageElement && t.style.visibility === "hidden") t.style.visibility = "";   // reused for a good src
}, true);

render(App, root);
// LABEL: teca-bye: a page that started from Chrome's boot page ("right back"
// on black) irises in from the middle once Home has had a moment to build.
if (BOOTING) {
  helloCard(true);
  // LABEL: video-iris: back from a film, the black is the film's shut iris:
  // no "back" word, teca opens out of the same dot.
  // Teca then GROWS OUT of that dot (owner, 2026-11-02: Ideally it fits right into teca): the page itself is the window opening, the
  // reverse of the film's close; a restart keeps the hello card's iris.
  window.__filmBack = fetch("/film_back").then((r) => r.json()).then((j) => !!j.film).catch(() => false);
  // The remote is held until it has come in (nas-tv /keyhold, 20 s at most).
  fetch("/keyhold", { method: "POST", body: JSON.stringify({ secs: 20 }) }).catch(() => {});
  const unhold = () => fetch("/keyhold", { method: "POST", body: JSON.stringify({ secs: 0 }) }).catch(() => {});
  Promise.all([pageReady(), window.__filmBack]).then(([, film]) => {
    // Outside in, after a film too (owner, 2026-11-03): the black card
    // squeezes to the middle off teca.
    return tecaIris(false, unhold);
  });
}
