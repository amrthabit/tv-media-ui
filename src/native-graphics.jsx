import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { profileDraw, syncSample } from "./hitches.js";
import { squeezeRow, tilePixels } from "./tile-rows.js";
import { glPainter, jsPaint, LANES } from "./gl-raster.js";

// LABEL: panel-calm (owner, 2026-11-03: New content fades in after it loads, without blocking): while the song
// panel irises, its canvases draw nothing and load nothing; after it they
// load, draw, and fade in (theme.css .panel canvas).
export const panelIrising = () => !!document.querySelector(".panel[data-iris]");
export const panelCalm = async (signal) => {
  while (panelIrising() && !signal?.aborted) await new Promise((ok) => setTimeout(ok, 50));
};
import { TIMEOUT } from "./timeouts.js";

// Prepared image frames in native TV pixels. Keep a short window ahead of
// the clock; old GPU images are released instead of retaining a whole song.
// Without createImageBitmap: an <img> decoded ahead with decode().
const decoded = (b) => { const im = new Image(); im.src = URL.createObjectURL(b); return im.decode().then(() => im); };

// Shared display weighting for frequency graphics. Audio is never filtered.
const FREQ_EDGE = [[0, 0], [20, 0], [35, 1], [14000, 1], [20000, 0]];
const freqX = hz => Math.log1p(hz / 20) / Math.log1p(20000 / 20);
const frequencyMasks = new WeakMap();
function softenFrequencyEdges(g, W, H, cut = 0) {
  // cut: the share of the left edge (0-20 Hz) a graphic drops and stretches
  // over (owner, 2026-10-31: The black left 10% can be used). Then the low taper goes with it: the left edge starts lit.
  let cached = frequencyMasks.get(g);
  if (!cached || cached.width !== W || cached.cut !== cut) {
    const ink = g.createLinearGradient(0, 0, W, 0);
    for (const [hz, a] of FREQ_EDGE) {
      if (cut && hz <= 35) continue;
      ink.addColorStop(Math.max(0, (freqX(hz) - cut) / (1 - cut)), `rgba(0,0,0,${a})`);
    }
    if (cut) ink.addColorStop(0, "rgba(0,0,0,1)");
    cached = { width: W, cut, ink }; frequencyMasks.set(g, cached);
  }
  g.globalCompositeOperation = "destination-in";
  g.fillStyle = cached.ink; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = "source-over";
}

// ON SCREEN OR NOTHING (owner, 2026-10-26: Are hidden cards really hidden, or are they still rendered?): a card scrolled off the strip's edge is not
// display:none, so offsetParent alone kept it drawing and fetching every
// frame. onScreen says whether any of it is in the viewport.
function onScreen(get) {
  // Measured each frame (one layout read), not an IntersectionObserver: its
  // notices stopped coming for canvases in cards that moved or re-showed,
  // and every graph froze (2026-10-26, "chrome stopped animating the graphs").
  return () => {
    const el = get();
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
  };
}

const BAND = 12;   // px per straight piece of the waterfall's curve
// Age in frames at each band edge, counted up from the bottom edge (cached per height).
// ONE SMOOTH CURVE, NO KINK (owner, 2026-10-28: Super fast but not instant, joining smoothly to the one above): how far up the card a row has
// risen, for its age t in seconds, is u = 0.85 (1 - e^(-t/0.8)) + 0.013 t
// (1 at 11.53 s, the span shown). The newest 0.3 s fill the bottom 27% (it
// runs fastest there), 2 s reach about 80%, and the rest slows to a crawl at
// the top; the speed changes smoothly all the way. (Tuned below: LEAD, FAST.)
const AGES = new Map();
const SPAN_S = 692 / 60;
// "that area of black bar needs to be wayyy faster, the rest the same"
// (owner, 2026-10-28): the curve above is shifted LEAD seconds (the rest keeps
// its speeds) and a fast term, FAST seconds long, takes the newest ~0.08 s down
// the bottom quarter, ~5000 px a second at the very bottom, easing smoothly
// into the curve above it.
const base = (ts) => 0.85 * (1 - Math.exp(-ts / 0.8)) + 0.013 * ts;
const LEAD = 0.22, FAST = 0.04;
// How far up the card (0 bottom, 1 top) a waterfall row is at `age` seconds,
// and its inverse: the analyser's grains ride the same curve (sand-tips).
const riseAt = (age) => base(age + LEAD) - base(LEAD) * Math.exp(-age / FAST);
const ageAt = (u) => { let lo = 0, hi = SPAN_S; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (riseAt(m) < u) lo = m; else hi = m; } return lo; };
function bandAges(H) {
  let a = AGES.get(H);
  if (a) return a;
  const rise = (t) => base(t * SPAN_S + LEAD) - base(LEAD) * Math.exp(-t * SPAN_S / FAST);   // t: 0..1 of the span
  // Start at the next whole strip above 90%, so every strip in the lower
  // 90% is bit-for-bit unchanged. The top gains 30 s of older history.
  const slowStart = Math.ceil(H * 0.9 / BAND) * BAND / H;
  a = [];
  for (let y = 0; ; y += BAND) {
    const u = Math.min(1, y / H);
    let lo = 0, hi = 1;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (rise(mid) < u) lo = mid; else hi = mid; }
    const older = u > slowStart ? 1800 * ((u - slowStart) / (1 - slowStart)) ** 3 : 0;
    a.push(692 * (lo + hi) / 2 + older);
    if (u >= 1) break;
  }
  AGES.set(H, a);
  return a;
}

// LABEL: pace-smoothing
// SLOW PARTS FLOW, FAST PARTS SNAP (owner, 2026-11-02: Detect fast vs slow sections: smooth, delayed animations on slow ones; immediate on fast ones for sync). PACE: from the song's drums
// stem (homeui's stems file, the analyser loads it), drum hits a second over
// 4 s around each frame; 1 a second or fewer is slow (0), 3 or more fast (1).
// Each picture is then a weighted average of the last SMOOTH_MAX frames at
// slow, none at fast: weights newest first n+1, n, ... 1, so the lag is about
// a third of the window (~35 ms at slow), the price of the flow.
const PACE = new Map();     // hid -> Float32Array, 0 slow .. 1 fast, per 60 fps frame
const SMOOTH_MAX = 6;       // frames averaged at the slowest (100 ms)
function paceOf(parts) {
  const F = Math.floor(parts.length / 2176), on = new Uint8Array(F), out = new Float32Array(F);
  let prev = 0, lastHit = -99;
  for (let f = 0; f < F; f++) {
    let e = 0;
    for (let i = 0; i < 544; i++) e += parts[f * 2176 + i];
    e /= 544 * 255;
    if (e - prev > 0.02 && f - lastHit >= 6) { on[f] = 1; lastHit = f; }
    prev = e;
  }
  let n = 0;
  for (let f = -120; f < F; f++) {
    if (f + 120 < F) n += on[f + 120];
    if (f - 121 >= 0) n -= on[f - 121];
    if (f >= 0) out[f] = Math.max(0, Math.min(1, (n / 4 - 1) / 2));
  }
  return out;
}
const smoothOf = (hid, f) => { const p = PACE.get(hid); return p && f < p.length ? Math.round(SMOOTH_MAX * (1 - p[f])) : 0; };

export function NativeGraphic(props) {
  const spec = () => props.view.startsWith("spectrogram");   // the waterfall, normal or wide
  let canvas, g, raf, cache = new Map(), last = "", source = "", shown = null, asked = 0;
  const visible = onScreen(() => canvas);
  createEffect(() => {
    const m = props.manifest;
    const next = m ? `${props.hid}|${m.version}` : "";
    // Same song and look: keep the canvas and its images. The manifest is
    // re-sent every few seconds (the card render's progress), and resetting
    // here blanked the graphics and refetched them (owner, 2026-10-25:
    // sometimes the spectrogram disappears and reloads).
    if (next === source && g) return;
    source = next;
    for (const e of cache.values()) e.im?.close?.();
    cache.clear(); last = ""; shown = null;
    if (canvas && m) {
      const size = props.view === "spectrogram" ? m.spectrogram_size : props.view === "spectrogram_wide" ? m.spectrogram_wide_size : m.sizes[props.view];
      // rows: a spectrogram can show any number of past frames (one row each).
      canvas.width = size[0]; canvas.height = props.rows || size[1];
      g = canvas.getContext("2d");
      g.imageSmoothingEnabled = spec();   // the waterfall is stretched between rows; the analyser stays pixel-exact
    }
  });
  const load = (chunk, m) => {
    const span = spec() ? m.tile_frames : m.atlas_frames;
    if (chunk < 0 || chunk * span >= m.frames) return null;
    let entry = cache.get(chunk);
    if (entry && (entry.ready || Date.now() < entry.retry)) return entry;
    // Decoded OFF the main thread (createImageBitmap) before it is ever
    // drawn: a plain <img> decoded its PNG inside the first drawImage, on the
    // frame, 20-47 ms each time a new atlas came up (2026-10-25 hitches).
    const key = source, url = `/visuals?hid=${encodeURIComponent(props.hid)}&view=${props.view}&chunk=${chunk}&v=${encodeURIComponent(m.version)}`;
    entry = { im: null, ready: false, retry: Infinity };
    cache.set(chunk, entry);
    fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then((b) => (typeof createImageBitmap === "function" ? createImageBitmap(b) : decoded(b)))
      .then((bm) => { if (source === key && cache.get(chunk) === entry) { entry.im = bm; entry.ready = true; last = ""; } else bm.close(); })
      .catch(() => { entry.retry = Date.now() + 2000; });
    return entry;
  };
  const draw = profileDraw(`raster-${props.view}`, () => {
    raf = requestAnimationFrame(draw);
    if (panelIrising()) return;   // LABEL: panel-calm: the panel's iris gets every frame
    const m = props.manifest;
    if (!m || !g) return;
    if (!canvas.offsetParent || !visible()) { shown = null; return; }   // hidden or off screen: draw nothing
    const now = props.clock();
    const f = Math.max(0, Math.min(m.frames - 1, Math.floor(now * m.fps)));
    // Latency, not staleness (owner, 2026-10-25: Stutter reports update less often; latency doesn't increase): how far the frame put up on the
    // last repaint was behind the clock at that repaint. Every draw picks
    // the frame for the clock now, so a stutter skips frames and this stays
    // under one frame (16.7 ms); it only grows when a frame could not be
    // drawn (its image missing). The gaps themselves are the stutter pills.
    if (shown !== null && asked > 0) syncSample(props.view, (asked - shown) * 1000);
    asked = now;
    const span = spec() ? m.tile_frames : m.atlas_frames;
    const fx = Math.max(0, Math.min(m.frames - 1, now * m.fps));   // the waterfall moves by fractions of a row
    const chunk = Math.floor(f / span), key = spec() ? `${source}|${fx.toFixed(2)}` : `${source}|${f}`;
    const current = load(chunk, m);
    // Ahead: two waterfall tiles (20 s), six analyser atlases (1.6 s), so a
    // slow server has seconds, not one frame, to deliver.
    for (let n = 1; n <= (spec() ? 2 : 6); n++) load(chunk + n, m);
    // Behind: as many tiles as the canvas is tall. 692 rows over 600-row
    // tiles reach two back for the first 92 frames of each tile; keeping only
    // one dropped that fetch every frame, and the bottom 13% went black for
    // 1.5 s every 10 s (owner, 2026-10-25: The bottom 10% of the spectrogram is clipped at random (bug)).
    const history = spec() ? bandAges(canvas.height) : null;
    const back = history ? Math.ceil(history[history.length - 1] / span) : 0;
    for (let n = 1; n <= back; n++) load(chunk - n, m);
    for (const [k, e] of cache) if (k < chunk-Math.max(1, back) || k > chunk+6) { e.im?.close?.(); cache.delete(k); }
    if (last === key) return;
    // The analyser waits for its atlas; the waterfall never freezes: it
    // scrolls on and leaves a missing tile's rows black until it lands (it
    // froze up to 1.5 s at each 10 s tile edge, 2026-10-25 sync meter).
    if (!current?.ready && !spec()) return;
    const W = canvas.width, H = canvas.height;
    if (spec()) {
      // THE NEWEST SECONDS GET THE SCREEN (owner, 2026-10-28: Invert the waterfall; the first 2 seconds take most of the screen.; the first try, the other way round, was wrong).
      // The card is upside down: the analyser sits at the bottom, bars hanging
      // from its top edge, and the waterfall rises from that lip. How far a
      // row has risen from the lip is u = 0.85 (1 - (1 - t)^5) + 0.15 t, t the
      // row's age as a share of the card's span: the newest 2 s (of ~11.5)
      // fill about half the card and move fastest (4x the average speed at
      // the lip), and old rows slow and squeeze toward the top edge. Drawn in
      // bands of BAND px, each a straight copy of the rows that belong there,
      // at the fractional frame under the clock so it moves smoothly. Older
      // rows are higher, so the source is not flipped.
      g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
      const ages = bandAges(H), cut = Math.round(W * (props.cut || 0));   // props.cut: share of the left edge dropped
      const top = fx + 1;   // the edge of the newest row
      for (let i = 0; i + 1 < ages.length; i++) {
        const y = Math.min(H, i * BAND), y1 = Math.min(H, (i + 1) * BAND), lo = top - ages[i + 1], hi = top - ages[i];   // source rows lo..hi, oldest first
        for (let n = Math.max(0, Math.floor(lo / span)); n * span < hi && n * span < m.frames; n++) {
          const image = load(n, m);
          if (!image?.ready) continue;
          const a = Math.max(lo, n * span), z = Math.min(hi, (n + 1) * span);
          if (z <= a) continue;
          const dy = H - y1 + (a - lo) / (hi - lo) * (y1 - y), dh = (z - a) / (hi - lo) * (y1 - y);
          g.drawImage(image.im, cut, a - n * span, W - cut, z - a, 0, dy, W, dh);   // the source's first `cut` columns (0-20 Hz) are not shown
        }
      }
    } else {
      g.clearRect(0, 0, W, H);   // the analyser's ground is transparent (homeui visuals v5)
      const cols = (m.view_cols && m.view_cols[props.view]) || m.atlas_cols;
      const slot = f % span;
      g.drawImage(current.im, slot % cols * W, Math.floor(slot / cols) * H, W, H, 0, 0, W, H);
    }
    if (spec()) softenFrequencyEdges(g, W, H, props.cut || 0);
    last = key;
    shown = f / m.fps;      // the song time now on screen (sync, hitches.js)
  });
  raf = requestAnimationFrame(draw);
  onCleanup(() => { cancelAnimationFrame(raf); cache.clear(); });
  return <canvas class={`native-graphic native-${props.view}`} ref={canvas} />;
}

// A ten-second stereo frequency window centred on the playhead. The NAS
// prepares each ten-second tile; this canvas only copies pixels from the
// two neighbouring tiles as the song clock advances.
export function NativeTimeline(props) {
  // A STRIP THAT ONLY MOVES (owner, 2026-10-25: The L/R graph is buggy): it was
  // a canvas redrawn 4 times a second (choppy) that stayed blank until three
  // tiles had loaded. Now the 10 s tiles are images end to end and the strip
  // slides under the centred playhead every frame (a transform, ui.md); a
  // tile still loading is a gap, not a blank card.
  let strip, wrap, raf;
  const visible = onScreen(() => wrap);
  const [tiles, setTiles] = createSignal([]);
  const tick = () => {
    raf = requestAnimationFrame(tick);
    const m = props.manifest;
    if (!m || !strip || !wrap.offsetParent || !visible()) return;
    const view = props.view || "stereo_timeline";
    const [w] = view === "stereo_diff" ? m.stereo_diff_size : m.timeline_size, span = m.tile_frames;
    const f = Math.max(0, Math.min(m.frames - 1, props.clock() * m.fps));
    const chunk = Math.floor(f / span), last = Math.ceil(m.frames / span) - 1;
    const first = Math.max(0, chunk - 1), end = Math.min(last, chunk + 1);
    const want = `${props.hid}|${m.version}|${view}|${first}|${end}`;
    if (want !== strip.dataset.want) {
      strip.dataset.want = want;
      const had = new Map(tiles().map((t) => [t.src, t]));
      const list = [];
      for (let n = first; n <= end; n++) {
        const src = `/visuals?hid=${encodeURIComponent(props.hid)}&view=${view}&chunk=${n}&v=${encodeURIComponent(m.version)}`;
        list.push(had.get(src) || { src, left: n * w, w });
      }
      setTiles(list);
    }
    // The playhead is the middle: frame f sits at w / 2.
    strip.style.transform = `translateX(${w / 2 - f * w / span}px)`;
  };
  raf = requestAnimationFrame(tick);
  onCleanup(() => cancelAnimationFrame(raf));
  return (
    <div class="native-timeline-wrap" classList={{ diff: props.view === "stereo_diff" }} ref={wrap}>
      <div class="timelinestrip" ref={strip}>
        <For each={tiles()}>{(t) => <img src={t.src} alt="" style={{ left: `${t.left}px`, width: `${t.w}px` }} />}</For>
      </div>
      <Show when={props.view === "stereo_diff"} fallback={<><span class="timeline-label left">L</span><span class="timeline-label right">R</span></>}>
        <span class="difflegend"><b class="dl">Left</b><b class="dc">Centre</b><b class="dr">Right</b></span>
      </Show>
      <i class="timeline-playhead" />
    </div>
  );
}

// THE ANALYSER DRAWN LIVE (owner, 2026-10-26: Lines look stretched vertically; fix the view): homeui's analyser (tv_visuals.py, analyser_wide) ported
// to the page, so it is drawn at whatever size its card is instead of a
// 260 px image stretched to 952. Same data and rules: one band per pixel
// (spectrum?bins=1768), the bounce (level up at once, falling by 0.82 a frame)
// and peak caps falling by EWMA (*0.98 a frame: fast up high, easing near the
// bar, a ~0.6 s half-life at 60 fps), each bar the hue of the loudest stem
// there at its raw level squared, red where three parts are within 6 dB and
// loud, and a line per stem. Chrome draws ~3500 rects and four lines a frame.
const LA_HUES = [[41, 184, 168], [255, 210, 63], [255, 138, 61], [167, 139, 250], [245, 245, 245], [74, 222, 128],
                 [251, 113, 133], [56, 189, 248], [232, 121, 249], [190, 242, 100], [34, 211, 238]];
const LA_STEPS = 28;
const LA_STYLE = LA_HUES.map((h) => Array.from({ length: LA_STEPS }, (_, k) => {
  const r = (k / (LA_STEPS - 1)) ** 2;
  return `rgb(${h.map((c) => Math.round(c * r)).join(",")})`;
}));
const LA_LINES = ["#ffd23f", "#ff8a3d", "#a78bfa", "#f5f5f5"];
const LA_GUITAR_LINE = "#fb7185", LA_PIANO_LINE = "#38bdf8";   // LA_HUES 6 and 7
// Lift the existing stem colors toward light at the tips; the soft shoulders
// use those same hues. Rectangles avoid a blur/filter on every frequency bin.
const LA_BAND = (hz) => Math.round(Math.log1p(hz / 20) / Math.log1p(20000 / 20) * 544);
// LABEL: drum-ranges
// DRUM RANGES (owner, 2026-11-02: Kicks become coloured markers, used as the audio-range marker): the drums'
// bars and line take a colour per frequency range, crude on purpose, as the
// hats above 5 kHz already did in green. [up to band n, hue index, line colour]:
// sub under 60 Hz fuchsia, kick 60-250 Hz yellow, body 250 Hz-2 kHz lime,
// crack 2-5 kHz cyan, hats above 5 kHz green.
const LA_DRUMS = [[LA_BAND(60), 8, "#e879f9"], [LA_BAND(250), 1, "#ffd23f"], [LA_BAND(2000), 9, "#bef264"],
                  [LA_BAND(5000), 10, "#22d3ee"], [544, 5, "#4ade80"]];
const drumHue = (n) => LA_DRUMS.find(([hi]) => n < hi)[1];
// LABEL: minicard: the drums' colour by range, blended over LA_DRUM_BLEND
// bands around each edge (owner, 2026-11-09: Swapping between stems is harsh; make it smooth).
// LABEL: stems-kit: homeui's kit colours (docs/stems.md there): kick yellow,
// snare lime, toms fuchsia, hi-hat green, ride and crash cyan.
const KIT_RGB = [[255, 210, 63], [190, 242, 100], [232, 121, 249], [74, 222, 128], [34, 211, 238], [34, 211, 238]];
function drumRGB(n) {
  const i = LA_DRUMS.findIndex(([hi]) => n < hi), c = LA_HUES[LA_DRUMS[i][1]];
  const half = 20;
  for (const j of [i - 1, i + 1]) {
    if (j < 0 || j >= LA_DRUMS.length) continue;
    const edge = j < i ? LA_DRUMS[j][0] : LA_DRUMS[i][0], d = Math.abs(n - edge);
    if (d < half) { const o = LA_HUES[LA_DRUMS[j][1]], t = 0.5 * (1 - d / half); return c.map((v, q) => v * (1 - t) + o[q] * t); }
  }
  return c;
}
// The drum LINE blends from one range's colour into the next over 40 bands
// around each edge, one stroke, never a gap (owner, 2026-11-02: Blend them, don't use transparency).
const LA_DRUM_BLEND = 40;   // was 16 (owner, 2026-11-06: Blend them more); homeui tv_visuals.py DRUM_BLEND matches
const drumInk = (n) => {
  for (let i = 0; i < LA_DRUMS.length - 1; i++) {
    const edge = LA_DRUMS[i][0], a = LA_HUES[LA_DRUMS[i][1]], b = LA_HUES[LA_DRUMS[i + 1][1]];
    if (n < edge - LA_DRUM_BLEND / 2) return a;
    if (n < edge + LA_DRUM_BLEND / 2) {
      const t = (n - (edge - LA_DRUM_BLEND / 2)) / LA_DRUM_BLEND;
      return a.map((c, j) => Math.round(c + (b[j] - c) * t));
    }
  }
  return LA_HUES[LA_DRUMS[LA_DRUMS.length - 1][1]];
};
const LA_KICK_LO = LA_BAND(40), LA_KICK_HI = LA_BAND(150);   // the kick's bands, in the drums stem
// LABEL: sand-tips: LESS SENSITIVE (owner, 2026-11-06: Kick highlight: less sensitive, it has false positives): a jump of 0.03 fired on
// bass notes and fills; now 0.06, and the frame must also be 25% over the
// kick's recent level (KICK_SLOW, a ~1 s average), so a loud steady bass
// line is not a kick.
const SAND_ONSET = 0.06;     // the kick energy must jump this much in a frame to count as a hit (was 0.03)
const SAND_OVER = 1.25;      // and stand this far over its recent level
const KICK_SLOW = 0.016;     // that level's EWMA step per frame (~1 s)
const SAND_SPREAD = 10;      // bands a grain is thrown sideways at most (of 544; ~17 px on the card)
const SAND_MIN = 0.06;       // a grain weaker than this is not dropped
const SAND_GAP = 8;          // frames: a kick rises over 2-3 frames, one hit each (THES-SG013: a hit every 0.63 s, its beat)
const LA_FADE = [[0, 0], [0.1, 0.4], [0.25, 1], [0.75, 1], [0.9, 0.4], [1, 0]];
// LABEL: owner-saturation
// SATURATION CARRIES WHO OWNS THE FREQUENCY (owner, 2026-11-02: Modulate colours slightly to carry more data in the visualizer): hue says which
// part, height how loud, and saturation how clearly that part wins there.
// A line where another part is louder pales toward grey, down to 60%; a
// tip pales the same way when the runner-up part is close behind.
const LA_SAT = [0.6, 0.73, 0.87, 1];
const desat = (c, s) => { const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; return c.map(v => Math.round(l + (v - l) * s)); };
const hexRgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const LA_TIPS = LA_HUES.map(h => LA_SAT.map(s => `rgb(${desat(h, s).map(c => Math.round(c + (255 - c) * 0.40)).join(",")})`));
const LA_TIPS_SH = LA_HUES.map(h => LA_SAT.map(s => `rgb(${desat(h, s).join(",")})`));
// HOT: a groove's colour, the hue pushed to full brightness then lifted 20%
// toward white (owner, 2026-11-02: New grooves: brighter colour, not white; red becomes hot red).
const hot = (h, lift) => { const k = 255 / Math.max(...h); return `rgb(${h.map(c => Math.round(c * k + (255 - c * k) * lift)).join(",")})`; };
const LA_HOT = LA_HUES.map(h => hot(h, 0.2)), LA_HOT_SH = LA_HUES.map(h => hot(h, 0));
const fadeAt = (u) => {
  for (let i = 1; i < LA_FADE.length; i++)
    if (u <= LA_FADE[i][0]) { const [p0, a0] = LA_FADE[i - 1], [p1, a1] = LA_FADE[i]; return a0 + (a1 - a0) * (u - p0) / (p1 - p0); }
  return 0;
};
const NB = 1768;
const LA_MIN_BAND = Math.ceil(NB * Math.log(2) / Math.log1p(20000 / 20));
const LA_MIN_STEM = Math.ceil(544 * Math.log(2) / Math.log1p(20000 / 20));

export function LiveAnalyser(props) {
  let canvas, g, raf, spec = null, parts = null, gp = null, kit = null;
  const kitAt = new Int32Array(6).fill(-99);
  let trailWas = {};   // LABEL: sand-trails: last frame's picks per part, to tell a new note
  let cur, pcur, gcur, kcur, kick = 0, kickAvg = 0, kickAt = -99, beat = 38, last = -1, roof = 1;
  // The grains, a ring: frame born, band, age offset on the waterfall, sideways throw (bands), strength, white (a hard kick).
  const GN = 16384, gS = new Uint8Array(GN), gH = new Int8Array(GN).fill(-1), gF = new Int32Array(GN), gL = new Int16Array(GN), gB = new Int16Array(GN), gA = new Float32Array(GN), gX = new Float32Array(GN), gV = new Float32Array(GN);
  let gHead = 0;
  const visible = onScreen(() => canvas);
  // Panel events replace the whole object, even for the same song. Only a
  // changed house id should cancel these requests and their retry timers.
  const song = createMemo(() => props.hid);
  createEffect(() => {
    const hid = song();
    if (!hid) return;
    spec = parts = gp = kit = null; last = -1;
    const controller = new AbortController();
    const report = (line) => fetch("/log", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ line: `LiveAnalyser ${hid}: ${line}` }) }).catch(() => {});
    // Homeui may still be splitting the stems when the panel opens. Load each
    // file independently, and retry missing files until this song leaves.
    for (const path of ["spectrum_wide", "stems", "stems_gp", "stems_kit"]) {   // LABEL: stems-kit: the drum kit too
      let timer, failures = 0;
      const ask = async () => {
        try {
          // The panel's iris runs first: decoding these (tens of MB) during it
          // cost a 63 ms frame at its start (flight recorder, 2026-11-03).
          await panelCalm(controller.signal);
          const r = await fetch(`/${path}?hid=${encodeURIComponent(hid)}`, { signal: controller.signal });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = new Uint8Array(await r.arrayBuffer());
          if (!data.length) throw new Error("empty file");
          if (controller.signal.aborted) return;
          if (path === "spectrum_wide") spec = data;
          else if (path === "stems") { parts = data; PACE.set(hid, paceOf(data)); }
          else if (path === "stems_kit") kit = data;
          else gp = data;
          last = -1;   // rebuild the held levels even if the song is paused
          report(`${path} ready (${data.length} bytes${failures ? `, after ${failures} retries` : ""})`);
        } catch (e) {
          if (controller.signal.aborted) return;
          // A song split with the four-part model has no guitar/piano file:
          // once its stems are in, a 404 for stems_gp is final, not a wait
          // (it was asked every 3 s for the whole song, 2026-11-02).
          if (path === "stems_gp" && parts && e.message === "HTTP 404") return void report("stems_gp: none (four-part split), not asking again");
          if (path === "stems_kit" && e.message === "HTTP 404") return void report("stems_kit: none (no GPU drum split), drums by range");
          if (!failures++) report(`${path} unavailable (${e.message}); retrying in 3s`);
          timer = setTimeout(ask, 3000);
        }
      };
      ask();
      onCleanup(() => clearTimeout(timer));
    }
    onCleanup(() => controller.abort());
  });
  // The tip's ink at band n: the loudest part's hue (drums by range, other as
  // guitar or piano), and how clearly it wins (saturation, owner-saturation).
  const tipInk = (pf, gf, n) => {
    let best = 0;
    for (let k = 1; k < 4; k++) if (parts[pf + k * 544 + n] > parts[pf + best * 544 + n]) best = k;
    let hue = best + 1, second = 0;
    for (let k = 0; k < 4; k++) if (k !== best) second = Math.max(second, parts[pf + k * 544 + n]);
    const top = parts[pf + best * 544 + n], lead = top ? (top - second) / top : 1;
    const sat = lead > 0.5 ? 3 : lead > 0.25 ? 2 : lead > 0.1 ? 1 : 0;
    // LABEL: stems-kit: where the drums win, the kit part loudest at this band
    // (kick yellow, snare lime, toms fuchsia, hi-hat green, ride/crash cyan,
    // as homeui's tv_visuals); without a kit, the frequency-range guess.
    if (hue === 1) {
      const kf = kit ? (pf / 2176) * 3264 : -1;
      if (kf >= 0 && kf + 3264 <= kit.length) {
        let kb = 0;
        for (let j = 1; j < 6; j++) if (kit[kf + j * 544 + n] > kit[kf + kb * 544 + n]) kb = j;
        hue = [1, 9, 8, 5, 10, 10][kb];
      } else hue = drumHue(n);
    }
    if (hue === 3 && gf >= 0) {
      const o = gp[gf + n], gu = gp[gf + 544 + n], pi = gp[gf + 1088 + n];
      hue = gu > o && gu >= pi ? 6 : pi > o && pi > gu ? 7 : 3;
    }
    return [hue, sat];
  };
  const step = (f, n) => {
    // Slow parts: each band is the weighted average of the last few frames.
    const sw = Math.min(f, smoothOf(song(), f));
    const avg = (arr, stride, i) => {
      if (!sw) return arr[f * stride + i] / 255;
      let t = 0, w = 0;
      for (let k = 0; k <= sw; k++) { const q = sw + 1 - k; t += arr[(f - k) * stride + i] * q; w += q; }
      return t / w / 255;
    };
    // LABEL: sand-tips
    // SAND (owner, 2026-11-02: The descending drop moves like sand dancing on the beat., then "the specs should travel with the
    // background they're drawing, and they just fade out and get replaced"):
    // on every kick (the drums' 40-150 Hz energy jumping) each band drops a
    // grain where the top stem line is (owner: they need to touch the top of the line at the beat). The grain then rides up with the waterfall row it
    // sits on (the waterfall's own rise curve, riseAt) and fades out over
    // two beats, as the next kicks drop new ones. Gravity and throws came
    // first: grains stuck under the roof and floated free of the picture.
    // Stepped on the 60 fps song clock, so a seek draws the same grains.
    let hit = 0;
    if (parts && (f + 1) * 2176 <= parts.length) {
      let e = 0;
      for (let i = LA_KICK_LO; i < LA_KICK_HI; i++) e += parts[f * 2176 + i];
      e /= (LA_KICK_HI - LA_KICK_LO) * 255;
      const over = e > kickAvg * SAND_OVER;
      kickAvg += (e - kickAvg) * KICK_SLOW;
      if (e - kick > SAND_ONSET && over && f - kickAt >= SAND_GAP) {
        hit = Math.min(1, (e - kick) * 4);
        if (f - kickAt <= 72) beat = Math.max(18, f - kickAt);   // frames between kicks: 0.3-1.2 s
        kickAt = f;
      }
      kick = e;
    }
    if (parts && (f + 1) * 2176 <= parts.length) {
      // LABEL: loud-gate: every stem level is gated here, so the lines, tips, sand
      // and trails all drop the quietest quarter (owner, 2026-11-09: Cut the bottom 25% in stems, including the visualizer).
      for (let i = 0; i < 2176; i++) { const v = gate(avg(parts, 2176, i)); pcur[i] = Math.max(v, pcur[i] * 0.82 + v * 0.18); }
    }
    if (gp && (f + 1) * 1632 <= gp.length) {
      for (let i = 0; i < 1632; i++) { const v = gate(avg(gp, 1632, i)); gcur[i] = Math.max(v, gcur[i] * 0.82 + v * 0.18); }
    }
    // LABEL: stems-kit: the kit's six lines, each piece's share of the drums
    // stem's level at that band (the pieces alone run far quieter than the
    // stem they came from), held like the other lines.
    if (kit && parts && (f + 1) * 3264 <= kit.length && (f + 1) * 2176 <= parts.length) {
      for (let n = 0; n < 544; n++) {
        let ks = 0;
        for (let j = 0; j < 6; j++) ks += avg(kit, 3264, j * 544 + n);
        const dr = avg(parts, 2176, n);
        for (let j = 0; j < 6; j++) { const i = j * 544 + n, v = ks > 0 ? gate(avg(kit, 3264, i) * dr / ks) : 0; kcur[i] = Math.max(v, kcur[i] * 0.82 + v * 0.18); }
      }
    }
    for (let b = 0; b < NB; b++) { const v = avg(spec, NB, b); cur[b] = Math.max(v, cur[b] * 0.82 + v * 0.18); }
    // LABEL: stems-kit: with the kit split, the sand drops only where a kit
    // piece hits (owner, 2026-11-09: Apply the same cut to the waterfall highlight., after the
    // mini card's highlight became "just the drum split getting activated"):
    // a piece whose energy jumps (vs 3 frames ago, at least 6 frames since its
    // last hit) drops grains at its own bands, in its colour.
    const kitOn = kit && (f + 1) * 3264 <= kit.length && f >= 3;
    if (kitOn) {
      const pp = PACE.get(song()), pace = pp && f < pp.length ? pp[f] : 0.5;
      for (let j = 0; j < 6; j++) {
        let now = 0, was = 0;
        for (let n = LA_MIN_STEM; n < 544; n += 4) { now += kit[f * 3264 + j * 544 + n]; was += kit[(f - 3) * 3264 + j * 544 + n]; }
        const n0 = (544 - LA_MIN_STEM) / 4 * 255, rise = (now - was) / n0;
        if (rise < 0.015 || f - kitAt[j] < 6) continue;
        kitAt[j] = f;
        const strike = Math.min(1, rise * 20);
        // LABEL: kick-bump: a kit kick tells the page (the song panel's cards bump).
        if (j === 0) {
          // How deep the kick is: its share of energy under 60 Hz (the background shakes on deep ones).
          let lo = 0, all = 0;
          for (let n = LA_MIN_STEM; n < LA_KICK_HI; n++) { const v = kit[f * 3264 + n]; all += v; if (n < LA_BAND(60)) lo += v; }
          window.dispatchEvent(new CustomEvent("teca-kick", { detail: { strike, depth: all ? lo / all : 0 } }));
        }
        for (let n = LA_MIN_STEM; n < 544; n++) {
          const ground = kcur[j * 544 + n];
          if (ground < 0.03) continue;
          const v = Math.min(1, ground * 2) * (0.25 + 0.75 * pace) * (0.5 + 0.5 * strike);
          if (v < SAND_MIN) continue;
          const i = gHead++ % GN;
          const u = ((((n * 2654435761) ^ (f * 40503)) >>> 0) % 2001) / 1000 - 1;
          gF[i] = f; gB[i] = n; gA[i] = ageAt(Math.max(pcur[n], pcur[544 + n], pcur[1088 + n], pcur[1632 + n]) / roof);
          gX[i] = u * SAND_SPREAD * strike * (1 - 0.7 * pace); gV[i] = v; gS[i] = 0; gH[i] = [1, 9, 8, 5, 10, 10][j];
          gL[i] = Math.round((2 + 6 * v) * beat);
        }
      }
    }
    // LABEL: sand-trails (owner, 2026-11-09: Waterfall highlight: top 1 for bass, top 3 for others and vocals; highlight vertical parts, not horizontal): every song frame the strongest peaks
    // of each melodic part drop a grain at their band, so as the waterfall
    // scrolls they stack into vertical traces that follow the notes (a held
    // note is a pillar). Bass: its 1 loudest band; other (or other, guitar,
    // piano with the six-stem split) and vocals: 3 each, 12 bands apart.
    if (parts && (f + 1) * 2176 <= parts.length) {
      const split = gp && gcur && (f + 1) * 1632 <= gp.length;
      // Half as many traces (owner, 2026-11-10: Halve the number of tracers and spikes): bass 1, vocals 2 (was 3), other 1 (was 3); split:
      // other, guitar, piano 1 each. 13 traces -> 6 (7 -> 4 unsplit).
      const picks = [[pcur, 1, 1, 2], [pcur, 3, 2, 4]];
      if (split) picks.push([gcur, 0, 1, 3], [gcur, 1, 1, 6], [gcur, 2, 1, 7]);
      else picks.push([pcur, 2, 1, 3]);
      const nowPicks = {};
      for (const [src, k, many, hue] of picks) {
        const got = [], before = trailWas[hue] || [];
        for (let m = 0; m < many; m++) {
          let best = -1, bv = 0.02;   // pcur/gcur are already gated (loud-gate): any level left counts
          for (let n = LA_MIN_STEM; n < 544; n++) {
            const v = src[k * 544 + n];
            if (v > bv && got.every((q) => Math.abs(q - n) >= 12)) { bv = v; best = n; }
          }
          if (best < 0) break;
          got.push(best);
          // The note's first grain, its strike (owner, 2026-11-09: The first strike of a note is highlighted hard): no pick of this part within 6
          // bands last frame means a new note: full strength (the hot colour, the
          // biggest core) and twice the life; the rest of the trail stays as is.
          const strike = before.every((q) => Math.abs(q - best) > 6);
          const i = gHead++ % GN;
          gF[i] = f; gB[i] = best; gA[i] = ageAt(bv / roof); gX[i] = 0;
          gV[i] = strike ? 1 : Math.min(1, 0.35 + bv); gS[i] = strike ? 1 : 0; gH[i] = hue; gL[i] = Math.round((strike ? 3 : 1.5) * beat);
        }
        nowPicks[hue] = got;
      }
      trailWas = nowPicks;
    }
    if (!kitOn && hit && parts && (f + 1) * 2176 <= parts.length) {
      const pp = PACE.get(song()), pace = pp && f < pp.length ? pp[f] : 0.5;
      for (let n = LA_MIN_STEM; n < 544; n++) {
        const ground = Math.max(pcur[n], pcur[544 + n], pcur[1088 + n], pcur[1632 + n]);
        if (ground < 0.03) continue;
        // ONE STRENGTH, CONTINUOUS (owner, 2026-11-02: Grooves vary in size and width: slow sections lighter and faded, fast sections solid): the line's height here, times
        // the pace (slow 0.25 .. fast 1), times the kick (0.5 .. 1). It sets
        // the grain's size, opacity, heat and life; weak points drop out, so
        // a groove is as long as the music makes it.
        const v = Math.min(1, ground * 2) * (0.25 + 0.75 * pace) * (0.5 + 0.5 * hit);
        if (v < SAND_MIN) continue;
        const i = gHead++ % GN;
        // Sideways: a small scatter, less in fast parts (solid grooves).
        const u = ((((n * 2654435761) ^ (f * 40503)) >>> 0) % 2001) / 1000 - 1;
        gF[i] = f; gB[i] = n; gA[i] = ageAt(ground / roof); gX[i] = u * SAND_SPREAD * hit * (1 - 0.7 * pace); gV[i] = v; gS[i] = 0; gH[i] = -1;
        // Life, fixed at birth (reading the live beat length made old grains
        // blink): 2 beats for the faintest up to 8 for the strongest.
        gL[i] = Math.round((2 + 6 * v) * beat);
      }
    }
  };
  const advance = (f) => {
    if (last < 0 || f < last || f - last > 300) {
      cur = new Float32Array(NB); gHead = 0; gF.fill(-1e6); gH.fill(-1); gS.fill(0); kitAt.fill(-99); trailWas = {}; pcur = new Float32Array(2176); gcur = new Float32Array(1632); kcur = new Float32Array(3264); kick = 0; kickAvg = 0; kickAt = -99; beat = 38;
      for (let k = Math.max(0, f - 300); k <= f; k++) step(k);
    } else for (let k = last + 1; k <= f; k++) step(k);
    last = f;
  };
  // LABEL: bar-batch: the bars' rects gathered by colour (and the beams by colour and opacity, in 64ths) and filled
  // once a group, like grain-batch: one fillStyle and one or two fillRect per pixel column was up to 3,000 canvas
  // calls a frame (owner, 2026-11-19: Optimise more; 60 fps seems reachable). Kept across
  // frames, emptied each frame, so nothing is allocated per frame.
  const barsBy = new Map(), beamsBy = new Map();
  const gather = (M, k, x, y, w, h) => { let r = M.get(k); if (!r) M.set(k, r = []); r.push(x, y, w, h); };
  const fillAll = (M, style) => {
    for (const [k, r] of M) {
      if (!r.length) continue;
      style(k); g.beginPath();
      for (let i = 0; i < r.length; i += 4) g.rect(r[i], r[i + 1], r[i + 2], r[i + 3]);
      g.fill(); r.length = 0;
    }
  };
  const draw = profileDraw("live-analyser", () => {
    raf = requestAnimationFrame(draw);
    if (panelIrising()) return;   // LABEL: panel-calm: the panel's iris gets every frame
    if (!spec || !canvas || !canvas.offsetParent || !visible()) return;
    const frames = Math.floor(spec.length / NB);
    const ft = Math.max(0, Math.min(frames - 1, props.clock() * 60)), f = Math.floor(ft);
    // LABEL: sand-tips: redrawn every display frame, not only when the song's
    // 60 fps frame changes, and the grains placed on the fractional clock
    // (owner, 2026-11-09: The waterfall highlight doesn't scroll smoothly (bug).:
    // they stepped a whole song frame at a time while the waterfall glides).
    if (f !== last) advance(f);
    const W = canvas.clientWidth, H = canvas.clientHeight, BH = props.barH || H;   // bars at most BH tall from the bottom edge
    roof = H / BH;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; g = canvas.getContext("2d"); }
    g.clearRect(0, 0, W, H);
    const above20 = Math.floor(NB * Math.log(2) / Math.log1p(20000 / 20));
    const pf = parts && (f + 1) * 2176 <= parts.length ? f * 2176 : -1;
    const gf = gp && (f + 1) * 1632 <= gp.length ? f * 1632 : -1;
    const cutX = W * (props.cut || 0);   // the 0-20 Hz slice at the left is not shown; the rest is stretched over the width
    for (let x = 0; x < W; x++) {
      const sx = cutX + x * (W - cutX) / W;
      const b = Math.min(NB - 1, Math.floor(sx * NB / W)), n = Math.min(543, Math.floor(b * 544 / NB));
      if (b < LA_MIN_BAND) continue;   // display only: hide frequencies below 20 Hz
      const h = Math.round(cur[b] * BH), raw = spec[f * NB + b] / 255;
      const hue = pf >= 0 ? tipInk(pf, gf, n)[0] : 0;
      let style = LA_STYLE[hue][Math.round(raw * (LA_STEPS - 1))];
      if (pf >= 0 && b >= above20) {
        let top = 0, close = 0;
        for (let k = 0; k < 4; k++) top = Math.max(top, pcur[k * 544 + n]);
        for (let k = 0; k < 4; k++) if (pcur[k * 544 + n] >= top - 0.075) close++;
        if (top > 0.55 && close >= 3) style = "#ef4444";
      }
      // BEAMS (owner, 2026-10-28: Stretch past the tip, all the way to the edge): the bar's colour goes on from its tip to the top
      // edge of the card, faint, so a bar can be followed into its column.
      if (!props.bare) {
        if (props.beams && h > 2) { const q = Math.round(64 * 0.2 * Math.min(1, raw * 1.5)); if (q > 0) gather(beamsBy, hue * 100 + q, x, 0, 1, H - h); }
        if (h > 0) gather(barsBy, style, x, H - h, 1, h);
      }
    }
    // LABEL: bar-batch: beams (faint, above the tips) then bars, one fill per group.
    fillAll(beamsBy, (k) => { g.fillStyle = LA_STYLE[Math.floor(k / 100)][LA_STEPS - 1]; g.globalAlpha = (k % 100) / 64; });
    g.globalAlpha = 1;
    fillAll(barsBy, (k) => { g.fillStyle = k; });
    // The grains: each at its waterfall row's height, fading over its life.
    const gw = Math.max(2, Math.round(W / 544));
    // LABEL: grain-batch (owner, 2026-11-14: Teca still drops many frames (bug)): a busy
    // song drew ~3,600 grain rects a frame, one GPU command each (live: 42 fps). Rects are gathered by layer
    // (glow, body, core), colour and opacity (in 16ths, too fine to see) and each group is filled once.
    const layers = [new Map(), new Map(), new Map()];
    const put = (L, style, alpha, x, y, w, h) => {
      const q = Math.round(alpha * 16);
      if (q <= 0) return;
      const k = style + "|" + q;
      let r = layers[L].get(k);
      if (!r) layers[L].set(k, r = []);
      r.push(x, y, w, h);
    };
    for (let i = 0; parts && i < GN; i++) {
      const t = ft - gF[i], life = gL[i];
      if (t < 0 || t >= life) continue;
      const y = Math.round(H - riseAt(gA[i] + t / 60) * H);
      if (y < 0) continue;
      const nb = Math.max(0, Math.min(543, gB[i] + gX[i] * (1 - Math.exp(-t / 18))));
      const x = Math.round((nb * W / 544 + W / 1088 - cutX) * W / (W - cutX));
      if (x < 0) continue;
      // ITS COLOUR IS THE SLICE UNDER IT (owner, 2026-11-02: Their colour is the winning slice's stem colour): the part that wins at its band in
      // the waterfall row it rides (that row's frame), as it moves.
      const rf = gF[i] - Math.round(gA[i] * 60), n = Math.round(nb);
      if (rf < 0 || (rf + 1) * 2176 > parts.length) continue;
      // DEPTH GROOVES: the strength sets everything. Weak grains are small
      // and faint in the part's plain colour; strong ones grow taller and
      // run hot (the colour at full brightness, lifted 20%: red turns hot
      // red, owner 2026-11-02: brighter, not that white).
      // A grain that knows its colour (kit sand, note trails) skips tipInk: running it for every
      // trail grain took the analyser from 1.6 to 14 ms a frame.
      const [hue, sat] = gH[i] >= 0 ? [gH[i], 3] : tipInk(rf * 2176, gp && (rf + 1) * 1632 <= gp.length ? rf * 1632 : -1, n);
      const v = gV[i], a = Math.min(1, 0.25 + v) * (1 - (t / life) ** 2);   // holds, then fades
      const core = 1 + Math.round(4 * v), heat = v > 0.6;
      // A note's strike is three grains wide (owner, 2026-11-09: Thicker note strikes, with a sparkle when they fire).
      const sw = gS[i] ? gw * 3 : gw, sx = gS[i] ? x - gw : x;
      const shade = heat ? LA_HOT_SH[hue] : LA_TIPS_SH[hue][sat];
      // LABEL: canvas-perf: a glow under 2% opaque is invisible; skipping it saves a third of the grain rects
      if (0.14 * a * v >= 0.02) put(0, shade, 0.14 * a * v, sx, y - 2 - 2 * core, sw, 4 + 5 * core);
      put(1, shade, 0.32 * a, sx, y - core, sw, 3 * core);
      put(2, heat ? LA_HOT[hue] : LA_TIPS[hue][sat], a, sx, y, sw, core);
      // LABEL: sand-trails: the sparkle, for the first 0.3 s of a strike: four
      // short rays (was eight; owner, 2026-11-10: halve the spikes) bursting
      // out of it, growing and fading, in its hot colour.
      if (gS[i] && t < 18) {
        const u = t / 18, r0 = 4 + 22 * u, r1 = r0 + 10 * (1 - u), cx = x + gw / 2, cy = y + core / 2;
        g.globalAlpha = (1 - u) ** 1.5; g.strokeStyle = LA_HOT[hue]; g.lineWidth = 2;
        g.beginPath();
        for (let k = 0; k < 4; k++) {
          const ang = k * Math.PI / 2 + (gB[i] % 7) * 0.2;
          g.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
          g.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        }
        g.stroke();
      }
    }
    for (const L of layers) {   // LABEL: grain-batch: glow, then body, then core, one fill per colour and opacity
      for (const [k, r] of L) {
        const bar = k.lastIndexOf("|");
        g.fillStyle = k.slice(0, bar); g.globalAlpha = +k.slice(bar + 1) / 16;
        g.beginPath();
        for (let j = 0; j < r.length; j += 4) g.rect(r[j], r[j + 1], r[j + 2], r[j + 3]);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    if (pf >= 0) {
      g.lineWidth = props.lineWidth || 3; g.lineJoin = "round";
      // LABEL: stem-lines
      // GUITAR AND PIANO LINES (owner, 2026-11-02: The analyser lines should show the blue and red instrument colours; they don't): with the six-stem split, "other" is drawn as three lines,
      // other / guitar / piano, in the bars' own hues, from stems_gp.
      const split = gp && gcur && (f + 1) * 1632 <= gp.length;
      const lines = [];
      for (let k = 0; k < 4; k++) {
        // Drums: one line per kit piece when the song has <HOST-be641d>'s kit split (owner,
        // 2026-11-09: do you see any lines for hi-hat?: the one drums line
        // only turned green above 5 kHz), else the drum ranges' blended ink.
        if (k === 0 && kit && (f + 1) * 3264 <= kit.length) ["#ffd23f", "#bef264", "#e879f9", "#4ade80", "#22d3ee", "#22d3ee"].forEach((c, j) => lines.push([kcur, j, LA_MIN_STEM, 544, c]));
        else if (k === 0) lines.push([pcur, 0, LA_MIN_STEM, 544, null]);   // null: the drum ranges' blended ink
        else if (k === 2 && split) lines.push([gcur, 0, LA_MIN_STEM, 544, LA_LINES[2]], [gcur, 1, LA_MIN_STEM, 544, LA_GUITAR_LINE], [gcur, 2, LA_MIN_STEM, 544, LA_PIANO_LINE]);
        else lines.push([pcur, k, LA_MIN_STEM, 544, LA_LINES[k]]);
      }
      for (const [src, k, lo, hi, color] of lines) {
        {
          // Fade only the left and right ends of this stem's active span.
          // Its middle stays fully bright regardless of the curve's height.
          let first = lo, end = hi - 1;
          while (first < end && src[k * 544 + first] <= 0.02) first++;
          while (end > first && src[k * 544 + end] <= 0.02) end--;
          const toX = (n) => (n * W / 544 - cutX) * W / (W - cutX);   // band edge -> screen x, after the cut
          const ink = g.createLinearGradient(toX(first), 0, toX(end + 1), 0);
          // Along the line: its colour (the drums blend by range), paled by
          // how far another part is louder at that band, and the end fades.
          const base = color && hexRgb(color);
          for (let i = 0; i <= 48; i++) {
            const u = i / 48, n = Math.min(543, Math.round(first + u * (end + 1 - first)));
            let top = 0;
            for (let j = 0; j < 4; j++) top = Math.max(top, pcur[j * 544 + n]);
            const share = top > 0.02 ? Math.min(1, src[k * 544 + n] / top) : 1;
            const c = desat(base || drumInk(n), LA_SAT[0] + (1 - LA_SAT[0]) * share * share);
            ink.addColorStop(u, `rgba(${c.join(",")},${fadeAt(u).toFixed(3)})`);
          }
          g.strokeStyle = ink; g.beginPath();
          let run = 0, lx = 0, ly = 0;
          for (let n = lo; n < hi; n++) {
            const v = src[k * 544 + n];
            if (v > 0.02) {
              const px = (n * W / 544 + W / 1088 - cutX) * W / (W - cutX), py = H - v * BH;
              if (px < 0) { run = 0; continue; }
              if (run === 0) g.moveTo(px, py);
              else if (props.smooth) g.quadraticCurveTo(lx, ly, (lx + px) / 2, (ly + py) / 2);   // through the midpoints: a smooth wave
              else g.lineTo(px, py);
              lx = px; ly = py;
              run++;
            } else run = 0;
          }
          g.stroke();
        }
      }
    }
    softenFrequencyEdges(g, W, H, props.cut || 0);
    syncSample("live_analyser", (props.clock() - f / 60) * 1000);
  });
  raf = requestAnimationFrame(draw);
  onCleanup(() => cancelAnimationFrame(raf));
  return <canvas class={`native-graphic live-analyser ${props.class || ""}`} ref={canvas} />;
}

// LABEL: pace-smoothing
// THE L/R BARS, DRAWN LIVE (owner, 2026-11-02: L/R is blurry; make it smooth):
// homeui's meters were pictures, and smoothing pictures (laying the last
// frames over each other) only blurred them. This draws homeui's own meter
// from its numbers instead: /levels, 8 bytes a 60 fps frame, left and right
// in the first two; two 41-of-88 px teal bars rising at once and falling by
// 0.8 a frame, a 5 px white cap falling by 0.98 (tv_visuals.py meters). Slow
// parts average the last frames first, as the analyser does, so they glide.
export function LiveMeters(props) {
  let canvas, g, raf, lv = null, last = -1, cur = [0, 0], peak = [0, 0];
  const visible = onScreen(() => canvas);
  const song = createMemo(() => props.hid);
  createEffect(() => {
    const hid = song();
    if (!hid) return;
    lv = null; last = -1;
    const controller = new AbortController();
    let timer;
    const ask = () => panelCalm(controller.signal).then(() => fetch(`/levels?hid=${encodeURIComponent(hid)}`, { signal: controller.signal }))
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })
      .then((b) => { lv = new Uint8Array(b); last = -1; })
      .catch(() => { if (!controller.signal.aborted) timer = setTimeout(ask, 3000); });
    ask();
    onCleanup(() => { controller.abort(); clearTimeout(timer); });
  });
  const step = (f) => {
    const sw = Math.min(f, smoothOf(song(), f));
    for (let k = 0; k < 2; k++) {
      let t = 0, w = 0;
      for (let j = 0; j <= sw; j++) { const q = sw + 1 - j; t += lv[(f - j) * 8 + k] * q; w += q; }
      const v = t / w / 255;
      cur[k] = Math.max(v, cur[k] * 0.8 + v * 0.2);
      peak[k] = Math.max(peak[k] * 0.98, cur[k]);
    }
  };
  const draw = profileDraw("live-meters", () => {
    raf = requestAnimationFrame(draw);
    if (panelIrising()) return;   // LABEL: panel-calm: the panel's iris gets every frame
    if (!lv || !canvas || !canvas.offsetParent || !visible()) return;
    const frames = Math.floor(lv.length / 8);
    const f = Math.max(0, Math.min(frames - 1, Math.floor(props.clock() * 60)));
    if (f === last) return;
    if (last < 0 || f < last || f - last > 300) {
      cur = [0, 0]; peak = [0, 0];
      for (let k = Math.max(0, f - 300); k <= f; k++) step(k);
    } else for (let k = last + 1; k <= f; k++) step(k);
    last = f;
    const W = canvas.clientWidth, H = canvas.clientHeight, sx = W / 88;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; g = canvas.getContext("2d"); }
    g.clearRect(0, 0, W, H);
    for (let k = 0; k < 2; k++) {
      const left = Math.round(k * 46 * sx), bw = Math.round(41 * sx) + 1;
      const h = Math.round(cur[k] * H);
      g.fillStyle = "rgb(41,184,168)";
      if (h) g.fillRect(left, H - h, bw, h);
      g.fillStyle = "#fff";
      g.fillRect(left, Math.max(0, Math.min(H - 5, Math.round(H - peak[k] * H))), bw, 5);
    }
    syncSample("live_meters", (props.clock() - f / 60) * 1000);
  });
  raf = requestAnimationFrame(draw);
  onCleanup(() => cancelAnimationFrame(raf));
  return <canvas class="native-graphic native-meters" ref={canvas} />;
}

// THE MINI BAR'S ANALYSER (owner, 2026-10-26: A very simple analyser between the song title and the mini bar): the
// same spectrum_wide frames, folded into 24 teal bars (each the loudest band
// in its slice of the 0-20 kHz axis), with the panel analyser's bounce.
const MB = 24;
export function MiniAnalyser(props) {
  let canvas, g, raf, src = "", last = -1;
  // STREAMED a minute at a time (owner, 2026-10-26: Can we stream it?):
  // homeui's 24-band file in one-minute chunks (3600 frames), the one under
  // the clock and the next asked for, so a film's bars show at once.
  let chunks = new Map();
  // NEVER A REQUEST STORM (2026-11-01, the page stuck on "reconnecting"):
  // a failed chunk used to be forgotten at once, so the next frame asked
  // again, two requests a frame; a search preview (`preview:...`, which has
  // no analysis) sent 957 failing requests in 8 s and Chrome stopped talking
  // to nas-tv altogether. Only library materials are asked for, and a failed
  // chunk waits TIMEOUT.s before it is asked again.
  const want = (hid, ck) => {
    if (hid.includes(":")) return;   // a preview or a link: nothing to fetch
    const had = chunks.get(ck);
    if (had !== undefined && !(had?.retry && Date.now() > had.retry)) return;
    chunks.set(ck, null);
    fetch(`/spectrum_mini?hid=${encodeURIComponent(hid)}&chunk=${ck}`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)
      .then((a) => { if (src !== hid) return; chunks.set(ck, a ? new Uint8Array(a) : { retry: Date.now() + TIMEOUT.s }); });
  };
  const cur = new Float32Array(MB);
  const visible = onScreen(() => canvas);
  createEffect(() => {
    const hid = props.hid;
    if (!hid || hid === src) return;
    src = hid; chunks = new Map(); last = -1;
  });
  const draw = profileDraw("mini-analyser", () => {
    raf = requestAnimationFrame(draw);
    if (!src || !canvas || !canvas.offsetParent || !visible()) return;
    const f = Math.max(0, Math.floor(props.clock() * 60)), ck = Math.floor(f / 3600);
    want(src, ck); want(src, ck + 1);
    const spec = chunks.get(ck);
    if (!(spec instanceof Uint8Array) || f === last) return;   // not here yet, or failed (waiting to retry)
    const o = Math.min(Math.floor(spec.length / MB) - 1, f - ck * 3600) * MB;
    if (o < 0) return;
    last = f;
    for (let i = 0; i < MB; i++) {
      const v = spec[o + i] / 255;
      cur[i] = Math.max(v, cur[i] * 0.82 + v * 0.18);
    }
    const W = 192, H = 40, bw = W / MB;
    if (canvas.width !== W) { canvas.width = W; canvas.height = H; g = canvas.getContext("2d"); }
    // Whole screen pixels: the bar sits at fractional offsets (its bottom is
    // 0.15 of the band), so the canvas is nudged back onto the lattice.
    canvas.style.transform = "";
    const r = canvas.getBoundingClientRect(), dx = r.left - Math.round(r.left), dy = r.top - Math.round(r.top);
    if (dx || dy) canvas.style.transform = `translate(${-dx}px, ${-dy}px)`;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "#29b8a8";
    for (let i = 0; i < MB; i++) {
      const h = Math.max(1, Math.round(cur[i] ** 2 * H / 2));   // from the centre, up and down (owner, 2026-10-26)
      g.fillRect(i * bw, H / 2 - h, bw, 2 * h);   // no gaps between bars
    }
  });
  raf = requestAnimationFrame(draw);
  onCleanup(() => cancelAnimationFrame(raf));
  return <canvas class="minian" ref={canvas} />;
}

// LABEL: mini-raster. THE MINI BAR SHOWS THE STEMS (owner, 2026-11-07: Use the coloured 1 px columns as the mini visualizer instead of the 24-bar one; more info fits). The waterfall's own
// tiles (homeui /visuals, view "spectrogram": one row per 1/60 s, frequency
// across, coloured by the loudest stem). No tiles yet (a song not analysed):
// the 24 bars.
// LABEL: stem-order (owner, 2026-11-09: Order the stems with the fewest switches, without losing info): the whole song
// is analysed ahead, so the front-to-back order of the four stems is planned
// once per song. Every 6th frame (10 a second) each of the 24 orders is
// scored by what it hides: a stem's band is hidden when a stem drawn in front
// of it is at least as loud there (the shapes share the centre line). A swap
// costs its number of pair inversions times LAMBDA; the Viterbi path through
// time then has the least hiding plus switching. LAMBDA is the song's own
// typical gain from re-ordering times SWAP_FRAMES, so a swap must pay for
// itself over about that many steps (~0.4 s).
// LABEL: loud-gate (owner, 2026-11-09: Fewer false positives: raise the loudness gate): below this share of full level the mini card shows
// nothing and the waterfall's note trails drop nothing (was 0.10 and 0.08).
const GATE = 0.25;
const gate = (v) => Math.max(0, (v - GATE) / (1 - GATE));
const STEM_PERMS = (() => { const out = [], go = (a, rest) => rest.length ? rest.forEach((x, i) => go([...a, x], rest.filter((_, j) => j !== i))) : out.push(a); go([], [0, 1, 2, 3]); return out; })();
const STEP_F = 6, SWAP_FRAMES = 4;
function planStemOrder(stems, PERMS, STEP, SWAPS) {   // self-contained: it is also sent to a worker as text
  const F = Math.floor(stems.length / 2176), T = Math.ceil(F / STEP), P = PERMS.length;
  const inv = PERMS.map((a) => PERMS.map((b) => { let n = 0; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (b.indexOf(a[i]) > b.indexOf(a[j])) n++; return n; }));
  const loss = new Float32Array(T * P), lv = [0, 0, 0, 0];
  let gain = 0;
  for (let t = 0; t < T; t++) {
    const fr = Math.min(F - 1, t * STEP);
    let lo = Infinity, mean = 0;
    for (let p = 0; p < P; p++) {
      const o = PERMS[p];   // back .. front
      let l = 0;
      for (let nb = 54; nb < 544; nb += 8) {
        for (let k = 0; k < 4; k++) lv[k] = stems[fr * 2176 + k * 544 + nb];
        let front = 0;
        for (let i = 3; i >= 0; i--) { const v = lv[o[i]]; if (v && v <= front) l += v; if (v > front) front = v; }
      }
      loss[t * P + p] = l; mean += l / P; if (l < lo) lo = l;
    }
    gain += (mean - lo) / T;
  }
  const lambda = Math.max(1, gain * SWAPS);
  const cost = new Float32Array(P), next = new Float32Array(P), back = new Uint8Array(T * P);
  for (let p = 0; p < P; p++) cost[p] = loss[p];
  for (let t = 1; t < T; t++) {
    for (let p = 0; p < P; p++) {
      let best = Infinity, arg = 0;
      for (let q = 0; q < P; q++) { const c = cost[q] + lambda * inv[q][p]; if (c < best) { best = c; arg = q; } }
      next[p] = best + loss[t * P + p]; back[t * P + p] = arg;
    }
    cost.set(next);
  }
  const order = new Uint8Array(T);
  let p = 0;
  for (let q = 1; q < P; q++) if (cost[q] < cost[p]) p = q;
  for (let t = T - 1; t >= 0; t--) { order[t] = p; p = back[t * P + p]; }
  let swaps = 0; for (let t = 1; t < T; t++) if (order[t] !== order[t - 1]) swaps++;
  return { order, swaps, seconds: F / 60 };
}

// Planning takes ~0.4 s on the laptop, more on the NAS: done in a worker so
// the page never stalls (LABEL: stem-order).
function planInWorker(stems) {
  const code = `const plan = ${planStemOrder.toString()};
onmessage = (e) => { const t0 = performance.now(); const r = plan(new Uint8Array(e.data), ${JSON.stringify(STEM_PERMS)}, ${STEP_F}, ${SWAP_FRAMES}); r.ms = Math.round(performance.now() - t0); postMessage(r, [r.order.buffer]); };`;
  return new Promise((ok, bad) => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" })), w = new Worker(url);
    w.onmessage = (e) => { ok(e.data); w.terminate(); URL.revokeObjectURL(url); };
    w.onerror = (e) => { bad(e); w.terminate(); URL.revokeObjectURL(url); };
    const copy = stems.slice().buffer;
    w.postMessage(copy, [copy]);
  });
}

export function MiniRaster(props) {
  let canvas, g, raf, m = null, src = "", cache = new Map();
  const [ok, setOk] = createSignal(false);
  const visible = onScreen(() => canvas);
  createEffect(() => {
    const hid = props.hid;
    if (!hid || hid === src) return;
    src = hid; m = null; setOk(false);
    for (const e of cache.values()) e.im?.close?.();
    cache = new Map();
    if (hid.includes(":")) return;
    // LABEL: minicard: all stems (props.stems): the per-stem levels file
    // LiveAnalyser reads, 4 x 544 bands per 60 fps frame.
    if (props.stems) {   // LABEL: stems-kit: the six-stem and drum-kit splits too, when the song has them (404 otherwise)
      gpData = kitData = null;
      for (const [path, set] of [["stems_gp", (d) => { gpData = d; }], ["stems_kit", (d) => { kitData = d; }]])
        fetch(`/${path}?hid=${encodeURIComponent(hid)}`).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => {
          if (src === hid && b && b.byteLength) { set(new Uint8Array(b));
            fetch("/log", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ line: `minicard ${hid}: ${path} on (${b.byteLength} bytes)` }) }).catch(() => {}); } }).catch(() => {});
    }
    if (props.stems) { stems = null; fetch(`/stems?hid=${encodeURIComponent(hid)}`).then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => { if (src === hid && b && b.byteLength) { stems = new Uint8Array(b); plan = null;
        planInWorker(stems).then((r) => { if (src !== hid) return; plan = r;   // LABEL: stem-order: off the main thread
          fetch("/log", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ line: `stem-order ${hid}: ${r.swaps} swaps over ${Math.round(r.seconds)} s, planned in ${r.ms} ms` }) }).catch(() => {}); }).catch(() => {}); } }).catch(() => {}); }
    fetch(`/visuals?hid=${encodeURIComponent(hid)}&view=manifest`).then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (src === hid && j && j.frames && j.tile_frames) { m = j; setOk(true); } }).catch(() => {});
  });
  const load = (n) => {
    if (n < 0 || n * m.tile_frames >= m.frames) return null;
    let e = cache.get(n);
    if (e && (e.ready || Date.now() < e.retry)) return e;
    e = { im: null, ready: false, retry: Infinity };
    cache.set(n, e);
    const key = src;
    fetch(`/visuals?hid=${encodeURIComponent(src)}&view=spectrogram&chunk=${n}&v=${encodeURIComponent(m.version)}`)
      .then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then((b) => createImageBitmap(b))
      .then((bm) => { if (src === key) { e.im = bm; e.ready = true; } else bm.close(); })
      .catch(() => { e.retry = Date.now() + 5000; });
    return e;
  };
  // THE CURRENT INSTANT ONLY (owner, 2026-11-07: Not moving colours: only the vertical hit colours of the current instant): the waterfall
  // row under the clock, read as pixels; each of the 192 columns is a slice
  // of frequency, as tall as that slice is loud (from the centre, up and
  // down, like the old bars) and in the colour of the stem that owns it.
  let rowBuf = null, lastF = -1, lev = null, tmp = null, cr = null, cg = null, cb = null, fl = null, stems = null, sl = null, plan = null, gpData = null, kitData = null, laneBuf = null, pix = null, pix32 = null, glc, paint = null, table = null;
  // LABEL: minicard: w/h set the drawing size (the song panel's card draws
  // one column per pixel, 920 x 952; owner, 2026-11-09: higher resolution).
  const cur = new Float32Array(props.w || 192);
  const draw = profileDraw("mini-raster", () => {
    raf = requestAnimationFrame(draw);
    if (!m || !canvas || !canvas.offsetParent || !visible()) return;
    const W = props.w || 192, H = props.h || 40, span = m.tile_frames;
    if (canvas.width !== W) { canvas.width = W; canvas.height = H; g = canvas.getContext("2d"); if (glc) paint = glPainter(glc, W, H); }   // LABEL: gl-raster
    const ft = Math.max(0, Math.min(m.frames - 1, props.clock() * m.fps));
    const f = Math.floor(ft);
    const n = Math.floor(f / span);
    for (const k of cache.keys()) if (k < n - 1 || k > n + 1) { cache.get(k).im?.close?.(); cache.delete(k); }
    load(n + 1);
    const e = load(n);
    // LABEL: minicard: smooth (owner, 2026-11-09: Smoother, with no added delay): between analysis frames the two rows are blended by the
    // clock's fraction (no lag: the newer row leads), and each level is
    // averaged with its neighbours across frequency. The bar keeps its look.
    const smooth = !!props.smooth;
    if (!e?.ready || (!smooth && f === lastF)) return;
    lastF = f;
    const cut = Math.round(e.im.width * 0.1);
    // LABEL: tile-rows: the three rows come from the tile's pixels in memory, read once per tile
    const f2 = Math.min(m.frames - 1, f + 1), e2 = smooth && f2 !== f ? (Math.floor(f2 / span) === n ? e : load(Math.floor(f2 / span))) : null;
    // LABEL: minicard: the frame before, for the centred colour blend (row 2).
    const f0 = Math.max(0, f - 1), n0 = Math.floor(f0 / span), e0 = smooth && f0 !== f ? (n0 === n ? e : load(n0)) : null;
    if (!rowBuf || rowBuf.length !== W * 12) rowBuf = new Uint8ClampedArray(W * 12);
    const all = rowBuf, px = all;
    squeezeRow(tilePixels(e), e.im.width, e.im.height, f - n * span, cut, W, all, 0);
    if (e2?.ready) squeezeRow(tilePixels(e2), e2.im.width, e2.im.height, f2 - Math.floor(f2 / span) * span, cut, W, all, W * 4);
    if (e0?.ready) squeezeRow(tilePixels(e0), e0.im.width, e0.im.height, f0 - n0 * span, cut, W, all, W * 8);
    const nx = e2?.ready ? all.subarray(W * 4, W * 8) : null, pv = e0?.ready ? all.subarray(W * 8) : null;
    const a = ft - f;
    if (!lev || lev.length !== W) { lev = new Float32Array(W); tmp = new Float32Array(W); }
    for (let x = 0; x < W; x++) {
      let top = Math.max(px[x * 4], px[x * 4 + 1], px[x * 4 + 2]);
      if (nx) top = top * (1 - a) + Math.max(nx[x * 4], nx[x * 4 + 1], nx[x * 4 + 2]) * a;
      lev[x] = top / 255;
    }
    if (smooth) for (let pass = 0; pass < 2; pass++) {   // two box passes of radius R across frequency
      const R = Math.max(1, Math.round(W / 230));
      let sum = 0;
      for (let x = -R; x <= R; x++) sum += lev[Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) {
        tmp[x] = sum / (2 * R + 1);
        sum += lev[Math.min(W - 1, x + R + 1)] - lev[Math.max(0, x - R)];
      }
      lev.set(tmp);
    }
    g.clearRect(0, 0, W, H);
    // LABEL: minicard: every stem at once (owner, 2026-11-09: Show all stems; bigger ones behind): each stem's own levels across the
    // same frequency axis (the 0-20 Hz tenth cut, like the tiles), smoothed
    // like the columns, drawn mirrored in its colour, the loudest stem first so
    // the smaller ones sit in front of it. Frames blended by the clock, no lag.
    if (props.stems && stems && smooth) {
      const SF = Math.floor(stems.length / 2176), t60 = props.clock() * 60;
      const s0 = Math.max(0, Math.min(SF - 1, Math.floor(t60))), s1 = Math.min(SF - 1, s0 + 1), a = t60 - Math.floor(t60);
      if (!sl || sl.length !== 4 * W) sl = new Float32Array(4 * W);
      if (!cr || cr.length !== W) { cr = new Float32Array(W); cg = new Float32Array(W); cb = new Float32Array(W); }
      const tot = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const L = sl.subarray(k * W, (k + 1) * W);
        for (let x = 0; x < W; x++) {
          const nb = Math.min(543, Math.floor((0.1 + 0.9 * x / W) * 544));
          L[x] = (stems[s0 * 2176 + k * 544 + nb] * (1 - a) + stems[s1 * 2176 + k * 544 + nb] * a) / 255;
        }
        const R = Math.max(1, Math.round(W / 230));
        for (let pass = 0; pass < 2; pass++) {
          let sum = 0;
          for (let x = -R; x <= R; x++) sum += L[Math.min(W - 1, Math.max(0, x))];
          for (let x = 0; x < W; x++) { tmp[x] = sum / (2 * R + 1); sum += L[Math.min(W - 1, x + R + 1)] - L[Math.max(0, x - R)]; }
          L.set(tmp);
        }
        for (let x = 0; x < W; x++) L[x] = Math.max(0, (L[x] - 0.1) / 0.9);
        // Which stem sits behind: its loudness over the half second around now
        // (centred, no lag), so the layers do not swap order every frame.
        if (!props.share) for (let d = -15; d <= 15; d += 5) { const fr = Math.max(0, Math.min(SF - 1, s0 + d)); for (let nb = 54; nb < 544; nb += 8) tot[k] += stems[fr * 2176 + k * 544 + nb]; }
      }
      const HUE = [1, 2, 3, 4];   // drums, bass, other, vocals -> LA_HUES (drums by range)
      // LABEL: minicard: ground (owner, 2026-11-09: Card background: a smooth mix of the last 3 seconds): each stem's colour weighted by
      // its energy over the last 3 s (every 6th frame), one blended tint.
      // Share mode paints every pixel itself, so it skips this (LABEL: minicard, 2026-11-16).
      if (!props.share) {
        const e = [0, 0, 0, 0];
        for (let fr = Math.max(0, s0 - 180); fr <= s0; fr += 6)
          for (let k = 0; k < 4; k++) for (let nb = 54; nb < 544; nb += 4) e[k] += stems[fr * 2176 + k * 544 + nb];
        const sum = e[0] + e[1] + e[2] + e[3];
        if (sum > 0) {
          let r = 0, gg = 0, b = 0;
          for (let k = 0; k < 4; k++) { const c = LA_HUES[HUE[k]]; r += c[0] * e[k] / sum; gg += c[1] * e[k] / sum; b += c[2] * e[k] / sum; }
          g.fillStyle = `rgba(${r | 0},${gg | 0},${b | 0},0.18)`;
          g.fillRect(0, 0, W, H);
        }
      }
      // Each column's own loudest stem colours its flash (LABEL: minicard: one
      // colour per bar; owner, 2026-11-09: why am I seeing two colours for one bar?). Lost once when the ground changed ("flash column lost its color").
      for (let x = 0; x < W; x++) {
        let best = 0;
        for (let k = 1; k < 4; k++) if (sl[k * W + x] > sl[best * W + x]) best = k;
        const c = best === 0 ? drumRGB(Math.min(543, Math.floor((0.1 + 0.9 * x / W) * 544))) : LA_HUES[HUE[best]];
        cr[x] = c[0]; cg[x] = c[1]; cb[x] = c[2];
      }
      // LABEL: minicard: share (owner, 2026-11-09: Do the idea better, keeping stem info in the same space): every column runs the full
      // height and is split top to bottom into the stems' shares of it
      // (vocals, other, bass, drums, the same order in every column so the
      // shares line up like ribbons); the column's brightness is its loudest
      // stem's level, black for silence. Loudness reads as light, the mix as
      // proportion.
      if (props.share) {   // putImageData below sets every pixel: no clear, no ground
        // LABEL: minicard: lanes (owner, 2026-11-09: asked whether the new stems were in use,
        // and to integrate everything into the card): every split the song has.
        // Drums as the kit when <HOST-be641d>'s DrumSep file exists (kick, snare, toms,
        // hi-hat, ride, crash; homeui's colours), else the drums stem by range;
        // other as other / guitar / piano when the six-stem file exists. From
        // the centre out: drums, bass, other parts, vocals.
        const lanes = [];
        // The kit pieces alone are much quieter than the drums stem (22 39: mean 27 for the loudest piece against
        // 58), so each band's drums level is shared out by the pieces' proportions (kit: true).
        if (kitData) KIT_RGB.forEach((c, j) => lanes.push({ d: kitData, st: 3264, o: j * 544, c: () => c, kit: true }));
        else lanes.push({ d: stems, st: 2176, o: 0, c: (nb) => drumRGB(nb) });
        lanes.push({ d: stems, st: 2176, o: 544, c: () => LA_HUES[2] });
        if (gpData) [3, 6, 7].forEach((h, j) => lanes.push({ d: gpData, st: 1632, o: j * 544, c: () => LA_HUES[h] }));
        else lanes.push({ d: stems, st: 2176, o: 1088, c: () => LA_HUES[3] });
        lanes.push({ d: stems, st: 2176, o: 1632, c: () => LA_HUES[4] });
        // LABEL: minicard: per frame, each lane's 544 bands are blended by the
        // clock, smoothed (5 bands) and peak-tested (a note: above the mean of
        // 25 bands around it) ONCE; the 920 columns only look them up. Doing it
        // per column cost ~150k reads a frame and dropped the TV to 38 fps.
        const NL = lanes.length;
        if (!laneBuf || laneBuf.length !== NL * 544 * 3) laneBuf = new Float32Array(NL * 544 * 3);
        for (let li = 0; li < NL; li++) {
          const ln = lanes[li], F = Math.floor(ln.d.length / ln.st), f0 = Math.min(F - 1, s0), f1 = Math.min(F - 1, s1);
          const raw = laneBuf.subarray(li * 1632, li * 1632 + 544), lev = laneBuf.subarray(li * 1632 + 544, li * 1632 + 1088), lit = laneBuf.subarray(li * 1632 + 1088, li * 1632 + 1632);
          const A = f0 * ln.st + ln.o, B = f1 * ln.st + ln.o;
          for (let n = 0; n < 544; n++) raw[n] = (ln.d[A + n] * (1 - a) + ln.d[B + n] * a) / 255;
          if (ln.kit) {   // the kit pieces share out the drums stem's own level at each band
            const SF2 = Math.floor(stems.length / 2176), d0 = Math.min(SF2 - 1, s0) * 2176, d1 = Math.min(SF2 - 1, s1) * 2176;
            const KF = Math.floor(ln.d.length / ln.st), k0 = Math.min(KF - 1, s0) * ln.st, k1 = Math.min(KF - 1, s1) * ln.st;
            for (let n = 0; n < 544; n++) {
              let ks = 0;
              for (let j = 0; j < 6; j++) ks += ln.d[k0 + j * 544 + n] * (1 - a) + ln.d[k1 + j * 544 + n] * a;
              const dr = stems[d0 + n] * (1 - a) + stems[d1 + n] * a;
              raw[n] = ks > 0 ? raw[n] * 255 * dr / ks / 255 : 0;
            }
          }
          let s5 = 0;
          for (let n = -12; n <= 12; n++) { const v = raw[Math.max(0, Math.min(543, n))]; if (n >= -2 && n <= 2) s5 += v; }
          for (let n = 0; n < 544; n++) {
            lev[n] = Math.max(0, (s5 / 5 - GATE) / (1 - GATE));   // smoothed; under the gate is nothing
            lit[n] = 0;   // set below for kit pieces only
            s5 += raw[Math.min(543, n + 3)] - raw[Math.max(0, n - 2)];
          }
          // LABEL: minicard: the highlight is only the drum kit hitting (owner,
          // 2026-11-09: make it simpler: just the drum split getting activated, that part): a kit piece whose level jumped since 3 frames ago (50 ms)
          // deepens there this frame; nothing else lights, nothing lingers.
          if (ln.kit) {
            const KF = Math.floor(ln.d.length / ln.st), P = Math.max(0, Math.min(KF - 1, s0 - 3)) * ln.st + ln.o, C = Math.min(KF - 1, s0) * ln.st + ln.o;
            for (let n = 0; n < 544; n++) lit[n] = Math.min(1, Math.max(0, (ln.d[C + n] - ln.d[P + n]) / 255) * 6);
          }
        }
        // Pixels written straight into one image, painted once (LABEL:
        // minicard: ~20k fillRects a frame, each with a colour string, held
        // the TV at ~35 fps once the kit added lanes; owner, 2026-11-09).
        // LABEL: gl-raster: JS fills the lane table (colour + top row per column per lane, gl-raster.js), the GPU
        // paints the pixels; without WebGL the same table is painted in JS into the 2D canvas.
        if (!table || table.length !== W * LANES * 4) table = new Uint8Array(W * LANES * 4);
        const lv = new Float32Array(NL), mid = Math.min(H, Math.round(H / 2));
        for (let x = 0; x < W; x++) {
          const nb = Math.min(543, Math.floor((0.1 + 0.9 * x / W) * 544));
          let sum = 0, top = 0;
          for (let li = 0; li < NL; li++) { const v = laneBuf[li * 1632 + 544 + nb]; lv[li] = v; sum += v; if (v > top) top = v; table[(li * W + x) * 4 + 3] = mid; }
          if (sum <= 0) continue;
          const br = Math.min(1, top * 1.15) ** 0.8;
          let y = 0, t1 = mid;
          for (let li = 0; li < NL; li++) {
            const v = lv[li], i = (li * W + x) * 4;
            if (v <= 0) { table[i + 3] = t1; continue; }
            const h = v / sum * H, c = lanes[li].c(nb), litv = laneBuf[li * 1632 + 1088 + nb];
            // focus: a note goes a deeper version of its own colour, same brightness, no decay
            const grey = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11, sat = 0.8 + 1.0 * litv;
            const ch = (q) => Math.max(0, Math.min(255, (grey + (q - grey) * sat) * br)) | 0;
            // from the centre out, mirrored: rows [t0, t1) and their mirror
            t1 = Math.max(0, Math.round(H / 2 - (y + h) / 2));
            table[i] = ch(c[0]); table[i + 1] = ch(c[1]); table[i + 2] = ch(c[2]); table[i + 3] = t1;
            y += h;
          }
        }
        if (!(paint && paint(table, NL))) {
          if (!pix || pix.width !== W || pix.height !== H) { pix = g.createImageData(W, H); pix32 = new Uint32Array(pix.data.buffer); }
          jsPaint(pix32, table, NL, W, H);
          g.putImageData(pix, 0, 0);
        }
      } else
      // The planned order (stem-order); until it is ready, loudest behind.
      for (const k of (plan ? STEM_PERMS[plan.order[Math.min(plan.order.length - 1, Math.floor(s0 / STEP_F))]] : [0, 1, 2, 3].sort((p, q) => tot[q] - tot[p]))) {
        const L = sl.subarray(k * W, (k + 1) * W);
        for (let x = 0; x < W; x++) {
          const hh = Math.round(Math.min(1, L[x] * 1.15) * H / 2);
          if (hh < 1) continue;
          const nb = Math.min(543, Math.floor((0.1 + 0.9 * x / W) * 544));
          const c = k === 0 ? drumRGB(nb) : LA_HUES[HUE[k]];
          // LABEL: minicard: warmth (owner, 2026-11-09: Warm spots solidify their colour; one-off hits are gentler): how much this stem holds this band
          // over the half second around now (the song is analysed ahead, so the
          // window is centred and costs no lag). Held: solid colour. A one-off
          // hit: the same colour at 35% opacity, rising with how long it holds.
          let warm = 0;
          for (let d = -15; d <= 15; d += 3) { const fr = Math.max(0, Math.min(SF - 1, s0 + d)); warm += stems[fr * 2176 + k * 544 + nb]; }
          warm /= 11 * 255;
          const op = 0.35 + 0.65 * Math.min(1, warm / Math.max(0.05, L[x]));
          g.fillStyle = `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${op.toFixed(2)})`;
          g.fillRect(x, H / 2 - hh, 1, 2 * hh);
        }
      }
    }
    let nr = 41, ng = 184, nb = 168;
    if (!cr || cr.length !== W) { cr = new Float32Array(W); cg = new Float32Array(W); cb = new Float32Array(W); }
    if (smooth && !(props.stems && stems)) {   // with stems, each column already has its stem's colour
      // LABEL: minicard: colour blend across neighbouring columns (owner,
      // 2026-11-09: smoothing adjacent ones is fine; we can do it without losing latency): each column's stem colour (silence keeps the last one) is
      // averaged with its neighbours, in this frame only, so nothing lags.
      // Centred in time too (owner, 2026-11-09: Time blend too; precomputing the whole song costs no latency): the frames before and after now are already analysed, so the
      // colour is 1/4 previous + 1/2 now + 1/4 next, centred on the clock.
      let lr = 41, lg = 184, lb = 168;
      for (let x = 0; x < W; x++) {
        const i = x * 4, A = pv || px, B = nx || px;
        const r = px[i] * 0.5 + A[i] * 0.25 + B[i] * 0.25, gg = px[i + 1] * 0.5 + A[i + 1] * 0.25 + B[i + 1] * 0.25,
              b = px[i + 2] * 0.5 + A[i + 2] * 0.25 + B[i + 2] * 0.25, top = Math.max(r, gg, b);
        if (top >= 8) { const k = 255 / top; lr = r * k; lg = gg * k; lb = b * k; }
        cr[x] = lr; cg[x] = lg; cb[x] = lb;
      }
      const R = Math.max(2, Math.round(W / 60));
      for (const ch of [cr, cg, cb]) for (let pass = 0; pass < 2; pass++) {
        let sum = 0;
        for (let x = -R; x <= R; x++) sum += ch[Math.min(W - 1, Math.max(0, x))];
        for (let x = 0; x < W; x++) {
          tmp[x] = sum / (2 * R + 1);
          sum += ch[Math.min(W - 1, x + R + 1)] - ch[Math.max(0, x - R)];
        }
        ch.set(tmp);
      }
    }
    const h0 = (v) => Math.min(1, v * 1.15) * H / 2 * (props.amp ?? 1);   // half-height in px, before rounding
    for (let x = 0; x < W; x++) {
      const r = px[x * 4], gg = px[x * 4 + 1], b = px[x * 4 + 2], top = Math.max(r, gg, b);
      // LABEL: minicard: a soft floor (owner, 2026-11-09: Quiet parts: small dots keep flickering on and off; calm them): the quietest 10% maps to nothing and the rest is
      // rescaled, so a level near the floor grows from zero height instead of
      // blinking between a 1 px dot and nothing.
      cur[x] = smooth ? Math.max(0, (lev[x] - 0.1) / 0.9) : Math.max(lev[x], cur[x] * 0.82);   // the old bars' bounce; smooth: no hold, no lag
      const h = Math.max(1, Math.round(h0(cur[x])));   // amp: the card squishes it (LABEL: minicard)
      if (props.stems && stems && smooth) continue;   // the stems layer drew this instant
      if ((smooth ? h0(cur[x]) < 1 : cur[x] * 255 < 8) || top < 8 && !smooth) { if (!props.noLine) { g.fillStyle = "#1a3b37"; g.fillRect(x, H / 2 - 1, 1, 2); } continue; }   // noLine: the card shows nothing for silence
      const k = 255 / Math.max(1, top);   // the stem's colour at full strength; loudness is the height
      if (top >= 8) { nr = r * k; ng = gg * k; nb = b * k; }   // a smoothed fringe over silence keeps its neighbour's colour
      g.fillStyle = smooth ? `rgb(${cr[x] | 0},${cg[x] | 0},${cb[x] | 0})` : `rgb(${Math.round(nr)},${Math.round(ng)},${Math.round(nb)})`;
      g.fillRect(x, H / 2 - h, 1, 2 * h);
    }
    // LABEL: minicard: peak flash (owner, 2026-11-09: The loudest 3 parts flash their columns to the card's top and bottom): the three
    // loudest peaks of this instant (at least a twentieth of the card apart)
    // light their column the card's full height in their own colour; the
    // flash starts on the frame it happens and fades after (~150 ms).
    if (props.flash && smooth) {
      if (!fl || fl.length !== W) { fl = new Float32Array(W); }
      for (let x = 0; x < W; x++) fl[x] *= 0.8;
      const gap = Math.round(W / 20), picks = [];
      const order = Array.from(cur.keys()).sort((p, q) => cur[q] - cur[p]);
      for (const x of order) {
        if (picks.length === 3 || cur[x] < 0.15) break;
        if (picks.every((p) => Math.abs(p - x) >= gap)) picks.push(x);
      }
      for (const x of picks) fl[x] = Math.max(fl[x], Math.min(1, cur[x]));
      // Hz only for the loudest (owner, 2026-11-09: Show Hz only for the loudest): the frequency under the loudest peak, at the card's top.
      if (picks.length) {
        const x = picks[0], hz = 20 * Math.expm1((0.1 + 0.9 * x / W) * Math.log1p(1000));
        g.font = `700 ${Math.round(H / 14)}px Archivo, sans-serif`;
        g.fillStyle = "rgba(255,255,255,0.9)";
        g.textAlign = x > W - 120 ? "right" : x < 120 ? "left" : "center";
        g.fillText(hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`, x, Math.round(H / 10));
      }
      const half = Math.max(1, Math.round(W / 300));
      for (let x = 0; x < W; x++) {
        if (fl[x] < 0.05) continue;
        g.globalAlpha = fl[x];
        g.fillStyle = `rgb(${cr[x] | 0},${cg[x] | 0},${cb[x] | 0})`;
        // Only beyond the stems (owner, 2026-11-09: Winning shooters start after their winning stem; they don't overwrite the stems below):
        // from the tallest stem at this column out to the card's edges.
        // Each pixel of the flash starts exactly at the shape's edge in that
        // pixel column (owner, 2026-11-09: The flash touches the tip and connects cleanly), so it meets the tip with no gap or step.
        if (props.share) {   // full-height columns: the flash deepens its column in its loudest stem's colour (never white; owner, 2026-11-09)
          const grey = cr[x] * 0.3 + cg[x] * 0.59 + cb[x] * 0.11, d = (v) => Math.max(0, Math.min(255, grey + (v - grey) * 1.8)) | 0;
          g.globalAlpha = fl[x] * 0.6; g.fillStyle = `rgb(${d(cr[x])},${d(cg[x])},${d(cb[x])})`; g.fillRect(x - half, 0, 2 * half + 1, H); continue;
        }
        for (let d = -half; d <= half; d++) {
          const xx = Math.max(0, Math.min(W - 1, x + d));
          let hm = 0;
          if (props.stems && stems && sl) { for (let k = 0; k < 4; k++) hm = Math.max(hm, Math.round(Math.min(1, sl[k * W + xx] * 1.15) * H / 2)); }
          else hm = Math.round(h0(cur[xx]));
          g.fillRect(xx, 0, 1, Math.max(0, H / 2 - hm));
          g.fillRect(xx, H / 2 + hm, 1, Math.max(0, H / 2 - hm));
        }
      }
      g.globalAlpha = 1;
    }
  });
  raf = requestAnimationFrame(draw);
  onCleanup(() => { cancelAnimationFrame(raf); for (const e of cache.values()) e.im?.close?.(); });
  return (
    <>
      <Show when={props.share}><canvas class="minigl" ref={glc} style={{ display: ok() ? "" : "none" }} /></Show>
      <canvas class="minian" ref={canvas} style={{ display: ok() ? "" : "none" }} />
      <Show when={!ok()}><MiniAnalyser hid={props.hid} clock={props.clock} /></Show>
    </>
  );
}
