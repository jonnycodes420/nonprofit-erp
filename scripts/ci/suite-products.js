// scripts/ci/suite-products.js · LANES-1. WHICH PRODUCT DOES EACH TEST BELONG TO?
//
// Every file under tests/ gets a product, or `core`, or `all`, worked out from what it reads and never
// hand-sorted. `node scripts/ci/products.js` writes the answer into docs/architecture/products.json
// ("suites"), and `--check` (the guards job) fails when a suite has no product or the copy is stale.
//
// What a test touches, each turned into a product by the same map the modules use:
//   imports   the app modules it requires (through its own tests/ helpers)
//   pins      the app files it names by path
//   routes    the API paths it calls, each owned by the product of the file that registers it
//   screens   the /app/<tab> addresses it opens ("screens" in products.json)
// No product but Core: `core`. One: that product (every product stands on Core). Two or more: `all`.
// A test that requires server/auth/ guards every product's door, so it is `all`.
// A test that reads the whole tree, or that reads nothing it can be placed by, is `all`: no product lane may
// count on it being someone else's. tests/lib, helpers.js and the runners are shared, so `all`.
"use strict";
const fs = require("fs");
const path = require("path");
const P = path.posix;

const FORCED = ["smoke-walk", "tenant-matrix", "tenant-isolation", "core-contract"];   // every product stands on these
const ROUTE = /\b(?:app|router|r|api)\.(?:get|post|put|patch|delete|all)\(\s*["'`](\/[^"'`]*)["'`]/g;
const REQ = /require\(\s*["'`](\.{1,2}\/[^"'`]+)["'`]\s*\)/g;
const REQ_JOIN = /(?:require\(\s*)?path\.(?:join|resolve)\(\s*(?:__dirname|ROOT|root)\s*,([^()]*)\)/g;
const PIN = /["'`(\s/]((?:server|routes|shared|middleware|client\/src)\/[A-Za-z0-9_./-]+\.(?:jsx?|cjs|mjs|json))/g;
const TREE = /ls-files|walk\(\s*["'`]?(?:client|server|ROOT)|readdirSync\([^)]*(?:client|server|routes|shared)/;
const SPA = /\/app\/([a-z0-9-]+)/g;
const noComments = s => s.split("\n").filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

function build(files, read, map) {
  const set = new Set(files), tests = files.filter(f => f.startsWith("tests/") && /\.(js|jsx|sh|cjs|mjs)$/.test(f) && !f.includes("/fixtures/"));
  // path → product. The first two segments are the key; a first segment owned by one product answers for all of it.
  const routes = new Map();
  for (const f of files) {
    if (!/^(server\.js$|routes\/|server\/)/.test(f) || !f.endsWith(".js")) continue;
    const prod = map.productOf(f);
    if (!prod) continue;
    for (const m of read(f).matchAll(ROUTE)) {
      const segs = m[1].split("?")[0].split("/").filter(Boolean).map(s => (/^:|\*/.test(s) ? ":" : s));
      for (let n = 1; n <= segs.length; n++) { const k = "/" + segs.slice(0, n).join("/"); if (!routes.has(k)) routes.set(k, new Set()); routes.get(k).add(prod); }
    }
  }
  const routeProduct = p => {
    const segs = p.split(/[?#]/)[0].split("/").filter(Boolean);
    let keys = [""], best = null;
    for (const s of segs) {
      const next = [];
      for (const k of keys) { if (routes.has(`${k}/${s}`)) next.push(`${k}/${s}`); else if (routes.has(`${k}/:`)) next.push(`${k}/:`); }
      if (!next.length) break;
      keys = next; best = new Set(next.flatMap(k => [...routes.get(k)]));
    }
    return best;
  };
  const resolve = (from, spec) => { const b = P.normalize(P.join(P.dirname(from), spec)); return [b, b + ".js", b + ".jsx", b + "/index.js"].find(x => set.has(x)) || null; };
  const direct = new Map();
  const touches = f => {
    if (direct.has(f)) return direct.get(f);
    const s = noComments(read(f)), out = { products: new Set(), deps: new Set(), tree: TREE.test(s), door: false, why: new Map() };
    const add = (p, why) => { if (p) { out.products.add(p); if (!out.why.has(p)) out.why.set(p, why); } };
    const see = t => { if (!t) return; if (t.startsWith("tests/")) out.deps.add(t); else { if (t.startsWith("server/auth/")) out.door = true; add(map.productOf(t), t); } };
    for (const m of s.matchAll(REQ)) see(resolve(f, m[1]));
    for (const m of s.matchAll(REQ_JOIN)) {
      const parts = [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map(x => x[1]);
      if (parts.length) { const j = P.normalize(parts.join("/")).replace(/^(\.\.\/)+/, ""); see([j, j + ".js", `tests/${j}`, `tests/${j}.js`].find(x => set.has(x))); }
    }
    for (const m of s.matchAll(PIN)) if (set.has(m[1])) see(m[1]);
    for (const m of s.matchAll(SPA)) add((map.screens || {})[m[1]], `/app/${m[1]}`);
    for (const m of s.matchAll(/["'`](?:\$\{(?:BASE|base|API)\})?(\/[a-z][A-Za-z0-9_\-/]*(?:\$\{[^}]*\}[A-Za-z0-9_\-/]*)*)(?:[?"'`])/g)) {
      const p = m[1].replace(/\$\{[^}]*\}/g, "x"), own = routeProduct(p);
      if (own && own.size === 1) add([...own][0], p);
    }
    direct.set(f, out);
    return out;
  };
  const whole = f => {
    const seen = new Set([f]), stack = [f], products = new Set(), why = new Map(); let tree = false, door = false;
    while (stack.length) {
      const x = stack.pop(), t = touches(x);
      tree = tree || (x === f && t.tree);
      door = door || t.door;
      for (const p of t.products) { products.add(p); if (!why.has(p)) why.set(p, `${t.why.get(p)}${x === f ? "" : ` (${x})`}`); }
      for (const d of t.deps) if (!seen.has(d) && !d.endsWith("helpers.js")) { seen.add(d); stack.push(d); }
      const twin = x.replace(/\.test\.js$/, ".spec.js"); if (twin !== x && set.has(twin) && !seen.has(twin)) { seen.add(twin); stack.push(twin); }
    }
    return { products, why, tree, door };
  };
  const productOfTest = f => {
    const name = f.replace(/^tests\//, "").replace(/\.test\.js$/, "");
    if (FORCED.includes(name)) return { product: "all", why: new Map() };
    if (/^tests\/(lib\/|helpers\.js|clock\.js|[^/]+\.sh$)/.test(f)) return { product: "all", why: new Map() };
    const t = whole(f), own = [...t.products].filter(p => p !== "core");
    return { product: t.tree || t.door || !t.products.size || own.length > 1 || own[0] === "site" ? "all" : own[0] || "core", why: t.why, tree: t.tree };
  };
  return { tests, productOfTest };
}

// { suites: { <product>: [tests/ paths] }, touches: { <suite>: "money programs" } } for products.json. `touches`
// names the products an `all` suite reaches; a suite of `all` that is not in it may reach any.
function table(files, read, map) {
  const b = build(files, read, map), suites = {}, touches = {};
  for (const p of ["core", "money", "outreach", "programs", "imports", "atlas", "all"]) suites[p] = [];
  for (const f of b.tests.sort()) {
    const r = b.productOfTest(f), short = f.slice("tests/".length);
    suites[r.product].push(short);
    const t = [...r.why.keys()].filter(p => p !== "core").sort();
    if (r.product === "all" && !r.tree && t.length && /^[^/]+\.test\.js$/.test(short)) touches[short.replace(/\.test\.js$/, "")] = t.join(" ");
  }
  return Object.defineProperty({ suites, touches }, "tests", { enumerable: false, value: b.tests });
}

module.exports = { build, table };
