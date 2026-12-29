#!/usr/bin/env node
// scripts/ci/change-lane.js · FASTLANE-1. WHICH LANE DOES THIS CHANGE TAKE?
//
// One answer, from the changed paths, for a pull request, a merge-queue run and
// a push to main. docs/decisions/tests-and-ci.md ("The marketing lane") is the rule:
//
//   docs        every path is under docs/ or ends in .md: the guards run, the battery
//               does not (ARCH-1's docs-only PR, unchanged)
//   marketing   every path is docs (above) or the marketing site: client/src/marketing/**,
//               client/public/front|team|fonts/**, assets/stock/**. The guards and the
//               marketing job run; plan, shard and the battery do not
//   product:X   LANES-1: every path that is not docs belongs to ONE of Programs, Outreach or Atlas
//               (docs/architecture/products.json: its modules, its screens, its suites), and nothing
//               in the diff is a `full` trigger (below). The guards, semgrep, that product's suites,
//               core-contract, tenant-isolation and smoke-walk on that product's screens run
//               (scripts/ci/lane-suites.js)
//   full        anything else, or nothing at all, or a path list it could not read.
//               The whole battery, exactly as before
//
// LANES-1 · WHAT MAKES A PRODUCT'S OWN DIFF `full`. Core, Money and Imports paths (Money until
// MOVE-MONEY, Imports until MOVE-IMPORTS); two products; a path with no product (server.js, db.js,
// package.json, .github/, scripts/, tests/lib/, a suite that is `all`); a file named for sign-in, sessions,
// roles or scope; a file that records or takes money (recordGift, Stripe, a write to a money table) or holds
// DDL; and a changed line that is a route, its sign-in check or sets or filters by org_id, because tenant-matrix
// is what proves those and only the battery runs it. products.json decides lanes, so it is not
// docs: a diff may only add or change that one product's own entries in it.
//
// /login is NOT in the lane (client/src/pages/LoginPage.jsx signs customers in), and nor
// are shared/**, server files, workflows, package.json or a lockfile. Every doubt falls to
// `full`: a wrong `marketing` is untested code on staging, a wrong `full` is ten minutes.
//
// usage (CI):
//   node scripts/ci/change-lane.js
//        reads GITHUB_EVENT_NAME: pull_request / merge_group diff BASE_SHA...HEAD; a push
//        diffs BEFORE..HEAD. Writes class, lane and docs_only to $GITHUB_OUTPUT and one
//        line to $GITHUB_STEP_SUMMARY saying which lane and why.
//   node scripts/ci/change-lane.js --since-health <url>
//        deploy-staging: what changed between the commit staging's web serves (/health's
//        buildSha) and HEAD. Writes class and frontend_only (true for docs or marketing).
//   node scripts/ci/change-lane.js --paths <path> [<path> …]
//        classify a list and print the lane (tests/change-lane.test.js).
//
// On a push, a docs-only change still runs the battery when its tree was not already
// tested (that is what main did before), so `lane` is `full` there and `class` is `docs`;
// tree-already-passed.js reads `class`. FASTLANE-2: a marketing push is the same (its own job runs
// beside the battery). LANES-1: so is a product push, and no product-lane
// run ever vouches for it: main runs the full battery whatever lane the PR took.
"use strict";
const fs = require("fs");
const { execFileSync } = require("child_process");
const { MAP, loadMap, mapOf, trackedFiles } = require("./products");

const DOCS = [/^docs\//, /\.md$/];
const MARKETING = [/^client\/src\/marketing\//, /^client\/public\/front\//, /^client\/public\/team\//,
  /^client\/public\/fonts\//, /^assets\/stock\//];

// ── LANES-1 · the product lanes ───────────────────────────────────────────────────────
const LANE_PRODUCTS = { programs: "Programs", outreach: "Outreach", atlas: "Atlas" };
const SIGN_IN = /(^|[/._-])(auth|sessions?|roles?|permissions?|access\d*|scopes?|tenant)(?=[/._-]|$)|(?:Auth|Session|Role|Permission|Access|Scope)s?(?=[A-Z./_-]|$)/;
const TAKES_MONEY = /\brecordGift|stripe/i;
const WRITES = /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?["`]?([a-z_][a-z0-9_]*)/gi;
const DDL = /\b(?:CREATE|ALTER|DROP)\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW|SCHEMA|FUNCTION)\b/i;
const DOOR = /\brequire(?:Auth|Admin|Role|Super\w*)\b|\bcheckWriteAccess\b|\b(?:app|router|r)\.(?:get|post|put|patch|delete|all|use)\(|\borg_id\b|\borgId\s*=(?!=)|\b(?:body|query|params)\??\.\s*org_?[iI]d\b/;
const productLane = lane => (/^product:(programs|outreach|atlas)$/.exec(lane || "") || [])[1] || null;

// Every entry of products.json that two copies disagree on, as the products on each side. Null when
// anything but whose-file-is-whose changed.
function mapMoves(base, head) {
  const flat = j => {
    const out = new Map();
    for (const [d, p] of Object.entries(j.folders || {})) out.set("folder " + d, p);
    for (const [d, p] of Object.entries(j.screens || {})) out.set("screen " + d, p);
    for (const kind of ["files", "tables"]) for (const [p, list] of Object.entries(j[kind] || {})) for (const f of list) out.set(`${kind} ${f}`, p);
    return out;
  };
  const rest = j => JSON.stringify(Object.entries(j).filter(([k]) => !["folders", "screens", "touches", "files", "tables", "suites"].includes(k)));   // "suites" and "touches": a base from before PIPE-2 still has them
  if (rest(base) !== rest(head)) return null;
  return movedBetween(flat(base), flat(head));
}
function movedBetween(a, b) {
  const sides = new Set();
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) for (const p of [a.get(k), b.get(k)]) if (p) sides.add(p);
  return sides;
}
// PIPE-2 · the tests' products are worked out from the tree, not read from products.json, so a change that moves a test
// to another product (or changes which products an `all` suite reaches) is found by working them out on both sides.
function suiteMoves(base, head) {
  const flat = m => new Map([...Object.entries(m.suites).flatMap(([p, list]) => list.map(t => ["suite " + t, p])), ...Object.entries(m.touches).map(([n, t]) => ["touches " + n, "touches " + t])]);
  return movedBetween(flat(base), flat(head));
}

// ctx: { map, read(path) → the file's text on both sides ("" for one it has not got, null when neither can
// be read), changed(path) → its added and removed lines, baseMap() → products.json before this change,
// suiteMoves() → the products on each side of every test this change moves, null when the base can't be read }
function classifyProduct(list, ctx) {
  const full = why => ({ lane: "full", why });
  const of = ` (1 of ${list.length} path${list.length === 1 ? "" : "s"})`;
  const map = ctx && ctx.map;
  if (!map || !map.suites) return full(`${list[0]} has no product: ${MAP} could not be read`);
  const areas = new Set(); let product = null, mapPath = false;
  for (const p of list) {
    if (p === MAP) { mapPath = true; continue; }
    const test = p.startsWith("tests/"), own = test ? map.suiteOf(p) : map.productOf(p);
    if (!own) return full(`${p} belongs to no product${of}`);
    if (!LANE_PRODUCTS[own]) return full(`${p} is ${own === "all" ? "a test every product shares" : own[0].toUpperCase() + own.slice(1)}${of}`);
    if (product && own !== product) return full(`two products in one change: ${LANE_PRODUCTS[product]} and ${LANE_PRODUCTS[own]} (${p})`);
    product = own;
    if (SIGN_IN.test(p)) return full(`${p} is named for sign-in, roles or scope${of}`);
    if (!test) {
      const text = ctx.read(p);
      if (text == null) return full(`${p} could not be read`);
      if (TAKES_MONEY.test(text)) return full(`${p} records or takes money${of}`);
      for (const m of text.matchAll(WRITES)) { const t = m[1].toLowerCase(); if (map.tableOf.get(t) === "money" || /^gifts?(_|$)/.test(t)) return full(`${p} writes the money table ${t}${of}`); }
      if (DDL.test(text)) return full(`${p} holds table definitions${of}`);
      if (!p.startsWith("client/")) { const l = ctx.changed(p).find(x => DOOR.test(x)); if (l !== undefined) return full(`${p} changes a route, a sign-in check or an org scope ("${l.trim().slice(0, 60)}")${of}`); }
    }
    areas.add(test ? "tests" : ((map.folderList.find(([d]) => p.startsWith(d) && !map.exact.has(p)) || [p.replace(/\.[a-z]+$/, "")])[0]).replace(/\/$/, "").split("/").pop());
  }
  if (mapPath) {
    const base = ctx.baseMap(), moves = base && mapMoves(base, map.raw);
    if (!product || !moves || [...moves].some(m => m !== product)) return full(`${MAP} decides which tests run, and this changes more than one product's own entries`);
  }
  const tests = ctx.suiteMoves();
  if (!tests || [...tests].some(m => m !== product)) return full(tests ? `this change moves a test between products (${[...tests].join(", ")})` : "which tests this change moves could not be worked out");
  const n = list.length;
  return { lane: `product:${product}`, why: `${n === 1 ? "the 1 path is" : `all ${n} paths are`} ${LANE_PRODUCTS[product]} (${[...areas].slice(0, 5).join(", ")})` };
}

// classify(paths, ctx) → { lane, why }. The one rule.
function classify(paths, ctx) {
  const list = (paths || []).map(p => String(p).trim()).filter(Boolean);
  if (!list.length) return { lane: "full", why: "no changed paths could be read, so the whole battery runs" };
  const isDocs = p => p !== MAP && DOCS.some(r => r.test(p));
  const isMarketing = p => MARKETING.some(r => r.test(p));
  const other = list.filter(p => !isDocs(p) && !isMarketing(p));
  if (other.length) {
    // A marketing path beside another product's is two lanes in one change.
    // (Unless the only other path is products.json, saying a site file is the site's.)
    if (list.some(isMarketing) && other.length === 1 && other[0] === MAP) {
      const c = ctx || diskCtx(), base = c.baseMap(), moves = base && c.map && mapMoves(base, c.map.raw);
      if (moves && [...moves].every(m => m === "site")) return { lane: "marketing", why: `all ${list.length} changed paths are the marketing site or docs` };
    }
    if (list.some(isMarketing)) return { lane: "full", why: `${other[0]} is outside the marketing site${list.length > 1 ? ` (1 of ${list.length} paths)` : ""}` };
    return classifyProduct(other, ctx || diskCtx());
  }
  if (list.every(isDocs)) return { lane: "docs", why: `all ${list.length} changed path${list.length === 1 ? " is" : "s are"} docs` };
  return { lane: "marketing", why: `all ${list.length} changed path${list.length === 1 ? " is" : "s are"} the marketing site or docs` };
}

// Does a run that passed in lane `tested` vouch for a change of class `change`?
// The battery covers everything; the marketing lane covers marketing and docs; a product lane covers
// its own product and docs; docs covers docs. A class it does not know is `full`.
const KNOWN = lane => ["docs", "marketing", "full"].includes(lane) || !!productLane(lane);
const covers = (tested, change) => tested === "full" || (KNOWN(tested) && KNOWN(change) && change !== "full" && (change === "docs" || change === tested));

// ── CI ───────────────────────────────────────────────────────────────────────────────
const isSha = v => typeof v === "string" && /^[0-9a-f]{40}$/.test(v);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const say = line => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n"); };

// Every path that differs, both sides of a rename (--no-renames: a server file moved
// into client/src/marketing/ shows as its deletion too, and that is `full`).
function changedPaths(range) {
  return git("diff", "--name-only", "--no-renames", range).split("\n").filter(Boolean);
}
// What classifyProduct reads, from files on disk (--paths) and from git (CI).
function diskCtx() {
  const root = require("path").join(__dirname, "..", "..");
  return { map: loadMap(root), read: p => { try { return fs.readFileSync(require("path").join(root, p), "utf8"); } catch { return null; } }, changed: () => [], baseMap: () => null, suiteMoves: () => new Set() };
}
function gitCtx(base) {
  const show = (rev, p) => { try { return execFileSync("git", ["show", `${rev}:${p}`], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
  const map = loadMap(process.cwd());
  return {
    map,
    read: p => { const a = show(base, p), b = show("HEAD", p); return a == null && b == null ? null : `${a || ""}\n${b || ""}`; },
    changed: p => git("diff", "--no-renames", "-U0", base, "HEAD", "--", p).split("\n").filter(l => /^[+-](?![+-]{2} )/.test(l)).map(l => l.slice(1)),
    baseMap: () => { const t = show(base, MAP); try { return t && JSON.parse(t); } catch { return null; } },
    suiteMoves: () => {
      try {
        const root = process.cwd(), was = new Map();   // the base's text of every path that differs (null: it wasn't there)
        for (const p of changedPaths(`${base}..HEAD`)) was.set(p, show(base, p));
        const files = [...new Set([...trackedFiles(root).filter(f => !was.has(f)), ...[...was].filter(([, t]) => t != null).map(([f]) => f)])];
        const read = f => (was.has(f) ? was.get(f) : fs.readFileSync(require("path").join(root, f), "utf8"));
        return suiteMoves(mapOf(JSON.parse(read(MAP)), () => [files, read]), map);
      } catch { return null; }
    },
  };
}
const reachable = sha => { try { git("cat-file", "-e", `${sha}^{commit}`); return true; } catch { return false; } };
const ancestor = (a, b) => { try { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { stdio: "ignore" }); return true; } catch { return false; } };

function fromEvent() {
  const ev = process.env.GITHUB_EVENT_NAME || "";
  let paths = null, cannot = null, from = null;
  if (ev === "pull_request" || ev === "merge_group") {
    const base = process.env.BASE_SHA;
    if (!isSha(base) || !reachable(base)) cannot = `the base commit ${base ? String(base).slice(0, 12) : "(none)"} is not here`;
    else { paths = changedPaths(`${base}...HEAD`); from = git("merge-base", base, "HEAD"); }
  } else if (ev === "push") {
    const before = process.env.BEFORE;
    if (!isSha(before) || /^0+$/.test(before) || !reachable(before) || !ancestor(before, "HEAD")) cannot = "this push's previous commit is not an ancestor here";
    else { paths = changedPaths(`${before}..HEAD`); from = before; }
  } else cannot = `event ${ev || "(none)"} is not a pull request, a queue run or a push`;
  const c = cannot ? { lane: "full", why: `${cannot}, so the whole battery runs` } : classify(paths, gitCtx(from));
  // Every push takes the full lane. What makes a docs or marketing push quick is the tree check trusting its PR's run,
  // which it does only when the commit under it passed; when it trusts nothing, the battery is what must run (FASTLANE-2).
  // LANES-1: it never trusts a product lane's run.
  const product = productLane(c.lane);
  const lane = ev === "push" ? "full" : c.lane;
  out("class", c.lane); out("lane", lane); out("product", productLane(lane) || ""); out("base", from || "");
  out("docs_only", lane === "docs" ? "true" : "false");
  const word = { docs: "Docs-only: the battery is skipped; the guards still run.",
    marketing: "Marketing lane: the guards and the marketing job run; the battery is skipped.",
    full: "Full battery." }[lane] || `Product lane \`${lane}\`: the guards, ${LANE_PRODUCTS[product]}'s suites, core-contract, tenant-isolation and smoke-walk on ${LANE_PRODUCTS[product]}'s screens run; main runs the whole battery after the merge.`;
  say(`${word} ${c.why[0].toUpperCase()}${c.why.slice(1)}.${product && ev === "push" ? " (Main always runs the full battery, whatever lane the PR took.)" : lane !== c.lane ? " (A push to main runs the battery for docs or the marketing site when the tree check finds no run it can trust for this tree.)" : ""}`);
}

async function sinceHealth(url) {
  let live = null, cannot = null;
  try { live = (await (await fetch(url, { signal: AbortSignal.timeout(10000) })).json()).buildSha || null; }
  catch (e) { cannot = `staging's /health did not answer (${String(e.message).slice(0, 80)})`; }
  if (!cannot && !isSha(live)) cannot = "staging's /health named no commit";
  if (!cannot && !reachable(live)) cannot = `staging's commit ${live.slice(0, 7)} is not in this checkout`;
  if (!cannot && !ancestor(live, "HEAD")) cannot = `staging's commit ${live.slice(0, 7)} is not behind this one`;
  const c = cannot ? { lane: "full", why: cannot } : live === git("rev-parse", "HEAD") ? { lane: "docs", why: "staging's web already serves this commit" } : classify(changedPaths(`${live}..HEAD`), gitCtx(live));
  const frontend = c.lane === "docs" || c.lane === "marketing";   // LANES-1: a product change has a backend
  out("class", c.lane);
  out("frontend_only", frontend ? "true" : "false");
  say(!frontend ? `Since staging's web: a ${c.lane} change (${c.why}).`
    : `Since staging's web (${live.slice(0, 7)}): only the marketing site or docs changed (${c.why}).`);
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--paths") { const c = classify(argv.slice(1)); console.log(c.lane); console.error(c.why); }
  else if (argv[0] === "--since-health") sinceHealth(argv[1]).catch(e => { console.error(`change-lane: ${e.message}`); out("class", "full"); out("frontend_only", "false"); });
  else {
    try { fromEvent(); }
    catch (e) { out("class", "full"); out("lane", "full"); out("docs_only", "false"); out("product", ""); say(`Full battery: the lane check itself failed (${String(e.message).split("\n")[0]}).`); }
  }
}

module.exports = { classify, covers, productLane, mapMoves, LANE_PRODUCTS, DOCS, MARKETING };
