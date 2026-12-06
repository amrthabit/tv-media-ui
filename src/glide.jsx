import { createEffect, onCleanup, onMount } from "solid-js";

// TEXT THAT NEVER ENDS IN "..." (owner, 2026-10-28: Song cards never end text with an ellipsis; text should fade or scroll smoothly): a line too long for its box
// fades at the right edge and glides sideways to show the rest, rests, and
// glides back, like a broadcast crawl. A line that fits sits still. Only a
// transform moves (the GPU does it); the box measures itself when its text or
// size changes. Style lives in theme.css (.glide).
const FADE = 32;    // px of fade at the right edge; the glide goes this far past the end
const SPEED = 45;   // px a second while moving

export function Glide(props) {
  let box, text;
  const measure = () => {
    if (!box || !text) return;
    // LABEL: arabic-font: an Arabic line sits right (owner, 2026-11-07: Arabic lines must be right-justified); the inline-block inside hides its words from the
    // box's own direction, so it is set from the first letter.
    // Written only when they change (LABEL: panel-tick-quiet): an equal write is still a DOM change.
    const dir = /^[^A-Za-z]*[\u0600-\u06FF]/.test(text.textContent) ? "rtl" : "";
    if (box.dir !== dir) box.dir = dir;
    const over = Math.ceil(text.offsetWidth - box.clientWidth);
    if (over > 1) {
      const far = over + FADE;
      box.style.setProperty("--over", `${far}px`);
      box.style.setProperty("--glide-t", `${(far / SPEED / 0.64).toFixed(2)}s`);   // 64% of each leg is moving, the rest rests
      if (!box.classList.contains("over")) box.classList.add("over");
    } else if (box.classList.contains("over")) box.classList.remove("over");
  };
  createEffect(() => { props.text; queueMicrotask(measure); });
  onMount(() => {
    const observer = new ResizeObserver(measure); observer.observe(box);
    document.fonts.ready.then(measure);
    onCleanup(() => observer.disconnect());
  });
  return <div class={`glide ${props.class || ""}`} ref={box}><span ref={text}>{props.children ?? props.text}</span></div>;
}
