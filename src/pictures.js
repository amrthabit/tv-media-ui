// Every decoded picture kept alive for the page's lifetime (teca's CachedImage / Keeper).
// Keep every decoded picture alive for the page's lifetime, so a row that is
// rebuilt or scrolled back to draws from memory (teca's CachedImage / Keeper).
export const decoded = new Map();
