#!/usr/bin/env node
// scripts/ci/undef-scan.js · NO SERVER FILE USES A NAME IT NEVER DEFINED.
//
// The client has had this check since BUILD-21 (client/eslint.config.js, no-undef). The server had none, so taking a name
// out of a file's `const { ... } = ctx` list while a route still used it passed everything and answered 500 on the first
// press: a donor's portal sign-in (FIX-199's portalTimeline) and a video on a donor page (parseVideoRef).
//
// ESLint's own no-undef, from the client's packages, over every file the server runs. No file is let off.
// `--self-test` plants the very mistake, and a clean file, and watches only the first be caught.
//
// Usage: node scripts/ci/undef-scan.js [--self-test]. Exits 1 and prints file:line and the name.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const fromClient = name => require(path.join(ROOT, "client", "node_modules", name));
const { Linter } = fromClient("eslint");
const globals = fromClient("globals");
const RUNS = /^(server|routes|shared|middleware|lib)\/.+\.(js|cjs|mjs)$|^[^/]+\.(js|cjs|mjs)$/;

const linter = new Linter();
function undefinedIn(text) {
  const as = sourceType => linter.verify(text, [{
    languageOptions: { ecmaVersion: "latest", sourceType, globals: { ...globals.node } },
    linterOptions: { reportUnusedDisableDirectives: false }, rules: { "no-undef": "error" },
  }], { filename: "x.js", allowInlineConfig: false });
  let found = as("commonjs");
  if (found.some(m => m.fatal)) found = as("module");   // shared/ holds both kinds
  return found.map(m => ({ line: m.line, message: m.message }));
}

if (process.argv.includes("--self-test")) {
  const bad = undefinedIn("function mount(ctx) {\nconst { run } = ctx;\nreturn async () => { await run(); await portalTimeline(1); };\n}\nmodule.exports = { mount };");
  const good = undefinedIn("function mount(ctx) {\nconst { run, portalTimeline } = ctx;\nreturn async () => { await run(); await portalTimeline(1); };\n}\nmodule.exports = { mount };");
  if (bad.length !== 1 || bad[0].line !== 3 || !/portalTimeline/.test(bad[0].message) || good.length) { console.error("undef-scan self-test FAILED", { bad, good }); process.exit(1); }
  console.log("undef-scan self-test: the planted name is caught and the clean file passes.");
  process.exit(0);
}

const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 27 }).split("\n").filter(f => RUNS.test(f));
if (files.length < 100) { console.error(`undef-scan read only ${files.length} files, so it is looking in the wrong place.`); process.exit(1); }
let bad = 0;
for (const f of files) for (const m of undefinedIn(fs.readFileSync(path.join(ROOT, f), "utf8"))) { bad++; console.error(`${f}:${m.line}  ${m.message}`); }
if (bad) { console.error(`\n${bad} name(s) used and never defined. Add the name to the file's list from ctx, or require it.`); process.exit(1); }
console.log(`undef-scan: ${files.length} server files, every name is defined.`);
