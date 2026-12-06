// THE TIMEOUT SCALE (owner, 2026-10-31: Standardise all timeouts to a scale, xs to xl). Every wait before something hides or gives up picks one of
// these, never a bare number. docs/ui.md "Timeouts".
export const TIMEOUT = {
  xs: 1000,    // a flash: confirmation that a press landed
  s: 2500,     // a short notice, gone before it is in the way
  m: 5000,     // idle: overlays and hints fade after this long with no key
  l: 10000,    // something worth reading
  xl: 30000,   // a slow job's patience
};
