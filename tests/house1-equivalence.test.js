// tests/house1-equivalence.test.js · HOUSE-1 item 5. A MOVE CHANGES WHERE CODE
// LIVES, NEVER WHAT IT ANSWERS.
//
// Guards money and donor data: it proves that no figure moved when a module
// did. HOUSE-1 moves the root's modules into server/<domain>/ and splits
// figureSources.js, and each of those PRs must leave every answer as it was.
//
// One org is built from the real-shaped files (tests/real-shaped.test.js's
// gift history, dinner and contacts files, fake names) through the running
// server ($BASE). Then the SAME database is read three times, each by a tree
// booted in its own process with background work and the stored answers off
// (tests/lib/equivalenceSnap.js), so each tree computes every answer itself:
//   H0  this tree, a warm-up that takes the writes a first read still makes;
//   H1  this tree: every GET route it can fill from the org's rows, every
//       figure source an answer named ({ key, params }), every source in the
//       registry with its spec's parameters; the list becomes the plan
//   B   the base tree (main, or EQUIV_BASE), the same plan
//   H2  this tree again, the same plan
// A field is VOLATILE when H1 and H2 disagree on it (a timestamp, a random id,
// an order the database does not fix); those are listed, not compared. Every
// other field must be byte for byte the same in B: a status, a header-free
// body, a figure's value and its rows. Then the truth check (assertSurfacesAgree)
// runs on the org through this tree.
//
// WHEN IT RUNS: on a move-only build, a branch named split-* (the convention
// route-diff.js --strict already reads), or with EQUIV_STRICT=1. Any other
// build changes answers on purpose, so it skips with one line saying so.
//
// HOW IT GOES RED: change one figure's arithmetic in this tree (the plant in
// docs/history/HOUSE-1.md: money.js's cents rounding) and the diff names the
// figure and the field.
//
// Standard scratch stack (tests/README.md). Sends nothing.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const bcrypt = require("bcryptjs");
const { execFileSync, spawn } = require("child_process");
const { ok, summary, login, api, q, closeDb, mailTypesOn, drainQueue } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const XLSX = require(path.join(ROOT, "client", "node_modules", "xlsx"));
const FX = path.join(__dirname, "fixtures", "import", "real-shaped");
// the three files, with the answers real-shaped.test.js gives the dinner file's questions
const FILES = [["jp-gift-history-287.xlsx"], ["jp-dinner-gifts-106.xlsx", { eventName: "Finding Joy Dinner", eventDate: "2026-10-22", useEventDate: false, pledgeDue: "event" }], ["jp-contacts-656.xlsx"]];
// LISTED volatile: the audit trail. An export is a GET that the audit write records
// (FIX-11), so every pass adds rows to it; a screen that lists the trail reads
// three different trails. Nothing else is left out by name.
// The same for the sessions each pass's own sign-in opens (the full export lists
// them), and for /perf/: a process's pool and timing peaks, not an answer.
// /health's pool block reads the same counters (heldMs is connection time).
const LISTED = /^\/audit\/log|^\/finance\/audit-log| \/body\/tables\/(fin_audit_log|user_sessions)\/|^\/perf\/|^\/health \/body\/pool\//;
const ORG = "org_house1eq", EMAIL = "org_house1eq@test.local";
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

function branch() {
  if (process.env.GITHUB_HEAD_REF) return process.env.GITHUB_HEAD_REF;
  try { return git("rev-parse", "--abbrev-ref", "HEAD"); } catch { return ""; }
}

// ── the org, from the real-shaped files ─────────────────────────────────────
async function seed() {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  // the stored answers and the change log are keyed by org_key, not org_id: a
  // run starts from none, so a stored answer from an earlier run cannot answer this one
  for (const t of (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_key'`)).map(r => r.t)) {
    await q(`DELETE FROM "${t}" WHERE org_key=$1`, [ORG]).catch(() => {});
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Equivalence (test)','org-house1eq',1,'active','team')`, [ORG]);
  await mailTypesOn(ORG, "everyone", ["campaign"]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + ORG, ORG, EMAIL, bcrypt.hashSync("loadtest1234", 4)]);
  const tok = await login(EMAIL, "loadtest1234");
  const R = await import(path.join(ROOT, "shared", "sheetRead.js"));
  for (const [f, answers] of FILES) {
    const sheets = R.gridsFromWorkbook(XLSX.read(fs.readFileSync(path.join(FX, f)), { type: "buffer", cellDates: true }), XLSX);
    const body = { fileName: f, sheets, ...(answers ? { answers } : {}) };
    const u = await api("POST", "/sheet-import/understand", tok, body);
    const r = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
    let end = null;
    for (let i = 0; r.status === 202 && i < 1200; i++) {
      const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(r.body.importId)}`, tok);
      if (j.status === 200 && j.body.status !== "running") { end = j.body; break; }
      await new Promise(res => setTimeout(res, 150));
    }
    ok(`the org holds ${f}`, u.status === 200 && end && end.status === "done", JSON.stringify([u.status, r.status, end && end.status]));
  }
  const d = await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });
  ok("the background work the imports queued has finished", d.drained, d);
  return tok;
}

// ── three passes over one database ──────────────────────────────────────────
function snap(root, out, plan) {
  return new Promise((res, rej) => {
    const a = [path.join(ROOT, "tests", "lib", "equivalenceSnap.js"), "--root", root, "--org", ORG, "--email", EMAIL, "--out", out];
    if (plan) a.push("--plan", plan);
    const env = { ...process.env };
    delete env.BASE;
    const c = spawn(process.execPath, a, { cwd: root, env, stdio: ["ignore", "inherit", "inherit"] });
    const t = setTimeout(() => c.kill("SIGKILL"), 15 * 60 * 1000);   // only the PID this suite started
    c.on("exit", code => { clearTimeout(t); code === 0 ? res(JSON.parse(fs.readFileSync(out, "utf8"))) : rej(new Error(`snapshot of ${root} exited ${code}`)); });
  });
}

// Every leaf of an answer, by its path. Array places are kept: an order is part of the answer.
function flat(o, p = "", out = new Map()) {
  if (o === null || typeof o !== "object") { out.set(p, JSON.stringify(o)); return out; }
  const ks = Array.isArray(o) ? o.map((_, i) => i) : Object.keys(o);
  if (!ks.length) out.set(p, Array.isArray(o) ? "[]" : "{}");
  for (const k of ks) flat(o[k], p + "/" + k, out);
  return out;
}
function compare(plan, h1, b, h2) {
  const diffs = [], volatile = new Map();
  plan.calls.forEach((call, i) => {
    const A = h1.results[i], B = b.results[i], C = h2.results[i];
    const fa = flat({ status: A.status, location: A.location, body: A.body }), fb = flat({ status: B.status, location: B.location, body: B.body }), fc = flat({ status: C.status, location: C.location, body: C.body });
    for (const k of new Set([...fa.keys(), ...fb.keys(), ...fc.keys()])) {
      const x = fa.get(k), y = fb.get(k), z = fc.get(k);
      if (x !== z || LISTED.test(call + " " + k)) { const g = call.replace(/\?.*/, "") + " " + k.replace(/\/\d+(?=\/|$)/g, "/[]"); volatile.set(g, (volatile.get(g) || 0) + 1); continue; }
      if (x !== y) diffs.push(`${call}  ${k}: base ${String(y).slice(0, 80)} · this tree ${String(x).slice(0, 80)}`);
    }
  });
  return { diffs, volatile };
}

async function main() {
  const strict = /^split-/.test(branch()) || process.env.EQUIV_STRICT === "1";
  if (!strict) {
    ok(`not a move-only build (branch "${branch()}"): the equivalence diff runs on split-* branches or with EQUIV_STRICT=1`, true);
    await closeDb(); return summary();
  }
  let baseRef = process.env.EQUIV_BASE || "";
  if (!baseRef) {
    try { git("fetch", "--no-tags", "--depth=1", "origin", process.env.GITHUB_BASE_REF || "main"); baseRef = "FETCH_HEAD"; } catch { baseRef = "origin/main"; }
  }
  const baseSha = git("rev-parse", baseRef);
  if (git("rev-parse", baseSha + "^{tree}") === git("rev-parse", "HEAD^{tree}") && !process.env.EQUIV_BASE) {
    ok("this tree is the base tree: nothing to compare", true);
    await closeDb(); return summary();
  }
  console.log(`\nbase ${baseSha.slice(0, 12)} (${baseRef}) · this tree ${git("rev-parse", "HEAD").slice(0, 12)} + its working changes`);
  const tok = await seed();

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "house1-equiv-"));
  const wt = path.join(tmp, "base");
  git("worktree", "add", "--detach", wt, baseSha);
  try {
    // the base tree runs on this tree's dependencies: a move changes no package.json
    ok("the base tree has the same dependencies (package-lock.json unchanged)", fs.readFileSync(path.join(wt, "package-lock.json"), "utf8") === fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
    for (const nm of ["node_modules", "client/node_modules"]) if (fs.existsSync(path.join(ROOT, nm))) fs.symlinkSync(path.join(ROOT, nm), path.join(wt, nm));
    // H0, a warm-up: some first reads still write (a default row a GET creates the
    // first time, a score it recomputes), and such a write between two passes would
    // turn a stored answer into a fresh one in the next. H0 builds the plan and takes
    // those writes; the three passes compared come after it.
    const h0 = await snap(ROOT, path.join(tmp, "h0.json"), null);
    const plan = h0.plan;
    fs.writeFileSync(path.join(tmp, "plan.json"), JSON.stringify(plan));
    const h1 = await snap(ROOT, path.join(tmp, "h1.json"), path.join(tmp, "plan.json"));
    console.log(`  the plan: ${plan.routeCalls} GET routes filled from the org's rows (${plan.unfilled.length} with a part no row fills), ${plan.figureCalls} figures the answers named, ${plan.registryCalls} from the registry's specs`);
    ok("the plan reaches the routes and the figures", plan.routeCalls >= 300 && plan.figureCalls + plan.registryCalls >= 80, [plan.routeCalls, plan.figureCalls, plan.registryCalls]);
    const answered = h1.results.filter(r => r.status === 200).length;
    ok(`most of the plan answers 200 on this tree (${answered} of ${plan.calls.length})`, answered >= plan.calls.length * 0.6, answered);
    const b = await snap(wt, path.join(tmp, "b.json"), path.join(tmp, "plan.json"));
    const h2 = await snap(ROOT, path.join(tmp, "h2.json"), path.join(tmp, "plan.json"));
    const { diffs, volatile } = compare(plan, h1, b, h2);
    const vol = [...volatile.entries()].sort((x, y) => y[1] - x[1]);
    console.log(`  volatile (H1 ≠ H2, not compared): ${vol.length} field pattern(s)`);
    for (const [k, n] of vol.slice(0, 40)) console.log(`    ~ ${k}  (×${n})`);
    for (const d of diffs.slice(0, 60)) console.log("    ✗ " + d);
    ok(`the equivalence diff is empty: ${plan.calls.length} answers from the base tree and this one are byte for byte the same, volatile fields aside`, diffs.length === 0, `${diffs.length} field(s) differ`);
  } finally {
    try { git("worktree", "remove", "--force", wt); } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  let assertSurfacesAgree = null;
  try { ({ assertSurfacesAgree } = require("./lib/surfacesAgree")); } catch {}
  if (assertSurfacesAgree) await assertSurfacesAgree(ORG, { step: "HOUSE-1 equivalence", token: tok });
  await closeDb();
  summary();
}

main().catch(async e => { ok("the equivalence run finished", false, String(e && e.stack || e).slice(0, 500)); await closeDb().catch(() => {}); summary(); });
