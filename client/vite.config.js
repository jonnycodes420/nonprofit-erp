import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { execSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { chunkOf } from "./scripts/chunks.mjs";   // APPEAR-1
import remText, { staffFile } from "./scripts/remText.mjs";   // APPEAR-1
import { changelogLatest } from "./scripts/changelogLatest.mjs";

// Deploy verification (deploy rewire, 2026-08-11): stamp the built page with
// the exact commit it was built from, so `curl | grep build-sha` against the
// live site proves which commit is deployed. Vercel git builds carry
// VERCEL_GIT_COMMIT_SHA, the Actions deploy job carries GITHUB_SHA, and a
// local build falls back to `git rev-parse` (or "unstamped").
const buildSha = (() => {
  const env = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || process.env.BUILD_SHA;
  if (env) return env;
  try { return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); }
  catch { return "unstamped"; }
})();

export default defineConfig({
  // PERF-5: the What's new dot reads the newest entry ids, not every entry.
  define: { __WN_LATEST__: JSON.stringify(changelogLatest()) },
  build: {
    // AUDIT-2 · Lost & Found's worker bundles Drift (drift.js + orgTime.js,
    // CommonJS in shared/numbers/ since HOUSE-1) so the free audit judges donors the way
    // Steward does. Rollup converts only what this names.
    commonjsOptions: { include: [/node_modules/, /[\\/]drift\.js$/, /[\\/]orgTime\.js$/, /[\\/]shared[\\/]numbers[\\/]ago\.js$/, /[\\/]shared[\\/]numbers[\\/]lateGifts\.js$/, /[\\/]lapseRule\.js$/, /[\\/]shared[\\/]numbers[\\/]rhythm\.js$/, /[\\/]shared[\\/]numbers[\\/]amount\.js$/, /[\\/]shared[\\/]numbers[\\/]depositMatch\.js$/, /[\\/]shared[\\/]numbers[\\/]typedAmount\.js$/, /[\\/]shared[\\/]numbers[\\/]ledgerTotals\.js$/, /[\\/]shared[\\/]numbers[\\/]amountQuery\.js$/, /[\\/]shared[\\/]numbers[\\/]dateQuery\.js$/, /[\\/]shared[\\/]numbers[\\/]chosenSums\.js$/, /[\\/]shared[\\/]numbers[\\/]priceDeductible\.js$/, /[\\/]shared[\\/]numbers[\\/]fundScope\.js$/, /[\\/]shared[\\/]numbers[\\/]txnScope\.js$/, /[\\/]shared[\\/]numbers[\\/]unfilled\.js$/, /[\\/]shared[\\/]numbers[\\/]monthlyTotal\.js$/, /[\\/]shared[\\/]changeTopics\.cjs$/, /[\\/]shared[\\/]ownAccount\.cjs$/] },   // LIVE-2: the table → topic map
    // Gated on the same token that drives the Sentry plugin below, not just
    // "true" — if SENTRY_AUTH_TOKEN is unset (local dev, a PR preview build
    // missing the secret), no maps are generated at all, so there's never a
    // window where maps exist in dist but nothing uploads-then-strips them.
    // When the token IS set, maps are generated, uploaded to Sentry, then
    // deleted from dist (sourcemaps.filesToDeleteAfterUpload) — the bundle
    // Vercel actually serves never has raw source maps in either case.
    sourcemap: !!process.env.SENTRY_AUTH_TOKEN,
    // HARDEN-2: read by scripts/prerender.mjs (app.html preloads the app's
    // chunks) and deleted by it, so it is never served.
    manifest: true,
    // BUILD-49 — /giving gets its own HTML entry so crawlers and social
    // scrapers (which don't run JS) see a real title/description/OG in the
    // served bytes. Same SPA bundle either way; the vercel.json rewrite
    // "/giving" → "/giving.html" (before the SPA catch-all) serves it.
    rollupOptions: {
      // FIX-152: the name comparing only defines functions. Unless Rollup is told so, shared/importShape.js brings it and all it reads to every page that
      // touches an import helper (Donors' first load, 18 KB more). It still loads with the import screens, which call it.
      treeshake: { moduleSideEffects: id => !id.endsWith("/shared/sheetRead/oneEmail.js") },
      output: { manualChunks: chunkOf, onlyExplicitManualChunks: true },   // APPEAR-1: scripts/chunks.mjs
      input: {
        main: new URL("./index.html", import.meta.url).pathname,
        giving: new URL("./giving.html", import.meta.url).pathname,
        // HARDEN-2 item 1: /give/* is served give.html, which loads only the
        // giving page (src/giveMain.jsx), not the CRM's entry. FIX-74 item 4: the give.html
        // a browser gets is its own one-file build (vite.give.config.js), which replaces this
        // one in dist. It stays an input here only so the app is cut into the same chunks as
        // before: without it, the parts it shared with the app fold into main (32 KB to 86).
        give: new URL("./give.html", import.meta.url).pathname,
      },
    },
  },
  plugins: [
    // FIX-72: the app's stylesheet is a string (components/shared.jsx GlobalStyles), so its notes shipped to every
    // visitor: 6.6 of its 12.5 KB gzipped. They stay in the source and leave the build.
    {
      name: "global-styles-notes",
      enforce: "pre",
      apply: "build",
      transform(code, id) {
        if (!id.endsWith("/components/shared.jsx")) return null;
        const from = code.indexOf("export function GlobalStyles"), to = code.indexOf("`}</style>", from);
        if (from < 0 || to < 0) this.error("GlobalStyles is not where global-styles-notes looks for it");
        return { code: code.slice(0, from) + code.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, "") + code.slice(to), map: null };
      },
    },
    react({ babel: id => (staffFile(id) ? { plugins: [remText] } : {}) }),   // APPEAR-1: staff type follows Text size
    // HARDEN-2 item 2: main.jsx routes the marketing site by its paths alone,
    // so the site's pages and content load only on a marketing page. The list
    // is read from marketing/routes.js here, at build time: one table still.
    {
      name: "marketing-paths",
      resolveId(id) { return id === "virtual:marketing-paths" ? "\0marketing-paths" : null; },
      async load(id) {
        if (id !== "\0marketing-paths") return null;
        const file = new URL("./src/marketing/routes.js", import.meta.url);
        const { ROUTES } = await import(pathToFileURL(file.pathname).href + "?t=" + Date.now());
        return `export default ${JSON.stringify(ROUTES.map(r => r.path))};`;
      },
    },
    // FIX-44 · Lost & Found under `vite dev`. The build converts drift.js and
    // orgTime.js through commonjsOptions above, but the dev server converts
    // CommonJS only inside node_modules, so the worker's import of Drift had no
    // default export there. In dev only, these two root files are served as ES
    // modules: each `require("./x")` becomes an import, and module.exports is
    // the default export. The files themselves are unchanged.
    {
      name: "root-cjs-in-dev",
      apply: "serve",
      transform(code, id) {
        const file = id.split("?")[0];
        if (!/[\\/](drift|orgTime|ago|lateGifts|lapseRule|rhythm|amount|typedAmount|ledgerTotals|amountQuery|dateQuery|chosenSums|depositMatch|priceDeductible|fundScope|txnScope|unfilled|monthlyTotal)\.js$|[\\/](changeTopics|ownAccount)\.cjs$/.test(file) || /node_modules/.test(file)) return null;
        // STATUS-1: shared/numbers/rhythm.js (the one rhythm) is the same kind of file.
        const root = new URL("../", import.meta.url).pathname, dir = file.replace(/[^\\/]+$/, "");
        if (dir !== root && dir !== root + "shared/numbers/" && dir !== root + "shared/") return null;   // LIVE-2: shared/changeTopics.cjs
        const imports = [];
        const body = code.replace(/require\((["'])(\.\.?\/[^"']+)\1\)/g, (m, q, p) => {
          const name = `__cjs${imports.length}`;
          imports.push(`import ${name} from "${/\.js$/.test(p) ? p : p + ".js"}";`);
          return name;
        });
        return { code: `${imports.join("\n")}\nconst module = { exports: {} }; const exports = module.exports;\n${body}\nexport default module.exports;\n`, map: null };
      },
    },
    // PERF-3: until a typeface is in, text draws in a system font sized to it
    // (the 'DM Sans Fallback' faces in public/fonts/app-fonts.css), so nothing
    // moves when it swaps. The stacks are written inline across the app, so the
    // names are added here, after the typeface, rather than in every file. The
    // marketing site loads its own fonts and is left as written.
    {
      name: "font-fallbacks",
      enforce: "pre",
      transform(code, id) {
        const file = id.split("?")[0];
        if (!/[\\/]client[\\/]src[\\/].*\.(jsx?|css)$/.test(file) || /[\\/]marketing[\\/]/.test(file)) return null;
        if (!/'DM (Sans|Serif Display)'/.test(code)) return null;
        return {
          code: code.replace(/'DM Sans'(?=\s*,)/g, "'DM Sans','DM Sans Fallback','DM Sans Fallback Roboto'")
            .replace(/'DM Serif Display'(?=\s*,)/g, "'DM Serif Display','DM Serif Fallback','DM Serif Fallback Noto','DM Serif Fallback Times'"),
          map: null,
        };
      },
    },
    {
      name: "build-sha-meta",
      transformIndexHtml() {
        return [{ tag: "meta", attrs: { name: "build-sha", content: buildSha }, injectTo: "head" }];
      },
    },
    // Uploads source maps to Sentry at build time so production stack traces
    // resolve to real file/line instead of minified output. Requires
    // SENTRY_ORG / SENTRY_PROJECT / SENTRY_AUTH_TOKEN (see CLAUDE.md env vars);
    // no-ops entirely when SENTRY_AUTH_TOKEN is absent, so local/preview
    // builds without the secret still succeed.
    sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      disable: !process.env.SENTRY_AUTH_TOKEN,
      sourcemaps: {
        filesToDeleteAfterUpload: ["./dist/**/*.map"],
      },
    }),
  ],
});
