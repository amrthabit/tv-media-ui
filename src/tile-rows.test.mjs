// LABEL: tile-rows. A row read from memory must equal what drawImage gave the meters: a made-up 920 x 600 tile
// (a gradient with noise), 40 rows, squeezed to 192 and 812 slices both ways in headless Chrome.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./tile-rows.js", import.meta.url), "utf8").replace(/export /g, "");
const b = await chromium.launch({ executablePath: process.env.HOME + "/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell" });
const p = await b.newPage();
const r = await p.evaluate(`(async () => {
  ${src}
  const w = 920, h = 600, c = new OffscreenCanvas(w, h), g = c.getContext("2d");
  let s = 11; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, v = Math.max(0, 255 - x / 4 + 40 * Math.sin(x / 9 + y / 30) + 20 * rnd()); img.data[i] = v; img.data[i + 1] = v * 0.6; img.data[i + 2] = v * 0.3; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  const e = { im: await createImageBitmap(c) }, px = tilePixels(e), cut = Math.round(w * 0.1);
  if (tilePixels(e) !== px) return { err: "pixels not cached" };
  let max = 0, sum = 0, n = 0;
  for (const W of [192, 812]) {
    const row = new OffscreenCanvas(W, 1).getContext("2d", { willReadFrequently: true }), out = new Uint8ClampedArray(W * 4);
    for (let y = 3; y < h - 3; y += 15) {
      row.clearRect(0, 0, W, 1); row.drawImage(e.im, cut, y, w - cut, 1, 0, 0, W, 1);
      const ref = row.getImageData(0, 0, W, 1).data; squeezeRow(px, w, h, y, cut, W, out, 0);
      for (let x = 0; x < W; x++) for (let k = 0; k < 3; k++) { const d = Math.abs(ref[x * 4 + k] - out[x * 4 + k]); max = Math.max(max, d); sum += d; n++; }
    }
  }
  const z = new Uint8ClampedArray(8).fill(9); squeezeRow(px, w, h, h + 5, cut, 2, z, 0);
  return { max, mean: sum / n, outOfRange: Array.from(z).every((v) => v === 0) };
})()`);
await b.close();
console.log(JSON.stringify(r));
if (r.err || r.max > 8 || r.mean > 0.5 || !r.outOfRange) { console.error("tile rows differ from drawImage"); process.exit(1); }
console.log("tile-rows.test ok");
