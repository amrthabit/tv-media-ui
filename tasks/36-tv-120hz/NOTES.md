# 36 tv-120hz notes

## RESUME FROM HERE
Done (web-teca):
- gl-raster (commit "MiniCard share mode paints on the GPU"), deployed 22:21: src/gl-raster.js, tools/glcheck.mjs.
  Measured ON THE TV (tvjs, offscreen): 0 differing pixels; JS fill+putImageData 1.0 ms/frame vs GL 0.03 ms.
  So the pixel fill was NOT the 10 ms; the saving is ~1 ms.
- Profiling (panelshot PROF=1, NOMIN=1 build for names): LiveAnalyser step/avg tops the JS, but a step is ~1 ms
  even on <HOST-763cdc>; a row-pass rewrite (la-rows) was 1.45->1.16 ms at sw 6 and 3x WORSE at sw 0: reverted.
  "(program)" (native raster/composite) is 17-48% of samples: the cost is likely the canvas pipeline, not JS.
Next:
- measure ON THE TV with music on card 2: web-teca tools/stallcatch.mjs (SECS=60) + canvascalls.mjs; needs
  <NAME-25f947>'s OK to play (TV was idle 22:30). Compare draw ms in /hitches with the pre-deploy alerts (10 ms mini-raster).
- then by measured cost; step 4: xrandr 1920x1080@120 (nas-tv owns Xorg start); <NAME-25f947> judges.
Gotchas: panelshot with swiftshader flags crawls at 0 fps; LAG alerts 22:17-22:31 were panelshot runs (now blocked);
panelshot needs WAIT 10 s now (panel-boot iris).
