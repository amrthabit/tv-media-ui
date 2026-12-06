// LABEL: fps60. The screen label in the frame-stats post: first mounted match wins, home when none.
import { screenName } from "./hitches.js";
const on = (...sels) => (sel) => sels.includes(sel);
const t = (got, want) => { if (got !== want) { console.error(`screenName gave ${got}, wanted ${want}`); process.exit(1); } };
t(screenName(on()), "home");
t(screenName(on(".listcard")), "list");
t(screenName(on(".panelwarm:not(.asleep)", ".listcard")), "panel");   // the panel over a list is the panel
t(screenName(on(".actscreen", ".panelwarm:not(.asleep)")), "menu");
t(screenName(on(".applayer")), "app");
console.log("hitches.test ok");
