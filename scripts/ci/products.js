#!/usr/bin/env node
// scripts/ci/products.js · PRODUCTS-1. WHICH PRODUCT IS THIS FILE, AND WHAT DOES IT READ OF ANOTHER'S?
//
// docs/architecture/products.json assigns every module and every table to one of six products (or to
// the marketing site, which is not a product). This reads it, and the source, never a server:
//
//   node scripts/ci/products.js              write docs/architecture/products.md
//                                            (and, LANES-1, every test's product into products.json "suites")
//   node scripts/ci/products.js --check      fail (exit 1) if a module or a table has no product, if the
//                                            map names one that is gone, or if products.md is stale
//   node scripts/ci/products.js --list [f]   every crossing (in file f), with its line
//
// The ratchet is arch-check's `cross-product`, which counts what crossings() finds. A crossing is:
//   an import    a module requires or imports a file of another product. A product may import Core
//                (its functions are how products read each other), and Core may not import a product.
//                The files in `wiring` only mount what others wrote, so their imports don't count.
//   a table      SQL in one product names another product's table, Core's included: a product reads a
//                person through Core's functions, not Core's tables. server/db/ (the DDL, the boot
//                seed) is the schema's home and is not counted.
// It matches text. It does not see a table name built at run time, a function handed over in `ctx`
// or `deps`, or a screen calling another product's route.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const P = path.posix;

const MAP = "docs/architecture/products.json";
const OUT = "docs/architecture/products.md";
const PRODUCTS = ["core", "money", "outreach", "programs", "imports", "atlas"];
const SITE = "site";
const isModule = f => /^(server|routes|shared|middleware|client\/src)\//.test(f) || /^(server|db|worker)\.js$/.test(f);
const isCode = f => /\.(js|jsx|mjs|cjs)$/.test(f);
const isSchemaHome = f => f.startsWith("server/db/") || f === "db.js";

function loadMap(root) {
  const p = path.join(root, MAP);
  if (!fs.existsSync(p)) return null;
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  const exact = new Map(), twice = [];
  for (const [prod, list] of Object.entries(j.files)) for (const f of list) { if (exact.has(f)) twice.push(f); exact.set(f, prod); }
  const tables = new Map();
  for (const [prod, list] of Object.entries(j.tables)) for (const t of list) { if (tables.has(t)) twice.push(t); tables.set(t, prod); }
  const folders = Object.entries(j.folders).sort((a, b) => b[0].length - a[0].length);   // the deepest folder wins
  const productOf = f => exact.get(f) || (folders.find(([d]) => f.startsWith(d)) || [])[1] || null;
  // LANES-1: every test's product (scripts/ci/suite-products.js writes "suites"), by its path.
  const suites = new Map();
  for (const [prod, list] of Object.entries(j.suites || {})) for (const t of list) { if (suites.has(t)) twice.push(t); suites.set(t, prod); }
  const suiteOf = f => suites.get(f.replace(/^tests\//, "")) || null;
  return { ...j, raw: j, exact, tableOf: tables, twice, folderList: folders, productOf, suiteNames: suites, suiteOf };
}

// Comment lines out, positions kept, so a line number is still the file's.
const code = s => s.split("\n").map(l => (/^\s*(\/\/|\*|\/\*|\{\s*\/\*)/.test(l) ? "" : l.replace(/(^|\s)\/\/\s.*$/, "$1"))).join("\n");
const IMPORT = /(?:\brequire\(\s*|\bimport\(\s*|\bfrom\s+|\bimport\s+)["'](\.\.?\/[^"']+)["']/g;
function resolve(set, from, spec) {
  const base = P.normalize(P.join(P.dirname(from), spec.replace(/\?.*$/, "")));
  for (const e of ["", ".js", ".jsx", ".cjs", ".mjs", ".json", "/index.js"]) if (set.has(base + e)) return base + e;
  return null;
}
// FROM, JOIN, INTO, UPDATE, USING or ONLY, then a table; and the rest of a comma list (FROM donors d, gifts g).
const SQL = /\b(?:FROM|JOIN|INTO|UPDATE|USING|TABLE)\s+(?:ONLY\s+)?([a-z_][a-z0-9_]*)((?:\s+(?:AS\s+)?[a-z_][a-z0-9_]*)?(?:\s*,\s*[a-z_][a-z0-9_]*(?:\s+(?:AS\s+)?[a-z_][a-z0-9_]*)?)*)/g;

// Every crossing: { file, line, from, to, kind: "imports" | "table", target }. `target` is the file or the table.
function crossings(files, read, map) {
  const set = new Set(files), out = [], wiring = map.wiring || {};
  for (const f of files) {
    if (!isModule(f) || !isCode(f)) continue;
    const from = map.productOf(f);
    if (!from || from === SITE) continue;
    const s = code(read(f));
    const lineAt = i => s.slice(0, i).split("\n").length;
    if (!wiring[f] && !isSchemaHome(f)) for (const m of s.matchAll(IMPORT)) {
      const t = resolve(set, f, m[1]);
      const to = t && isModule(t) && map.productOf(t);
      if (to && to !== from && to !== "core" && to !== SITE) out.push({ file: f, line: lineAt(m.index), from, to, kind: "imports", target: t });
    }
    if (isSchemaHome(f) || f.startsWith("client/")) continue;
    for (const m of s.matchAll(SQL)) {
      const names = [m[1], ...m[2].split(",").slice(1).map(x => x.trim().split(/\s+/)[0])];
      for (const t of names) {
        const to = map.tableOf.get(t);
        if (to && to !== from) out.push({ file: f, line: lineAt(m.index), from, to, kind: "table", target: t });
      }
    }
  }
  return out;
}
// The ratchet's keys: "<file> > <product>" for imports, "<file> > <table>" for SQL. A table keeps its key when a
// module moves folder within its product, and so does an import when the file it reads moves.
function counts(files, read, map) {
  const n = {};
  for (const c of crossings(files, read, map)) { const k = `${c.file} > ${c.kind === "imports" ? `${c.to} modules` : c.target}`; n[k] = (n[k] || 0) + 1; }
  return n;
}

// What the map gets wrong: a module or a table with no product, or one the map names that is gone.
function problems(files, read, map) {
  const set = new Set(files), bad = [], ok = new Set([...PRODUCTS, SITE]);
  for (const f of files.filter(isModule)) if (!map.productOf(f)) bad.push(`${f} has no product. Add it to the product it belongs to under "files" in ${MAP}`);
  for (const p of [...Object.keys(map.files), ...Object.keys(map.tables), ...Object.values(map.folders)]) if (!ok.has(p)) bad.push(`"${p}" is not a product`);
  for (const x of map.twice) bad.push(`${x} is in two products; keep one`);
  for (const f of [...map.exact.keys(), ...Object.keys(map.wiring), ...Object.keys(map.movesTo)]) if (!set.has(f)) bad.push(`${f} is in ${MAP} but not in the tree; take it out`);
  for (const [d] of map.folderList) if (!files.some(f => f.startsWith(d))) bad.push(`${d} is in ${MAP} but holds nothing; take it out`);
  const made = new Set();
  for (const f of files) if (isCode(f) && isModule(f) && !f.startsWith("client/")) for (const m of code(read(f)).matchAll(/\bCREATE TABLE (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)\s*\(/g)) made.add(m[1]);
  for (const t of made) if (!map.tableOf.has(t)) bad.push(`the table ${t} has no product. Add it under "tables" in ${MAP}`);
  for (const t of map.tableOf.keys()) if (!made.has(t)) bad.push(`the table ${t} is in ${MAP} but nothing creates it; take it out`);
  // every table another product names has its replacement written down
  const named = new Set(map.becomes.flatMap(b => b.tables));
  for (const t of named) if (!map.tableOf.has(t)) bad.push(`"becomes" names ${t}, which is not a table in ${MAP}`);
  for (const c of crossings(files, read, map)) if (c.kind === "table" && !named.has(c.target)) bad.push(`${c.target} is read across products with nothing under "becomes" in ${MAP}; say which signal or Core function replaces the read`);
  // LANES-1: every tab the app has names its product, so a product lane knows which screens to walk
  const REG = "client/src/lib/tabRegistry.js";
  if (set.has(REG)) for (const m of (/const TABS\s*=\s*\[([\s\S]*?)\n\];/.exec(read(REG)) || ["", ""])[1].matchAll(/^\s*\{\s*id\s*:\s*"([^"]+)"/gm))
    if (!ok.has((map.screens || {})[m[1]])) bad.push(`the tab ${m[1]} has no product. Add it under "screens" in ${MAP}`);
  // SIGNALS-1: the signals this map lists are the ones Core takes, from the same products
  const KIND = "server/core/signalKinds.js";
  if (set.has(KIND)) {
    const taken = new Map([...read(KIND).matchAll(/^\s*"([a-z]+\.[a-z_]+)"\s*:\s*\{\s*from:\s*"([a-z]+)"/gm)].map(m => [m[1], m[2]]));
    const listed = new Map((map.signals || []).map(s => [s.kind, s.from]));
    for (const [k, from] of listed) if (taken.get(k) !== from) bad.push(`the signal ${k} (${from}) is in ${MAP} but ${taken.has(k) ? `${KIND} says ${taken.get(k)}` : `not in ${KIND}`}`);
    for (const k of taken.keys()) if (!listed.has(k)) bad.push(`the signal ${k} is in ${KIND} but not under "signals" in ${MAP}`);
  }
  return [...new Set(bad)];
}

module.exports = { MAP, OUT, PRODUCTS, SITE, isModule, loadMap, crossings, counts, problems };

if (require.main === module) {
  const ROOT = path.join(__dirname, "..", "..");
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, maxBuffer: 64 << 20 }).toString().split("\0").filter(f => f && fs.existsSync(path.join(ROOT, f)));
  const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
  const map = loadMap(ROOT);
  if (!map) { console.error(`products: ${MAP} is missing.`); process.exit(1); }
  const at = process.argv.indexOf("--list");
  if (at > 0) {
    const only = process.argv[at + 1], rows = crossings(files, read, map).filter(c => !only || c.file === only);
    for (const c of rows) console.log(`${c.file}:${c.line}  ${c.from} ${c.kind === "imports" ? "imports" : "names the table"} ${c.target} (${c.to})`);
    console.log(`${rows.length} crossing(s)`);
    process.exit(0);
  }
  const bad = problems(files, read, map);
  if (bad.length) { console.error(`products: ${bad.length} thing(s) to fix in the map:`); for (const b of bad) console.error("  " + b); process.exit(1); }
  // LANES-1 · the tests' products, worked out from the source. A test with no product, or a stale copy, fails.
  const sp = require("./suite-products").table(files, read, map);
  const want = JSON.stringify({ ...map.raw, ...sp }, null, 2) + "\n";
  if (process.argv.includes("--check")) {
    for (const f of sp.tests) if (!map.suiteOf(f)) bad.push(`${f} has no product`);
    if (!bad.length && read(MAP) !== want) bad.push(`"suites" in ${MAP} is stale`);
    if (bad.length) { console.error("products: " + bad.slice(0, 20).join("\n  ") + `\nRun: node scripts/ci/products.js, and commit the result.`); process.exit(1); }
  } else fs.writeFileSync(path.join(ROOT, MAP), want);
  const text = require("./products-page")(files, crossings(files, read, map), map);
  if (process.argv.includes("--check")) {
    const have = fs.existsSync(path.join(ROOT, OUT)) ? read(OUT) : "";
    if (have !== text) { console.error(`products: ${OUT} is stale. Run: node scripts/ci/products.js, and commit the result.`); process.exit(1); }
    console.log(`products: fresh (${files.filter(isModule).length} modules, ${map.tableOf.size} tables)`);
  } else { fs.writeFileSync(path.join(ROOT, OUT), text); console.log(`products: wrote ${OUT}`); }
}
