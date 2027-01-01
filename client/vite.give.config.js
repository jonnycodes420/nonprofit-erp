// FIX-74 item 4 · THE GIVING PAGE, BUILT ON ITS OWN.
//
// Built with the app, give.html's code was cut into the chunks it shares with the app's own screens: about
// twenty files of 1 to 20 KB, each a round trip. On a slow phone (perf-giving's profile, 560 ms a trip) the
// page waited on four rounds of them before it could draw. Built alone, the page is ONE file (about 127 KB
// gzipped): its own code and every part it may open (the looks, a membership, a team page), so a look is never
// a second trip. In the app's build those parts stay lazy, so the page editor and the CRM download none of them
// (FIX-68). Same plugins and settings as the app (vite.config.js). `npm run build` runs this after the app's
// build, and scripts/give-build.mjs moves its give.html and assets into dist. A donor's gift is the same: the
// code is the same, only how it is cut.
import base from "./vite.config.js";

export default {
  ...base,
  build: {
    ...base.build,
    modulePreload: false,   // FIX-322: one file has nothing to preload, so the browser polyfill and the helper for it stay out
    outDir: "dist-give",
    emptyOutDir: true,
    copyPublicDir: false,
    manifest: false,
    rollupOptions: { input: { give: new URL("./give.html", import.meta.url).pathname }, output: { inlineDynamicImports: true } },
  },
};
