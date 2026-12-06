// LABEL: no-favicon: the page declares an icon, or Chrome asks nas-tv for /favicon.ico (a 404 logged on every load).
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
if (!/<link rel="icon" href="data:,">/.test(html)) { console.error("index.html has no empty icon link"); process.exit(1); }
console.log("index.test ok");
