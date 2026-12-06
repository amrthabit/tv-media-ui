// LABEL: live-deinterlace (owner, 2026-11-08: I can see interlacing artifacts in the picture). Some channels (TUDN) send 1080i: two fields 1/60 s apart woven
// into each 30 fps frame and labelled progressive, so Chrome shows them as is
// and anything moving combs. This module:
//
// 1. DETECTS it from the pixels, like ffmpeg's idet: every 500 ms a 640 x 360
//    crop of the frame (no scaling, which would hide the lines) is read. Of the
//    pixels that zigzag (both direct neighbours, the other field, on one side
//    by 8+ levels), the share whose own field (two lines away) agrees with them
//    is the comb share. Measured on TUDN 2026-11-08: woven frames 0.10 to 0.48,
//    the same frames deinterlaced by ffmpeg 0.00 to 0.02. Over the last 20
//    frames that moved, over 60% above COMB turns it on, under 25% turns it off.
// 2. SPLITS each frame back into its two fields on the GPU (WebGL2), shown one
//    display refresh apart: 60 pictures a second, top field first. Each output
//    keeps its own field's lines and fills the others: where nothing moved
//    since the last frame, with the real lines of the other field (still text
//    and the score bug stay sharp); where it moved, from the field's own lines
//    (a 4-tap vertical filter), so no comb.
//
// The canvas lies over the video and only shows while on; the video underneath
// keeps playing the sound. docs/ui.md "Live deinterlace".

const COMB = 0.06;          // comb share that means woven fields (progressive measured <= 0.02)
const WINDOW = 20;          // frames that moved, voted over
const MOVING = 1.5;         // mean luma change (0-255) between samples for a sample to vote

const VS = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D cur, prev;
uniform int field;          // 0: top field (even rows from the top), 1: bottom
uniform int H;
out vec4 o;
vec3 at(sampler2D t, int x, int y) { return texelFetch(t, ivec2(x, clamp(y, 0, H - 1)), 0).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  int x = int(gl_FragCoord.x), y = H - 1 - int(gl_FragCoord.y);
  if ((y & 1) == field) { o = vec4(at(cur, x, y), 1.0); return; }
  // A line of the other field: its real value, or one made from this field.
  vec3 woven = at(cur, x, y);
  vec3 made = (9.0 * (at(cur, x, y - 1) + at(cur, x, y + 1)) - at(cur, x, y - 3) - at(cur, x, y + 3)) / 16.0;
  float m = max(abs(luma(woven) - luma(at(prev, x, y))),
                0.5 * (abs(luma(at(cur, x, y - 1)) - luma(at(prev, x, y - 1))) + abs(luma(at(cur, x, y + 1)) - luma(at(prev, x, y + 1)))));
  o = vec4(mix(woven, clamp(made, 0.0, 1.0), smoothstep(0.015, 0.05, m)), 1.0);
}`;

export function deinterlace(video, canvas, log) {
  const state = { on: false, votes: [], stopped: false, hidden: false };
  const probe = document.createElement("canvas");
  probe.width = 640; probe.height = 360;
  const pc = probe.getContext("2d", { willReadFrequently: true });
  let last = null, readFailed = false;

  const sample = () => {
    if (state.stopped || video.readyState < 2 || !video.videoWidth || video.paused) return;
    const W = video.videoWidth, H = video.videoHeight;
    const sx = Math.max(0, (W - 640) >> 1), sy = Math.max(0, (H - 360) >> 1) & ~1;
    let d;
    try {
      pc.drawImage(video, sx, sy, 640, 360, 0, 0, 640, 360);
      d = pc.getImageData(0, 0, 640, 360).data;
    } catch (e) {
      if (!readFailed) log(`live: deinterlace cannot read frames: ${e}`);
      readFailed = true;
      return;
    }
    const Y = new Float32Array(640 * 360);
    for (let i = 0, j = 0; j < Y.length; i += 4, j++) Y[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    let moved = 0;
    if (last) { for (let j = 0; j < Y.length; j += 7) moved += Math.abs(Y[j] - last[j]); moved /= Y.length / 7; }
    last = Y;
    if (moved < MOVING) return;   // a still picture says nothing either way
    let zig = 0, comb = 0;
    for (let y = 2; y < 358; y++) {
      for (let x = 0; x < 640; x += 2) {
        const c = Y[y * 640 + x], u = Y[(y - 1) * 640 + x], d = Y[(y + 1) * 640 + x];
        if ((c - u) * (c - d) <= 64) continue;
        zig++;
        if (Math.abs(c - Y[(y - 2) * 640 + x]) + Math.abs(c - Y[(y + 2) * 640 + x]) < 0.5 * (Math.abs(c - u) + Math.abs(c - d))) comb++;
      }
    }
    if (zig < 300) return;   // too little detail to judge
    const ratio = comb / zig;
    state.votes.push(ratio > COMB);
    if (state.votes.length > WINDOW) state.votes.shift();
    if (state.votes.length < 8) return;
    const yes = state.votes.filter(Boolean).length / state.votes.length;
    if (!state.on && yes > 0.6) set(true, `${Math.round(yes * 100)}% of ${state.votes.length} moving frames combed, last comb share ${ratio.toFixed(2)}`);
    else if (state.on && yes < 0.25) set(false, `${Math.round(yes * 100)}% of ${state.votes.length} moving frames combed`);
  };
  const tick = setInterval(sample, 500);

  // The GPU side, made when first needed.
  let gl, prog, tex = [], uField, uH, cb = 0, which = 0, ready = false;
  const setup = () => {
    gl = canvas.getContext("webgl2", { alpha: false, antialias: false, desynchronized: true, preserveDrawingBuffer: false });
    if (!gl) { log("live: deinterlace has no WebGL2, left off"); return false; }
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (let i = 0; i < 2; i++) {
      tex[i] = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex[i]);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
                            [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    }
    gl.uniform1i(gl.getUniformLocation(prog, "cur"), 0);
    gl.uniform1i(gl.getUniformLocation(prog, "prev"), 1);
    uField = gl.getUniformLocation(prog, "field");
    uH = gl.getUniformLocation(prog, "H");
    return true;
  };
  const draw = (field) => {
    gl.uniform1i(uField, field);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const frame = () => {
    if (!state.on || state.stopped) return;
    cb = video.requestVideoFrameCallback(frame);
    if (state.hidden) return;
    const W = video.videoWidth, H = video.videoHeight;
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; ready = false; }
    gl.viewport(0, 0, W, H);
    // The new frame goes in the older texture; the other one is now "prev".
    which ^= 1;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex[which]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex[which ^ 1]);
    if (!ready) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); ready = true; }
    gl.uniform1i(uH, H);
    draw(0);                                    // the top field now,
    requestAnimationFrame(() => { if (state.on && !state.stopped) draw(1); });   // the bottom one a refresh later
  };
  const set = (on, why) => {
    if (on && !gl) {
      try { if (!setup()) return; } catch (e) { log(`live: deinterlace shader failed: ${e}`); return; }
    }
    state.on = on;
    canvas.classList.toggle("on", on);
    log(`live: deinterlace ${on ? "on" : "off"} (${why})`);
    if (on) cb = video.requestVideoFrameCallback(frame);
    else if (cb) video.cancelVideoFrameCallback(cb);
  };

  return {
    hide(h) { state.hidden = h; },
    stop() {
      state.stopped = true;
      clearInterval(tick);
      if (cb) video.cancelVideoFrameCallback(cb);
      canvas.classList.remove("on");
    },
    get on() { return state.on; },
  };
}
