// Balanced whole-word title lines; separators at a line edge carry no meaning.
export function titleLines(title, measure = (s) => s.length, most = 3) {
  const edge = /^[\s\-\u2010-\u2015|/()[\]{}:]+|[\s\-\u2010-\u2015|/()[\]{}:]+$/g;
  const clean = (s) => s.trim();
  const words = String(title || "").split(/\s+/).filter((w) => w.replace(edge, ""));
  const count = Math.min(most, words.length);
  if (!count) return [];
  if (most === 1) return [words.join(" ")];
  const widths = new Map();
  const width = (s) => { if (!widths.has(s)) widths.set(s, measure(s)); return widths.get(s); };
  let candidates = [];
  if (count === 1) return [clean(words[0])];
  for (let a = 1; a < words.length; a++) {
    if (count === 2) candidates.push([words.slice(0, a).join(" "), words.slice(a).join(" ")]);
    else for (let b = a + 1; b < words.length; b++) candidates.push([words.slice(0, a).join(" "), words.slice(a, b).join(" "), words.slice(b).join(" ")]);
  }
  let best, score = Infinity;
  for (const candidate of candidates) {
    const lines = candidate.map(clean), sizes = lines.map(width), mean = sizes.reduce((a, b) => a + b, 0) / count;
    const cost = sizes.reduce((n, w) => n + (w - mean) ** 2, 0) + Math.max(...sizes) ** 2;
    if (cost < score) { best = lines; score = cost; }
  }
  return best;
}
