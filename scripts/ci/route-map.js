#!/usr/bin/env node
// scripts/ci/route-map.js · HOUSE-1 item 1. WHICH MODULE PRODUCED THIS ANSWER?
//
// Writes .generated/route-map.md (git-ignored, PIPE-2: a page a script writes is never committed, so two
// PRs never conflict in it): every API route, sorted by domain, with
// the modules that compute its answer, and every client screen with the routes
// it calls. When the fleet finds two numbers that disagree at night, the map
// names the module behind each side.
//
// It reads the source, never a running server (CI's guards job has no database):
//   1. every route registration (app.get("/x", …), routers.r1.post(…), …) in the
//      server's files, and its handler: the text from it to the next one;
//   2. what the handler reaches: a require() inside it, a name its file bound to
//      a require() (const X = require(…), const { a, b } = require(…)), or a name
//      it read from ctx (bound in server.js's boot pieces); with the function it
//      calls on it (X.fn(…), or the destructured fn);
//   3. one step further down, the homes of numbers those modules require
//      (shared/numbers/, the figure sources): where the math is;
//   4. every screen (client/src/components/**.jsx) and the routes its
//      apiFetch("/…") calls match;
//   5. **Two sources**: a screen that reaches the same figure source key
//      ({ key: "…" } on a figure) through two different modules. This build
//      only lists them; LEDGER-1 or a later one fixes them.
//
//   node scripts/ci/route-map.js            write .generated/route-map.md, the page to read
//   node scripts/ci/route-map.js --print    print it (the tests that read the map read it this way: always fresh)
//   node scripts/ci/route-map.js --check    fail (exit 1) if the map finds no routes, a page is committed, or
//                                           the Two sources ratchet moved. Writes nothing
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const OUT = ".generated/route-map.md";
const P = path.posix;
const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean)
  .filter(f => fs.existsSync(path.join(ROOT, f)));
const SERVER = files.filter(f => /\.(js|cjs)$/.test(f) && (/^[^/]+\.js$/.test(f) || /^(routes|server|shared|middleware)\//.test(f)));
const SCREENS = files.filter(f => /^client\/src\/components\/.*\.jsx$/.test(f));
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const SRC = new Map(SERVER.map(f => [f, read(f)]));

// ── resolution ──────────────────────────────────────────────────────────────
function resolve(from, spec) {
  if (!/^\.\.?\//.test(spec)) return null;
  const base = P.normalize(P.join(P.dirname(from), spec));
  for (const s of ["", ".js", ".cjs", "/index.js"]) if (SRC.has(base + s)) return base + s;
  return null;
}
// Plumbing: where a request is wired, not where an answer is computed.
const INFRA = /^(db\.js|auth\.js|worker\.js|server\.js)$|^server\/(db|boot)\/|^server\/auth\/auth\.js$|^middleware\/|^routes\/crm\.js$|^server\/shared\/(csv|csvCell|crmCommon|newId|requestLimits|dbTls|fileLimiter|auditLog|changeMarks|changedTables|outbox|share)\.js$/;
const isMath = f => /^shared\/numbers\//.test(f) || /^figureSources\.js$|^server\/figures\//.test(f) || /^(server\/)?(\w+\/)*numbers\.js$/.test(f);
const domainOf = f => {
  let m;
  if ((m = /^server\/([^/]+)\//.exec(f))) return m[1] === "boot" ? "core" : m[1];
  if ((m = /^routes\/([^/.]+)\.js$/.exec(f))) return m[1];
  return "core";
};

// file-scope bindings: name → module (and for destructured names, the function)
const BIND_NS = /(?:^|\n)\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g;
const BIND_DE = /(?:^|\n)\s*(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g;
const names = list => list.split(",").map(s => s.trim()).filter(Boolean).map(s => {
  const m = /^([\w$]+)\s*:\s*([\w$]+)$/.exec(s); return m ? { fn: m[1], local: m[2] } : { fn: s.replace(/\s*=.*$/, ""), local: s.replace(/\s*=.*$/, "") };
}).filter(x => /^[\w$]+$/.test(x.local));
const bindings = new Map();
for (const [f, s] of SRC) {
  const b = new Map();
  for (const m of s.matchAll(BIND_NS)) { const t = resolve(f, m[2]); if (t) b.set(m[1], { mod: t, fn: null }); }
  for (const m of s.matchAll(BIND_DE)) { const t = resolve(f, m[2]); if (t) for (const n of names(m[1])) b.set(n.local, { mod: t, fn: n.fn }); }
  bindings.set(f, b);
}
// ctx names: bound in the boot pieces (server.js's own statements), else anywhere
const CTX = new Map();
for (const pass of [f => /^server\/boot\/|^server\.js$/.test(f), () => true]) {
  for (const [f, b] of bindings) if (pass(f)) for (const [k, v] of b) if (!CTX.has(k)) CTX.set(k, v);
}
const requiresOf = new Map([...SRC].map(([f, s]) => [f, [...s.matchAll(/\brequire\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g)].map(m => resolve(f, m[1])).filter(Boolean)]));
// TRUST-3 item 7: shared/numbers/attach.js is where a figure's source is built once (its builders write `key: "…"`),
// so it attaches every key it builds, and a module that calls it attaches none of its own.
const ATTACH = "shared/numbers/attach.js";
const figureKeysOf = new Map([...SRC].map(([f, s]) => [f, new Set([...s.matchAll(f === ATTACH ? /\bkey:\s*["']([a-z0-9][a-z0-9-]*)["']/g : /\bsource:\s*\{\s*key:\s*["']([a-z0-9][a-z0-9-]*)["']/g)].map(m => m[1]))]));

// The registration's own text: from app.get( to its closing paren, past strings,
// template literals and comments (a rough scanner; a miss only widens a row).
function callEnd(s, from) {
  let depth = 0, i = s.indexOf("(", from);
  for (; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (c === "/" && n === "/") { i = s.indexOf("\n", i); if (i < 0) return s.length; continue; }
    if (c === "/" && n === "*") { i = s.indexOf("*/", i + 2); if (i < 0) return s.length; i++; continue; }
    if (c === '"' || c === "'" || c === "`") { const q = c; for (i++; i < s.length && s[i] !== q; i++) if (s[i] === "\\") i++; continue; }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i + 1;
  }
  return s.length;
}

// ── the routes ──────────────────────────────────────────────────────────────
const REG = /\b(?:app|r|router|routers\.\w+)\.(get|post|put|patch|delete)\(\s*["'`](\/[^"'`]*)["'`]/g;
const ctxOf = s => new Set([...s.matchAll(/(?:const|let)\s*\{([^}]*)\}\s*=\s*ctx\s*;/g)].flatMap(m => names(m[1]).map(n => n.local)));
const routes = [];
for (const [f, s] of SRC) {
  if (/^server\/db\//.test(f)) continue;
  const regs = [...s.matchAll(REG)];
  const ctxNames = ctxOf(s);
  regs.forEach((m, i) => {
    const body = s.slice(m.index, Math.min(callEnd(s, m.index), regs[i + 1] ? regs[i + 1].index : s.length));
    const reach = new Map();   // module → Set(fn)
    const add = (mod, fn) => { if (!mod || INFRA.test(mod) || mod === f) return; if (!reach.has(mod)) reach.set(mod, new Set()); if (fn) reach.get(mod).add(fn); };
    for (const r of body.matchAll(/\brequire\(\s*["'](\.\.?\/[^"']+)["']\s*\)(?:\.([\w$]+))?/g)) add(resolve(f, r[1]), r[2]);
    const words = (body, own, ctxNames) => { for (const w of new Set(body.match(/\b[A-Za-z_$][\w$]*\b/g) || [])) {
      const b = own.get(w) || (ctxNames.has(w) ? CTX.get(w) : null);
      if (!b) continue;
      if (b.fn) add(b.mod, b.fn);
      else {
        const calls = [...body.matchAll(new RegExp("\\b" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\.([\\w$]+)\\s*\\(", "g"))].map(x => x[1]);
        if (!calls.length) add(b.mod, null); else for (const c of calls) add(b.mod, c);
      }
    } };
    words(body, bindings.get(f), ctxNames);
    // SPLIT-7: a handler's event families live in their own files (readSource.js readInPlace): the route reaches what they do
    for (const p of body.matchAll(/\/\/ SPLIT-7: read in place from (\S+)/g)) {
      const t = SRC.get(p[1]), line = body.slice(0, p.index).split("\n").pop(), fn = /await (\w+)\(/.exec(line)[1];
      const a = t.indexOf(`\nasync function ${fn}(`), part = t.slice(a, t.indexOf("\n}\n", a));
      for (const r of part.matchAll(/\brequire\(\s*["'](\.\.?\/[^"']+)["']\s*\)(?:\.([\w$]+))?/g)) add(resolve(p[1], r[1]), r[2]);
      words(part, bindings.get(p[1]), ctxOf(t));
    }
    const math = new Set();
    for (const mod of reach.keys()) for (const d of requiresOf.get(mod) || []) if (isMath(d) && !reach.has(d)) math.add(d);
    routes.push({ method: m[1].toUpperCase(), path: m[2], file: f, domain: domainOf(f), reach, math });
  });
}
routes.sort((a, b) => a.domain.localeCompare(b.domain) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method) || a.file.localeCompare(b.file));

// ── the screens ─────────────────────────────────────────────────────────────
const routeRe = routes.map(r => ({ r, re: new RegExp("^" + r.path.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\/:[^/]+\?/g, "(?:/[^/]+)?").replace(/:[^/]+/g, "[^/]+").replace(/\*/g, ".*") + "$") }));
const screens = [];
for (const f of SCREENS) {
  const s = read(f);
  const paths = new Set();
  for (const m of s.matchAll(/\bapi(?:Fetch|WriteQuiet|WriteFile)\(\s*(["'`])(\/[^"'`]*)\1/g)) {
    const p = m[2].replace(/\$\{[^}]*\}/g, "X").replace(/\?.*$/, "").replace(/\/+$/, "") || "/";
    paths.add(p);
  }
  const hit = new Map();
  for (const p of paths) for (const { r, re } of routeRe) if (re.test(p)) { hit.set(r.method + " " + r.path, r); }
  if (hit.size) screens.push({ file: f, routes: [...hit.values()] });
}
// Two sources: one screen, one figure key, two modules that attach it
const two = [];
for (const sc of screens) {
  const byKey = new Map();
  for (const r of sc.routes) for (const mod of [r.file, ...r.reach.keys()]) for (const k of figureKeysOf.get(mod) || []) {
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k).add(mod);
  }
  for (const [k, mods] of byKey) if (mods.size > 1) two.push({ screen: sc.file, key: k, mods: [...mods].sort() });
}
two.sort((a, b) => a.screen.localeCompare(b.screen) || a.key.localeCompare(b.key));

// ── the page ────────────────────────────────────────────────────────────────
const cell = s => String(s).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
const reachText = r => [...r.reach.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([m, fns]) => "`" + m + "`" + (fns.size ? " " + [...fns].sort().map(x => x + "()").join(", ") : "")).join("<br>")
  + (r.math.size ? (r.reach.size ? "<br>" : "") + "→ " + [...r.math].sort().map(m => "`" + m + "`").join(", ") : "");
const out = [];
out.push("# The route map (HOUSE-1)", "",
  "Generated by `node scripts/ci/route-map.js` from the source when it is read, never committed (PIPE-2).",
  "For each API route: the file that registers it and the",
  "modules its handler reaches, with the functions it calls on each; `→` names the homes of numbers",
  "(`shared/numbers/`, the figure sources) those modules read. Then every screen and the routes it calls.",
  "Plumbing (the pool, sign-in, middleware, boot wiring) is left out.", "",
  `${routes.length} routes · ${screens.length} screens · ${two.length} Two sources rows`, "",
  "## Two sources", "",
  "A screen that reaches the same figure source key through more than one module. A ratchet since TRUST-3:",
  "`docs/architecture/baseline/two-sources.json` holds the rows allowed, CI fails a row not on it, and the list only",
  "shrinks. A figure's source is built once, in `shared/numbers/attach.js`.", "");
if (two.length) { out.push("| Screen | Figure source | Modules that attach it |", "|---|---|---|"); for (const t of two) out.push(`| \`${t.screen}\` | \`${t.key}\` | ${t.mods.map(m => "`" + m + "`").join("<br>")} |`); }
else out.push("None.");
out.push("");
let dom = null;
for (const r of routes) {
  if (r.domain !== dom) { dom = r.domain; out.push("", `## ${dom}`, "", "| Route | Registered in | Computed by |", "|---|---|---|"); }
  out.push(`| \`${r.method} ${cell(r.path)}\` | \`${r.file}\` | ${reachText(r) || "the handler itself"} |`);
}
out.push("", "## Screens", "", "| Screen | Routes it calls |", "|---|---|");
for (const sc of screens.sort((a, b) => a.file.localeCompare(b.file))) out.push(`| \`${sc.file}\` | ${sc.routes.map(r => "`" + r.method + " " + cell(r.path) + "`").sort().join(", ")} |`);
const text = out.join("\n") + "\n";

// TRUST-3 item 7 · THE TWO SOURCES RATCHET (Jonathan, 30 Nov). The baseline is the rows allowed; its count only
// goes down. A row not on it (a screen that now reaches a figure through a second module) fails CI, and so does a
// baseline that still lists a row that is gone, so the next build writes the lower count down.
const BASELINE = "docs/architecture/baseline/two-sources.json";
const rowId = t => `${t.screen} · ${t.key} · ${t.mods.join(" + ")}`;
function twoSourcesRatchet(rows, allowed) {
  const ids = rows.map(rowId), allow = new Set(allowed);
  const added = ids.filter(x => !allow.has(x)), gone = allowed.filter(x => !ids.includes(x));
  return { added, gone, ok: !added.length && !gone.length };
}
if (process.argv.includes("--ratchet-only") || process.argv.includes("--check")) {
  const allowed = fs.existsSync(path.join(ROOT, BASELINE)) ? JSON.parse(read(BASELINE)).rows || [] : null;
  if (!allowed) { console.error(`route-map: ${BASELINE} is missing.`); process.exit(1); }
  const r = twoSourcesRatchet(two, allowed);
  if (r.added.length) {
    console.error(`route-map: ${r.added.length} new Two sources ${r.added.length === 1 ? "row" : "rows"} (the baseline allows ${allowed.length}). A screen reaches one figure through two modules; build its source once in shared/numbers/attach.js:`);
    for (const x of r.added) console.error("  + " + x);
    process.exit(1);
  }
  if (r.gone.length) {
    console.error(`route-map: the Two sources list went down by ${r.gone.length}. Take ${r.gone.length === 1 ? "it" : "them"} off ${BASELINE}, so the count stays down:`);
    for (const x of r.gone) console.error("  - " + x);
    process.exit(1);
  }
  if (process.argv.includes("--ratchet-only")) { console.log(`route-map: Two sources ${two.length}, at the baseline (${allowed.length})`); process.exit(0); }
}
const COMMITTED = ["docs/architecture/route-map.md", OUT].filter(f => files.includes(f));
if (process.argv.includes("--print")) process.stdout.write(text);
else if (process.argv.includes("--check")) {
  if (COMMITTED.length) { console.error(`route-map: ${COMMITTED.join(", ")} is committed. It is generated when it is read (PIPE-2); git rm it.`); process.exit(1); }
  if (!routes.length || !screens.length) { console.error(`route-map: found ${routes.length} routes and ${screens.length} screens, so the map reads nothing. Has a folder it reads moved?`); process.exit(1); }
  console.log(`route-map: whole (${routes.length} routes, ${screens.length} screens, ${two.length} Two sources rows)`);
} else {
  fs.mkdirSync(path.dirname(path.join(ROOT, OUT)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, OUT), text);
  console.log(`route-map: wrote ${OUT} (${routes.length} routes, ${screens.length} screens, ${two.length} Two sources rows)`);
}
