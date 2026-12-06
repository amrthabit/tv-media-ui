// LABEL: layout-lint. Rows never shrink (2026-11-19: Liked Music's 21 rows, in a fade-list five rows tall, were
// squeezed to 46 px each and passed every baseline check). A bare Home card with the built theme.css, linted by
// tools/layoutlint.js: no row may be short. Then the old rule (rows allowed to shrink) must trip it, so the test can fail.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
const css = readFileSync(new URL("../../dist/theme.css", import.meta.url), "utf8");
const lint = readFileSync(new URL("../../tools/layoutlint.js", import.meta.url), "utf8");
const rows = Array.from({ length: 21 }, (_, i) => `<div class="row"><div class="labels"><div class="rtitle">Song ${i}</div></div></div>`).join("");
const b = await chromium.launch({ executablePath: process.env.HOME + "/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell" });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.setContent(`<style>${css}</style><div class="viewport"><div class="section current" data-tour data-title="Music"><div class="railview"><div class="rail">
  <div class="column" data-title="Liked Music"><div class="rows fadelist">${rows}</div></div></div></div></div></div>`);
const short = async () => (await p.evaluate(lint)).filter((f) => f.startsWith("short:"));
const now = await short();
await p.addStyleTag({ content: ".row { flex-shrink: 1 !important; }" });
const old = await short();
await b.close();
if (now.length || !old.length) {
  console.log(`FAIL rows: ${now.length} short now (want 0)${now[0] ? ", e.g. " + now[0] : ""}; ${old.length} with the old rule (want > 0)`);
  process.exit(1);
}
console.log(`ok rows: none short; the old rule gives ${old.length} short, e.g. ${old[0]}`);
