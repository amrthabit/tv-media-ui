// LABEL: gl-raster. Paints MiniRaster's share-mode columns on the GPU (task 36, 120 fps: writing all 812 x 462
// pixels in JS cost ~10 ms a frame on the TV). JS fills a small lane table per frame; a fragment shader turns
// it into pixels. The table, per column x and lane li (centre out), 4 bytes at (li * W + x) * 4:
//   r, g, b = the lane's colour; t0 = the top row of its upper half.
// Lane li covers rows [t0, t1) and their mirror about the middle, t1 being lane li-1's t0 (mid = round(H/2) for
// lane 0); an empty lane has t0 = t1. Rows no lane covers are black.
export const LANES = 16;   // table rows (lanes) at most
const FS = `precision highp float;
uniform sampler2D T; uniform vec2 S; uniform float NL;
void main() {
  float x = floor(gl_FragCoord.x), r = S.y - 1.0 - floor(gl_FragCoord.y), yy = min(r, S.y - 1.0 - r);
  vec3 c = vec3(0.0);
  for (int i = 0; i < ${LANES}; i++) {
    if (float(i) >= NL) break;
    vec4 e = texture2D(T, vec2((x + 0.5) / S.x, (float(i) + 0.5) / ${LANES}.0));
    float t0 = floor(e.a * 255.0 + 0.5);
    if (yy >= t0) { c = e.rgb; break; }   // from the centre out, the first lane reaching this row owns it
  }
  gl_FragColor = vec4(c, 1.0);
}`;

// A WebGL painter on `canvas` (W x H), or null when WebGL is missing; paint() returns false once the context is lost.
export function glPainter(canvas, W, H) {
  canvas.width = W; canvas.height = H;
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  let lost = false;
  canvas.addEventListener("webglcontextlost", () => { lost = true; });
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, "attribute vec2 v; void main() { gl_Position = vec4(v, 0.0, 1.0); }"));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);   // one triangle covers the canvas
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, LANES, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.uniform2f(gl.getUniformLocation(p, "S"), W, H);
  const uNL = gl.getUniformLocation(p, "NL");
  gl.viewport(0, 0, W, H);
  return (table, NL) => {
    if (lost) return false;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, NL, gl.RGBA, gl.UNSIGNED_BYTE, table.subarray(0, W * NL * 4));
    gl.uniform1f(uNL, NL);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };
}

// The same picture in JS, into a W x H ImageData's Uint32 view (the fallback, and the reference the check compares to).
export function jsPaint(pix32, table, NL, W, H) {
  pix32.fill(0xff000000);
  const mid = Math.min(H, Math.round(H / 2));
  for (let x = 0; x < W; x++) {
    let t1 = mid;
    for (let li = 0; li < NL; li++) {
      const i = (li * W + x) * 4, t0 = table[i + 3], px = 0xff000000 | (table[i + 2] << 16) | (table[i + 1] << 8) | table[i];   // ABGR, little-endian
      for (let yy = t0; yy < t1; yy++) { pix32[yy * W + x] = px; pix32[(H - 1 - yy) * W + x] = px; }
      t1 = t0;
    }
  }
}
