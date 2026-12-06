// LABEL: tile-rows. The song panel's meters read ONE row of pixels from a spectrogram tile every frame (and the
// rows beside it). They used to drawImage that row from the tile's ImageBitmap into a CPU canvas and
// getImageData it back: 3 draws a frame per meter, each a possible GPU->CPU readback stall (2026-11-11:
// tools/stallcatch.mjs put drawImage at the top of the stalled frames; ablating those draws took the panel
// from 41-51 to 59-60 fps in every round). Now each tile is read into memory ONCE and rows come from there.
// squeezeRow matches drawImage's bilinear squeeze to W slices within a few levels of 255 (tile-rows.test.mjs).
export function tilePixels(e) {   // e: a tile cache entry {im: ImageBitmap}; its pixels, read once
  if (e.px) return e.px;
  const c = new OffscreenCanvas(e.im.width, e.im.height).getContext("2d", { willReadFrequently: true });
  c.drawImage(e.im, 0, 0);
  return (e.px = c.getImageData(0, 0, e.im.width, e.im.height).data);
}

// Row y of a w-wide RGBA tile, columns cut..w squeezed to W pixels, written to out[off..off + 4W).
export function squeezeRow(px, w, h, y, cut, W, out, off) {
  if (y < 0 || y >= h) { out.fill(0, off, off + W * 4); return; }
  const wf = w - cut, base = y * w * 4;
  for (let x = 0; x < W; x++) {
    const sx = cut + (x + 0.5) * wf / W - 0.5, x0 = Math.floor(sx), a = Math.max(cut, Math.min(w - 1, x0)), b = Math.min(w - 1, a + 1);
    const t = Math.max(0, Math.min(1, sx - x0)), i = off + x * 4, pa = base + a * 4, pb = base + b * 4;
    out[i] = px[pa] * (1 - t) + px[pb] * t;
    out[i + 1] = px[pa + 1] * (1 - t) + px[pb + 1] * t;
    out[i + 2] = px[pa + 2] * (1 - t) + px[pb + 2] * t;
    out[i + 3] = 255;
  }
}
