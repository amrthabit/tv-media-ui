// LABEL: css-extract. css(`...`) marks a component's own styles inside its .jsx file; tools/cssjoin.mjs lifts every
// block into dist/theme.css at build time. css is a global on purpose: esbuild drops calls to a global listed in
// build.mjs `pure`, not to an imported one, so the page never carries or runs the text. Imported once by main.jsx.
globalThis.css = () => {};
