// teca's ground and mark, ported from ios-teca TecaKit/Backdrop.swift.
//
// HOUNDSTOOTH IS WOVEN, THEN DRAWN AS GEOMETRY: alternating bands of four
// dark and four light threads in warp and weft, in a 2/2 twill advancing one
// thread a pass. Twill bands, warp banding where the twill runs, weft banding
// where it does not. Light (six teal blobs and two coloured splashes) falls
// only on the threads, added on top. Drawn ONCE into a canvas: teca flattens
// it into one texture so a scroll never pays for it, and so does this.

const GROUND = "#030505";      // Theme.ground
const SAW = "#040d0c";         // Theme.saw (the ink thread)
const SHEEN = [6, 19, 17];     // Theme.sheen
const SPLASH_WARM = hsb(300);  // Theme.splashWarm, magenta
const SPLASH_COOL = hsb(255);  // Theme.splashCool, violet
const ACCENT = "#29b8a8";
// LINKED TO THE PHONE: BROKEN HOUNDSTOOTH (owner, 2026-10-25, instead of the
// ember colours: "columns and rows of parallelograms, what we want removed is
// some of these rows and columns ... randomly 1-5 at a time"). One repeat of
// the weave is one tooth, and the teeth sit in a straight grid; whole rows
// and columns of teeth go dark in runs of 1-5, between runs of 3-8 kept.
// Seeded, so every draw (and ios-teca Backdrop.gaps) cuts the same lines.
const THREAD_PT = 2;

function hsb(hue, s = 0.55, v = 0.85) {
  const f = (n) => {
    const k = (n + hue / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

// Backdrop.splashes and Backdrop.blobs: (x, y, radius as a fraction of the
// longer side, strength), placed by hand in fractions of the screen.
const SPLASHES = [[0.0, 0.44, 0.34, 0.13], [1.04, 0.58, 0.3, 0.1]];
const BLOBS = [
  [0.12, 0.08, 0.55, 0.55], [0.78, 0.22, 0.42, 0.3], [0.35, 0.46, 0.6, 0.45],
  [0.88, 0.63, 0.5, 0.25], [0.18, 0.82, 0.45, 0.4], [0.62, 0.95, 0.52, 0.2],
];

function twillBands(size, t) {
  const p = new Path2D();
  const step = t * 4, width = t * 2, top = -size, bottom = size * 2, run = bottom - top;
  for (let off = -run - size - step; off < size + step; off += step) {
    p.moveTo(off, top);
    p.lineTo(off + width, top);
    p.lineTo(off + width + run, bottom);
    p.lineTo(off + run, bottom);
    p.closePath();
  }
  return p;
}

function stripes(size, vertical, t) {
  const p = new Path2D();
  const band = t * 4, tile = t * 8;
  for (let at = -tile; at < size + tile; at += tile) {
    if (vertical) p.rect(at, -tile, band, size + tile * 2);
    else p.rect(-tile, at, size + tile * 2, band);
  }
  return p;
}

// One repeat of the weave (side = 8 threads), ground then ink.
function weave(side, t, phase, ground, ink) {
  const c = document.createElement("canvas");
  c.width = c.height = Math.max(1, Math.round(side));
  const g = c.getContext("2d");
  if (ground) { g.fillStyle = ground; g.fillRect(0, 0, c.width, c.height); }
  g.fillStyle = ink;
  g.translate(phase, phase);
  for (const inverse of [false, true]) {
    g.save();
    const clip = twillBands(side, t);
    if (inverse) {
      clip.rect(-side, -side, side * 3, side * 3);
      g.clip(clip, "evenodd");
    } else g.clip(clip);
    g.fill(stripes(side, !inverse, t));
    g.restore();
  }
  return c;
}

// The removed runs along one axis: [first tooth, how many], kept runs of 3-8
// between removed runs of 1-5. A tiny LCG (same numbers as ios-teca's), so
// the cut is the same on every draw and on both screens.
function gaps(count, seed) {
  let x = seed >>> 0;
  const next = (lo, hi) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return lo + ((x >>> 16) % (hi - lo + 1)); };
  const out = [];
  for (let at = next(3, 8); at < count; ) {
    const n = next(1, 5);
    out.push([at, n]);
    at += n + next(3, 8);
  }
  return out;
}

const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a})`;

// The full-screen ground. `pt` is one teca point in device pixels.
export function drawBackdrop(canvas, pt, linked = false) {
  const sheen = SHEEN, warm = SPLASH_WARM, cool = SPLASH_COOL;
  const W = (canvas.width = Math.round(canvas.clientWidth * devicePixelRatio));
  const H = (canvas.height = Math.round(canvas.clientHeight * devicePixelRatio));
  // A canvas not laid out yet (0 x 0) has nothing to draw: drawImage of a
  // zero-size canvas threw on every page load (2026-10-26, page error log).
  if (!W || !H) return;
  const g = canvas.getContext("2d");
  // Backdrop.thread is 0.5pt on the phone (found only by looking); a TV is
  // seen from a sofa, so it is 4x that (owner, 2026-10-17: make the weave pattern bigger) - where teca itself was before it shrank to 25%.
  const t = Math.max(1, THREAD_PT * pt);
  g.fillStyle = GROUND;
  g.fillRect(0, 0, W, H);
  g.fillStyle = g.createPattern(weave(t * 8, t, 0, GROUND, SAW), "repeat");
  g.fillRect(0, 0, W, H);
  // Linked: the cut rows and columns are plain ground, no teeth at all.
  // Cuts fall BETWEEN teeth: a tooth's body sits two threads into its repeat
  // (the same phase the mark uses), so the cut lines are offset by that.
  const tooth = t * 8, cut = -t * 2;
  const cols = linked ? gaps(Math.ceil(W / tooth), 7) : [], rows = linked ? gaps(Math.ceil(H / tooth), 11) : [];
  g.fillStyle = GROUND;
  for (const [a, n] of cols) g.fillRect(a * tooth + cut, 0, n * tooth, H);
  for (const [a, n] of rows) g.fillRect(0, a * tooth + cut, W, n * tooth);

  // The light, built apart and then cut to the threads before it is added.
  const light = document.createElement("canvas");
  light.width = W;
  light.height = H;
  const l = light.getContext("2d");
  l.globalCompositeOperation = "lighter";
  const reach = Math.max(W, H);
  const radial = (x, y, r, colour, a) => {
    const gr = l.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * reach);
    gr.addColorStop(0, rgba(colour, a));
    gr.addColorStop(1, rgba(colour, 0));
    l.fillStyle = gr;
    l.fillRect(0, 0, W, H);
  };
  for (const [x, y, r, a] of BLOBS) radial(x, y, r, sheen, a);
  // Linked splashes burn 2.5x stronger: part of the pop.
  SPLASHES.forEach(([x, y, r, a], i) => radial(x, y, r, i === 0 ? warm : cool, a));
  l.globalCompositeOperation = "destination-in";
  l.fillStyle = l.createPattern(weave(t * 8, t, 0, null, "#fff"), "repeat");
  l.fillRect(0, 0, W, H);
  if (linked) {
    l.globalCompositeOperation = "destination-out";
    l.fillStyle = "#000";
    for (const [a, n] of cols) l.fillRect(a * tooth + cut, 0, n * tooth, H);
    for (const [a, n] of rows) l.fillRect(0, a * tooth + cut, W, n * tooth);
  }

  g.globalCompositeOperation = "lighter";
  g.drawImage(light, 0, 0);
}

// AppMark: teal to violet, masked to a coarse weave (Backdrop.markMask: a 96
// tile, 12 thread, phase 24, scaled to the mark), clipped to a 22% squircle.
export function drawMark(canvas) {
  const S = (canvas.width = canvas.height = Math.round(canvas.clientWidth * devicePixelRatio));
  const g = canvas.getContext("2d");
  const k = S / 96;
  const mask = weave(96 * k, 12 * k, 24 * k, null, "#fff");
  const gr = g.createLinearGradient(0, 0, S, S);
  gr.addColorStop(0, ACCENT);
  gr.addColorStop(1, rgba(SPLASH_COOL, 1));
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = "destination-in";
  g.drawImage(mask, 0, 0, S, S);
  g.globalCompositeOperation = "destination-in";
  const r = S * 0.22;
  g.beginPath();
  g.roundRect ? g.roundRect(0, 0, S, S, r) : g.rect(0, 0, S, S);
  g.fill();
}
