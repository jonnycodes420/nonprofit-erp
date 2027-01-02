// STAGE-1 · WHAT IS ON STAGING AND NOT YET ON PROD, AND WHETHER IT MAY SHIP.
//
// /ops's "Ship to customers" card reads this. Every merge to main deploys to
// staging and is walked there (ci.yml: deploy-staging, staging-walk). The walk
// writes a commit status, `staging/walk`, on the commit it walked. Prod moves
// only when a super-admin presses Ship, which dispatches ship.yml for exactly
// the commit staging is serving; Roll back dispatches it for the commit prod
// served before this one.
//
// Read-only except for two small tables in this database:
//   deploy_history  one row each time a web process boots on a new commit (the
//                   previous prod commit, for Roll back)
//   prod_ships      one row per Ship or Roll back pressed: who, when, which
//                   commit, which builds (append-only to this code)
// The audit middleware writes the audit row for each press, as for any POST.
// No secret is kept or shown: the GitHub tokens are request headers only.
"use strict";

const LANDED = require("./shipLanded");
const { collectFrontend } = require("./opsSources");   // FIX-158: one reader of the live site's build-sha
const REPO = () => process.env.OPS_GITHUB_REPO || "jonnycodes420/nonprofit-erp";
const GH_API = () => (process.env.OPS_GITHUB_API || "https://api.github.com").replace(/\/+$/, "");
const STAGING_API = () => (process.env.STAGING_API_URL || "").replace(/\/+$/, "");
const STAGING_FRONTEND = () => (process.env.STAGING_FRONTEND_URL || "https://staging.stewardapp.dev").replace(/\/+$/, "");
const SHIP_WORKFLOW = "ship.yml";
const WALK_CONTEXT = "staging/walk";
const ATLAS_CONTEXT = "staging/atlas";   // ATLAS-28: scripts/ci/atlas-consistency.js, after the walk
const HELD_CONTEXT = "staging/deploy";   // STAGE-3 (scripts/lib/stagingWindow.js)
const SHA = /^[0-9a-f]{40}$/;
const short = s => (s ? String(s).slice(0, 7) : "none");
const BUILD_RE = /^\s*\[?([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b/;
const buildOf = title => { const m = BUILD_RE.exec(title || ""); return m ? m[1] : null; };

class SourceError extends Error {}
async function within(url, opts = {}, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctrl.signal, redirect: "follow" }); }
  finally { clearTimeout(t); }
}
async function gh(path, { method = "GET", body = null, token = process.env.OPS_GITHUB_TOKEN || "" } = {}) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "steward-ops-ship" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  let res;
  try { res = await within(`${GH_API()}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new SourceError("GitHub could not be reached."); }
  if (!res.ok) throw Object.assign(new SourceError(`GitHub answered ${res.status}.`), { status: res.status });
  return res.status === 204 ? {} : res.json();
}

// ── Staging, read from its public build stamps ───────────────────────────────
async function readStaging() {
  if (!STAGING_API()) return { configured: false };
  const out = { configured: true, api: STAGING_API(), frontendUrl: STAGING_FRONTEND(), web: null, worker: null, frontend: null, env: null, error: null };
  try {
    const h = await (await within(`${STAGING_API()}/health`)).json();
    out.web = h.buildSha || null; out.worker = (h.worker && h.worker.buildSha) || null; out.env = h.env || null;
  } catch { out.error = "Staging's API did not answer."; }
  try {
    const text = await (await within(STAGING_FRONTEND())).text();
    const m = /<meta\s+name=["']build-sha["']\s+content=["']([^"']*)["']/i.exec(text);
    out.frontend = m ? m[1] : null;
  } catch { out.error = out.error || "Staging's frontend did not answer."; }
  return out;
}

// ── GitHub: the commits between prod and staging, each with its walk ─────────
async function statusOf(sha, context) {
  const s = await gh(`/repos/${REPO()}/commits/${sha}/status`);
  const st = (s.statuses || []).find(x => x.context === context);
  return st ? { state: st.state, url: st.target_url || null, says: st.description || null } : { state: null, url: null, says: null };
}
const walkOf = sha => statusOf(sha, WALK_CONTEXT);
// STAGE-3 · merges on main that staging does not have yet because deploy-staging
// held them during the overnight walk (scripts/ci/staging-hold.js marks each
// `staging/deploy` pending "Held until 3:15 AM ET (overnight walk)").
async function heldBuilds(stagingSha) {
  if (!SHA.test(stagingSha || "")) return { until: null, rows: [] };
  const c = await gh(`/repos/${REPO()}/compare/${stagingSha}...main`);
  if (c.status !== "ahead") return { until: null, rows: [] };
  const rows = [];
  let until = null;
  for (const k of (c.commits || []).slice(-20).reverse()) {
    const st = await statusOf(k.sha, HELD_CONTEXT).catch(() => ({ state: null }));
    if (st.state !== "pending") continue;
    const m = /until (.+?) \(/.exec(st.says || "");
    until = until || (m ? m[1] : null);
    const title = String((k.commit && k.commit.message) || "").split("\n")[0];
    rows.push({ sha: k.sha, title, build: buildOf(title), url: st.url });
  }
  return { until, rows };
}
async function pendingBuilds(prodSha, stagingSha) {
  if (!SHA.test(prodSha || "") || !SHA.test(stagingSha || "") || prodSha === stagingSha) return { ahead: prodSha === stagingSha ? 0 : null, rows: [] };
  const c = await gh(`/repos/${REPO()}/compare/${prodSha}...${stagingSha}`);
  if (c.status !== "ahead") return { ahead: 0, behind: c.behind_by || 0, rows: [] };
  const commits = (c.commits || []).slice(-20).reverse();
  const rows = [];
  for (const k of commits) {
    const title = String((k.commit && k.commit.message) || "").split("\n")[0];
    rows.push({ sha: k.sha, title, build: buildOf(title), walk: await walkOf(k.sha).catch(() => ({ state: null })) });
  }
  return { ahead: c.ahead_by, rows };
}
// FIX-263 · every unfinished push run on main (the 50 newest), read for what matters to Ship:
//   staging  a version is moving onto staging now. Only once deploy-staging has marked its commit: before that it waits for a
//            machine, for the merges before it or for the overnight walk, and staging hasn't changed.
//   again    the walk of the version staging serves is running or waiting again. Any other version's walk isn't Ship's business.
//   later    a newer version is still being tested or waiting, so this ship doesn't carry it.
//   hotfix   (FIX-158) one is still deploying to prod. deploy-vercel isn't listed until deploy-railway is done.
const MOVING_STEP = "The walk on this commit is pending";   // ci.yml, deploy-staging: the last step before anything moves
const DEPLOY_MS = 80 * 60000;   // deploy-staging's own time limit. GitHub can leave a dead job "in progress" for a day.
async function deploysInFlight(serving, now = Date.now()) {
  const runs = (await gh(`/repos/${REPO()}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=50`)).workflow_runs || [];
  const out = { staging: null, again: false, later: false, hotfix: false, unread: null };
  const served = runs.find(r => r.head_sha === serving);
  await Promise.all(runs.filter(r => r.status !== "completed").map(async r => {
    let jobs;
    try { jobs = (await gh(`/repos/${REPO()}/actions/runs/${r.id}/jobs?filter=latest&per_page=100`)).jobs || []; }
    catch (e) { out.unread = e; return; }   // what the other runs said still counts
    const d = jobs.find(x => x.name === "deploy-staging"), w = jobs.find(x => x.name === "staging-walk");
    const marked = d && (d.steps || []).some(x => x.name === MOVING_STEP && x.conclusion === "success");
    if (marked && d.status !== "completed" && !(now - Date.parse(d.started_at) >= DEPLOY_MS)) out.staging = { sha: r.head_sha, url: r.html_url };
    if (r.head_sha === serving && w && w.status !== "completed") out.again = true;
    if (served && r.run_number > served.run_number && (!d || d.status !== "completed")) out.later = true;
    const web = jobs.find(x => x.name === "deploy-railway"), site = jobs.find(x => x.name === "deploy-vercel");
    if ((web && web.conclusion !== "skipped" && (web.status !== "completed" || !site)) || (site && site.status !== "completed")) out.hotfix = true;
  }));
  return out;
}
async function shipRuns() {
  // Before ship.yml is on main, GitHub has no such workflow: no ship yet, not an error.
  const runs = await gh(`/repos/${REPO()}/actions/workflows/${SHIP_WORKFLOW}/runs?per_page=5`).catch(e => { if (e.status === 404) return {}; throw e; });
  return (runs.workflow_runs || []).map(r => ({ id: r.id, title: r.display_title, status: r.status, conclusion: r.conclusion, url: r.html_url, at: r.created_at }));
}
async function dispatchShip({ sha, mode, reason, by }) {
  const token = process.env.OPS_SHIP_TOKEN || "";
  if (!token) throw new SourceError("OPS_SHIP_TOKEN is not set on this service, so the ship cannot start (docs/needs-jonathan/STAGE-1.md).");
  await gh(`/repos/${REPO()}/actions/workflows/${SHIP_WORKFLOW}/dispatches`, { method: "POST", token,
    body: { ref: "main", inputs: { sha, mode, reason: reason || "", requested_by: String(by || "").slice(0, 80) } } });
}

// ── The two small tables ─────────────────────────────────────────────────────
let _tables = null;
function ensureTables(run) {
  if (!_tables) _tables = Promise.all([
    run(`CREATE TABLE IF NOT EXISTS deploy_history (id BIGSERIAL PRIMARY KEY, sha TEXT NOT NULL, booted_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`, []),
    run(`CREATE TABLE IF NOT EXISTS prod_ships (id TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK (mode IN ('ship','rollback')), sha TEXT NOT NULL,
      from_sha TEXT, builds TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL)`, [])
      // GATE-1 item 4: the fleet checks not verified yet that the press shipped anyway (he confirmed it).
      .then(() => run(`ALTER TABLE prod_ships ADD COLUMN IF NOT EXISTS unverified TEXT`, []))
      // SHIP-2 item 4: why a commit with no fleet verdict, or a FAIL, shipped anyway (typed at the press).
      .then(() => run(`ALTER TABLE prod_ships ADD COLUMN IF NOT EXISTS reason TEXT`, [])),
  ]).catch(e => { _tables = null; throw e; });
  return _tables;
}
// A web process notes the commit it booted on, when it differs from the last one noted.
async function noteBoot({ run, sha }) {
  if (!SHA.test(sha || "")) return false;
  await ensureTables(run);
  await run(`INSERT INTO deploy_history (sha) SELECT ? WHERE ? IS DISTINCT FROM (SELECT sha FROM deploy_history ORDER BY id DESC LIMIT 1)`, [sha, sha]);
  return true;
}
// The commit prod served before the one it serves now.
async function previousSha({ run, query, current }) {
  await ensureTables(run);
  const rows = await query(`SELECT sha FROM deploy_history ORDER BY id DESC LIMIT 50`, []);
  const i = rows.findIndex(r => r.sha === current);
  const after = i >= 0 ? rows.slice(i) : rows;
  const prev = after.find(r => r.sha !== current);
  return prev ? prev.sha : null;
}

// ── FIX-158 · which of prod's parts are not on the web server's commit ───────
// `prod` is { worker, site }. A part that could not be read is not known, never different.
// The commit a run was going to, from its title (ship.yml's run-name; a short one in old titles).
const goingTo = (ship, sha) => { const m = /\b[0-9a-f]{7,40}\b/.exec((ship && ship.title) || ""); return !!m && !!sha && sha.startsWith(m[0]); };
const isRollback = ship => /^roll ?back/i.test((ship && ship.title) || "");
function behindOf(prodSha, prod) {
  if (!SHA.test(prodSha || "") || !prod) return [];
  return [["The background worker", prod.worker], ["The website", prod.site]].filter(([, sha]) => SHA.test(sha || "") && sha !== prodSha).map(([name, sha]) => ({ name, sha }));
}
// The note above the buttons, in the words Jonathan approved, or null when everything matches.
function splitNote({ prodSha, prod, behind, ship, previous, finish, canRollback }) {
  if (!behind.length) return null;
  const server = short(prodSha), siteOnly = behind.length === 1 && behind[0].name === "The website";
  // Roll back is offered only after a ship that got the server there. After anything else it could go to the commit he left.
  const offerBack = canRollback && !isRollback(ship) && goingTo(ship, prodSha);
  if (siteOnly && isRollback(ship) && goingTo(ship, prod.site) && prod.site === previous)
    return { title: "The last roll back stopped partway", says: `The website is back on ${short(prod.site)}, and the server is still on ${server}. ${canRollback ? `Press Roll back to finish${finish ? `, or Ship to customers to put ${server} back` : ""}.` : "The next ship puts both on the same version."}` };
  const parts = behind.length === 2 && behind[0].sha === behind[1].sha ? `The background worker and the website are still on ${short(behind[0].sha)}.`
    : behind.map(b => `${b.name} is still on ${short(b.sha)}.`).join(" ");
  // A server_only roll back: Roll back on this card, and Ship while staging is on that commit, put the bad server back.
  if (isRollback(ship) && goingTo(ship, prodSha) && /, server only/.test(ship.title)) {
    const later = "When Vercel is back, run the same roll back on GitHub with server_only off.";
    return siteOnly ? { title: "The server and the website don't match", says: `The server was rolled back to ${server}, and the website is still on ${short(prod.site)}. ${later}` }
      : { title: "The last roll back stopped partway", says: `The server was rolled back to ${server}. ${parts} ${later}` };
  }
  // After a roll back whose worker stayed, "the one before" is the newer commit: Roll back would not finish it.
  const step = finish ? `Press Ship to customers to finish${offerBack ? ", or Roll back" : ""}.`
    : `The next ship puts ${siteOnly ? "both" : "them all"} on the same version.${offerBack ? " Roll back works now." : ""}`;
  return siteOnly ? { title: "The server and the website don't match", says: `The server is on ${server}, and the website is still on ${short(prod.site)}. ${step}` }
    : { title: `The last ${isRollback(ship) ? "roll back" : "ship"} stopped partway`, says: `The server is on ${server}. ${parts} ${step}` };
}

// ── The rule: may Ship and Roll back be pressed now? Pure, so the test holds it.
// The first reason that applies is the one shown on the disabled button.
// FIX-158: `prod` ({ worker, site }) lets Ship finish a ship that stopped partway; `hotfix` says one is
// deploying to prod, when the parts differ on purpose. Without `prod` the rule is the old one.
function decide({ prodSha, staging, pending, walk, inFlight, ship, previous, prod = null, hotfix = false, again = false }) {
  const running = ship && ship.status !== "completed";
  const behind = running || hotfix ? [] : behindOf(prodSha, prod);
  const finishing = behind.length > 0 && !!staging && staging.web === prodSha;
  let canShip = false, shipReason = null;
  if (!staging || !staging.configured) shipReason = "Staging is not set up yet (docs/needs-jonathan/STAGE-1.md).";
  else if (staging.error) shipReason = `${staging.error} Ship turns on when it does.`;
  else if (staging.env !== "staging") shipReason = "Staging's API does not say it is staging, so nothing ships from it.";
  else if (running) shipReason = `A ${isRollback(ship) ? "roll back" : "ship"} is running now. Ship turns on again when it finishes.`;
  else if (inFlight) shipReason = `Staging is moving to ${short(inFlight.sha)} now. Ship turns on when that version's walk passes.`;
  else if (!staging.web || staging.web !== staging.worker || staging.web !== staging.frontend)
    shipReason = `Staging's parts are on different versions: web ${short(staging.web)}, worker ${short(staging.worker)}, frontend ${short(staging.frontend)}. Ship turns on when they match and the walk passes.`;
  else if (!finishing && (staging.web === prodSha || (pending && pending.ahead === 0))) shipReason = `Nothing to ship: customers already have ${short(prodSha)}. Ship turns on when a newer version is on staging and its walk passes.`;
  else if (!walk || !walk.state || walk.state === "pending") shipReason = `Staging's walk on ${short(staging.web)} has not finished. Ship turns on when it passes.`;
  else if (again) shipReason = `Staging's walk on ${short(staging.web)} is being run again. Ship turns on when it passes.`;
  else if (walk.state === "error") shipReason = `Staging's walk on ${short(staging.web)} doesn't count${walk.says ? `: ${walk.says}` : ""}. Run its walk again. Ship turns on when it passes.`;
  else if (walk.state !== "success") shipReason = `Staging's walk on ${short(staging.web)} failed${walk.says ? `: ${walk.says}` : ""}. Ship turns on when a version with the fix is on staging and its walk passes.`;
  else canShip = true;
  let canRollback = false, rollbackReason = null;
  if (running) rollbackReason = "A ship or roll back is running now.";
  else if (!previous) rollbackReason = "The commit prod served before this one is not known yet (it is noted from the next deploy on).";
  else canRollback = true;
  const finish = canShip && finishing;
  return { canShip, shipReason, canRollback, rollbackReason, finish, split: splitNote({ prodSha, prod, behind, ship, previous, finish, canRollback }) };
}

// FIX-158 · prod's worker (its heartbeat, the one /health shows) and the live site. Null unless this is
// prod with a staging beside it, and unless GitHub could say that no ship or hotfix is moving them.
async function readProd({ prodSha, staging, sure }) {
  if (!sure || !staging.configured || !SHA.test(prodSha || "") || require("../shared/stagingEnv").envName() !== "production") return null;
  const worker = (require("../jobs/jobQueue").healthNow() || {}).worker;
  const site = await collectFrontend().catch(() => null);
  return { worker: (worker && worker.buildSha) || null, site: (site && site.sha) || null };
}

// Everything the card shows, read now. Each source fails on its own.
async function readCard({ run, query, prodSha, now }) {
  const errors = [];
  const settle = async (what, fn, dflt) => { try { return await fn(); } catch (e) { errors.push(`${what}: ${e instanceof SourceError ? e.message : "it could not be read."}`); return dflt; } };
  const staging = await readStaging();
  const pending = staging.configured && staging.web ? await settle("the builds on staging", () => pendingBuilds(prodSha, staging.web), null) : null;
  const walk = staging.web && SHA.test(staging.web) ? await settle("staging's walk", () => walkOf(staging.web), null) : null;
  const atlas = staging.web && SHA.test(staging.web) ? await settle("Atlas's answers on staging", () => statusOf(staging.web, ATLAS_CONTEXT), null) : null;
  const held = staging.web && SHA.test(staging.web) ? await settle("the held staging deploys", () => heldBuilds(staging.web), null) : null;
  // STAGE-4 · what reached staging between 11:30 PM and 7:30 AM, for the fleet to re-check.
  const landed = staging.configured ? await settle("what landed during the walk", () => LANDED.landedDuringWalk({ gh, repo: REPO(), live: `${staging.web}|${staging.frontend}` }), null) : null;
  const deploys = staging.configured ? await settle("staging's deploys", () => deploysInFlight(staging.web, now), null) : null;
  if (deploys && deploys.unread) await settle("staging's deploys", () => { throw deploys.unread; }, null);
  const inFlight = deploys && deploys.staging;
  const shipsRead = await settle("the ships", shipRuns, null), ships = shipsRead || [];
  const prod = await readProd({ prodSha, staging, sure: !!deploys && !deploys.unread && !!shipsRead });
  const previous = await settle("the previous prod commit", () => previousSha({ run, query, current: prodSha }), null);
  const verdict = decide({ prodSha, staging, pending, walk, inFlight, ship: ships[0] || null, previous, prod, hotfix: !!(deploys && deploys.hotfix), again: !!(deploys && deploys.again) });
  return { prodSha, prod, previousSha: previous, staging, pending: pending ? pending.rows : [], walk, atlas, inFlight, later: !!(deploys && deploys.later), held: held && held.rows.length ? held : null, landed: landed && landed.rows.length ? landed : null, lastShip: ships[0] || null, errors, ...verdict };
}

module.exports = { MOVING_STEP, readProd, deploysInFlight, readCard, readStaging, decide, heldBuilds, HELD_CONTEXT, dispatchShip, noteBoot, previousSha, ensureTables, buildOf, SourceError, WALK_CONTEXT, SHA, gh, REPO };
