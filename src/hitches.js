// THE FRAME METER, after teca's Hitches.swift (#11): measure, do not reason.
// Counts every animation frame; a frame later than 1.5x the TV's 33ms refresh
// is a hitch. Every 10s it posts {frames, slow, worst_ms, moving} to nas-tv,
// which logs it as a `hitches` line (journalctl -u nas-tv | grep hitches).
// `moving` is how many of those frames were inside a tour transition, so a
// quiet screen and a pan can be told apart.
let moving = 0;
const draws = new Map();

// Time each panel renderer separately so a slow frame names its source.
export function profileDraw(name, draw) {
  return (...args) => {
    const begin = performance.now();
    try { return draw(...args); }
    finally {
      const ms = performance.now() - begin;
      const stat = draws.get(name) || { calls: 0, total: 0, max: 0 };
      stat.calls++; stat.total += ms; stat.max = Math.max(stat.max, ms);
      draws.set(name, stat);
    }
  };
}
// The TV's status line reads this (StatusLine in main.jsx): frames a second,
// and the slow frames and worst gap of the last full 10 s. `gaps` holds the
// last 600 frame gaps (10 s at 60 Hz) for the frame corner's percentiles.
export const meter = { fps: 0, slow: 0, worst: 0, gaps: [] };
// A stutter is a gap past 1.5 frames of a 60 Hz screen (owner, 2026-10-25:
// still getting 30 fps and stutters; show stutters in the debug corner).
export const STUTTER_MS = 25;
// The frame-drop card (NerdStats) pops only past this: three 60 Hz frames, the
// meter's own "slow" line (owner, 2026-10-31: Make the frame-drop debug slightly less sensitive). Stutter counts still use STUTTER_MS.
export const DROP_CARD_MS = 50;

// SYNC (owner, 2026-10-25: Sync matters most: stutter reports must not add latency; they can update less often). Each synced
// view reports, per repaint, how far behind the song clock the frame it put
// up was: under 16.7 ms when it can draw (a stutter skips frames, it does not
// fall behind), more only when its image was not there. Video: song clock
// minus the video's currentTime, signed.
const syncs = new Map();
// Samples carry their time: a view that stopped drawing (off screen, its
// card left) drops out after 2 s instead of reporting its last numbers.
export function syncSample(name, ms) {
  let a = syncs.get(name);
  if (!a) syncs.set(name, (a = []));
  a.push(ms);
  (a.times || (a.times = [])).push(performance.now());   // not .at: arrays have a built-in at() (it threw and froze the graphs)
  if (a.length > 600) { a.shift(); a.times.shift(); }
}
export function syncStats(windowMs = 0) {
  const out = {}, since = performance.now() - windowMs;
  for (const [name, all] of syncs) {
    const a = windowMs ? all.filter((_, i) => all.times[i] >= since) : all;
    if (!a.length) continue;
    const g = [...a].map(Math.abs).sort((x, y) => x - y);
    out[name] = { mean: Math.round(a.reduce((s, x) => s + x, 0) / a.length),
                  rms: Math.round(Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length)),
                  p99: Math.round(g[Math.min(g.length - 1, Math.floor(0.99 * g.length))]),
                  max: Math.round(g[g.length - 1]) };
  }
  return out;
}
export function gapStats() {
  const g = [...meter.gaps].sort((a, b) => a - b);
  const at = (q) => (g.length ? Math.round(g[Math.min(g.length - 1, Math.floor(q * g.length))]) : 0);
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), stutters: g.filter((d) => d > STUTTER_MS).length };
}
// The renderers' costs since the last 10 s post, slowest first.
export function drawStats() {
  return [...draws].map(([name, s]) => ({ name, max: Math.round(s.max), avg: +(s.total / s.calls).toFixed(1), calls: s.calls }))
    .sort((a, b) => b.max - a.max);
}
export function markMoving(ms) { moving = Math.max(moving, performance.now() + ms); }

// LABEL: fps60: which screen the page is on, from what is mounted (first match wins), for the frame-stats post.
const SCREENS = [[".actscreen", "menu"], [".quickmenu", "quick"], [".panelwarm:not(.asleep)", "panel"], [".searchfield", "search"], [".listcard", "list"], [".applayer", "app"]];
export function screenName(has) {
  for (const [sel, name] of SCREENS) if (has(sel)) return name;
  return "home";
}

export function startMeter(build) {
  let last = performance.now(), frames = 0, fpsFrames = 0, fpsStart = last;
  let slow = 0, late = 0, worst = 0, inMotion = 0, slowMoving = 0;
  const tick = (now) => {
    const dt = now - last;
    last = now;
    frames++;
    fpsFrames++;
    meter.gaps.push(dt);
    if (meter.gaps.length > 600) meter.gaps.shift();
    if (now - fpsStart >= 1000) {
      meter.fps = Math.round(fpsFrames * 1000 / (now - fpsStart));
      fpsFrames = 0;
      fpsStart = now;
    }
    const m = now < moving;
    if (m) inMotion++;
    if (dt > 50) { slow++; if (m) slowMoving++; }
    if (dt > 25) late++;   // LABEL: fps60: a dropped 60 Hz frame (1.5 frames); `slow` above waits for 50 ms
    if (dt > worst) worst = dt;
    // The last dropped frame, for the stats card (NerdStats in main.jsx).
    if (dt > DROP_CARD_MS) meter.drop = { at: Date.now(), ms: Math.round(dt), moving: m, n: (meter.drop?.n ?? 0) + 1 };
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  setInterval(() => {
    const renderers = {};
    for (const [name, s] of draws) renderers[name] = { calls: s.calls, total_ms: Math.round(s.total), max_ms: Math.round(s.max), avg_ms: +(s.total / s.calls).toFixed(2) };
    draws.clear();
    meter.slow = slow; meter.worst = Math.round(worst);
    const body = JSON.stringify({ frames, slow, late, screen: screenName((sel) => !!document.querySelector(sel)), worst_ms: Math.round(worst), moving: inMotion, slow_moving: slowMoving, renderers, sync: syncStats(10000) });
    frames = slow = late = worst = inMotion = slowMoving = 0;
    fetch("/hitches", { method: "POST", body }).catch(() => {});
  }, 10000);
}
