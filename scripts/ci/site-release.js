#!/usr/bin/env node
// FIX-158 · THE ONE PLACE THAT ASKS VERCEL FOR ANYTHING: ship.yml, a hotfix and staging all use it.
//
// The rule behind it: THE WEBSITE IS NEVER NEWER THAN THE SERVER. An old website on a new server
// happens in every open tab on every ship, so Steward already works that way. A new website on an
// old server can call routes that server doesn't have. So a ship builds the website first (shown
// to nobody), moves the server, then points the domains at the build; a roll back moves the
// website first. If Vercel won't take the website, nothing has moved yet.
//
//   build    makes the production website without showing it to anyone (deploy --prod --skip-domain),
//            tagged with its commit, and writes its address to $GITHUB_OUTPUT as `url`. If Vercel
//            refuses and this commit was built before (a job run again), that build is used.
//   promote  points the domains at --site. No rebuild and no new deployment. Three tries, 20 s apart.
//   back     a roll back's website: the deployment tagged with that commit, or else a new build.
//
//   --for ship|hotfix|staging|rollback   whose words the errors use
//   --sha <commit>  --live <the site customers open>  --api <the server, to say where it is>
//   --site <address>  (promote)   --local-config <file>, --build-env K=V  (build)
//
// Every deploy carries --skip-domain and every path promotes: after `vercel rollback` Vercel stops
// switching the domains by itself until the next promote, so a plain `deploy --prod` would build
// and never go live. Needs VERCEL_TOKEN, VERCEL_ORG_ID and VERCEL_PROJECT_ID in the environment;
// the token is never an argument and never printed.
"use strict";
const { spawnSync } = require("child_process");
const fs = require("fs");

const CLI = "vercel@69.10.0";   // the one place the version is written; a new release can't change Ship by itself
const TRIES = 3, BETWEEN_MS = 20000, MIN = 60000;

const [, , VERB, ...argv] = process.argv;
const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const all = k => argv.filter((_, i) => argv[i - 1] === k);
const SHA = arg("--sha"), LIVE = arg("--live"), API = arg("--api"), FOR = arg("--for");
const short = s => (s ? String(s).slice(0, 7) : "an unknown version");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const output = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const note = line => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n"); };
function stop(words) {
  const line = words.replace(/\s+/g, " ").trim();
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n");
  console.log(`::error::${line.replace(/%/g, "%25")}`);
  process.exit(1);
}

// The reason in a plain-words error: the line the CLI marks, not the last one, which is general advice.
const reason = text => {
  const lines = String(text || "").split("\n").map(l => l.trim()).filter(Boolean);
  return (lines.find(l => /^(✗|Error:)/.test(l)) || lines.pop() || "Vercel gave no reason.").replace(/^(✗|Error:)\s*/, "");
};
// Runs the CLI. On GitHub it answers in JSON on stdout; an error is JSON or plain words on stderr.
function vercel(args, minutes) {
  const r = spawnSync("npx", ["--yes", CLI, ...args], { encoding: "utf8", timeout: minutes * MIN, maxBuffer: 64 << 20, env: { ...process.env, VERCEL_TELEMETRY_DISABLED: "1" } });
  const json = [r.stdout, r.stderr].map(t => { try { return JSON.parse(String(t).slice(String(t).indexOf("{"))); } catch { return null; } }).find(Boolean) || {};
  const ok = r.status === 0;
  const why = ok ? "" : json.message || (r.error && r.error.code === "ETIMEDOUT" ? `Vercel didn't answer within ${minutes} minutes.` : reason(r.stderr || (r.error && r.error.message)));
  console.log(`vercel ${args[0]}: ${ok ? "ok" : `exit ${r.status} · ${why}`}`);
  return { ok, json, why, refused: !ok && /api-deployments-|resource is limited/i.test(`${r.stdout}${r.stderr}`) };
}

async function stamp(url, read) {
  try { return read(await (await fetch(url, { signal: AbortSignal.timeout(10000) })).text()) || null; } catch { return null; }
}
const liveSite = () => stamp(LIVE, t => (/name="build-sha" content="([0-9a-f]{40})"/.exec(t) || [])[1]);
const server = () => (API ? stamp(`${API.replace(/\/+$/, "")}/health`, t => JSON.parse(t).buildSha) : null);
async function siteServes(ms) {
  for (const t0 = Date.now(); ;) {
    if (await liveSite() === SHA) return true;
    if (Date.now() - t0 >= ms) return false;
    await sleep(5000);
  }
}

// The production website already built for this commit, if there is one.
function tagged() {
  const r = vercel(["list", "--meta", `stewardSha=${SHA}`, "--json"], 2);
  const d = (r.json.deployments || []).find(x => x.state === "READY" && x.target === "production");
  return d ? d.url || d.id : null;
}

function buildSite() {
  const cfg = arg("--local-config");
  const r = vercel(["deploy", "--prod", "--skip-domain", "--yes", "--json", "--meta", `stewardSha=${SHA}`,
    ...(cfg ? ["--local-config", cfg] : []), ...[`BUILD_SHA=${SHA}`, ...all("--build-env")].flatMap(e => ["--build-env", e])], 20);
  const d = r.json.deployment || r.json;   // the deployment itself on GitHub, inside `deployment` when the CLI thinks an AI agent runs it
  if (r.ok && (d.url || d.id)) return { site: d.url || d.id };
  if (r.ok) return { why: "Vercel gave no address for it." };
  const before = r.refused ? tagged() : null;
  if (before) { console.log(`Vercel refused a new build; this commit was built before, at ${before}.`); return { site: before }; }
  return { why: r.why, refused: r.refused };
}

// A promote that timed out may have worked, so the live site is read before each try and at the end.
async function promoteSite(site) {
  let why = "";
  for (let i = 1; i <= TRIES; i++) {
    if (await liveSite() === SHA) return { ok: true };
    const r = vercel(["promote", site, "--yes", "--json", "--timeout", "90s"], 3);
    if (r.ok) return { ok: true };
    why = r.why;
    await sleep(BETWEEN_MS);
  }
  return { ok: await liveSite() === SHA, why };
}

async function build() {
  const b = buildSite();
  if (b.site) { output("url", b.site); return note(`The website for ${short(SHA)} is built and shown to nobody yet.`); }
  if (b.refused) output("refused", "true");
  const what = b.refused ? "Vercel refused the website because today's deployments are used up." : null;
  // "rollback" builds here only when it puts a newer commit back; Roll back on /ops would undo that once the server is there.
  const undo = FOR === "rollback", again = "when Vercel accepts deployments, or move Vercel to Pro.";
  if (FOR === "staging") return stop(`${what || "The website didn't build."} Staging didn't change. ${b.refused ? `Re-run this job ${again}` : b.why}`);
  // A job run again after the server moved: "nothing changed" would not be true.
  const [srv, site] = [await server(), await liveSite()];
  if (srv === SHA && site && site !== SHA)
    return stop(`${what || `The website didn't build. ${b.why}`} The server is on ${short(srv)} and the website is still on ${short(site)}. ${b.refused ? `Re-run this job ${again}` : `Re-run this job to finish${undo ? "" : ", or press Roll back"}.`}`);
  if (b.refused) return stop(`${what} Nothing changed: customers still have the version they had. ${FOR === "hotfix" ? "Re-run this job" : undo ? "Press Roll back again" : "Press Ship again"} ${again}`);
  return stop(`The website didn't build, so nothing changed. Customers still have the version they had. ${b.why}`);
}

async function promote() {
  // GitHub drops a job output that looks like a secret, so an address that didn't arrive is looked up by its commit.
  const site = arg("--site") || tagged();
  if (!site) return stop(`There is no built website for ${short(SHA)} to show. Re-run this whole run to build it.`);
  const p = await promoteSite(site);
  if (p.ok) return note(`The website is on ${short(SHA)}.`);
  const [srv, was] = [await server(), await liveSite()];
  return stop(`${API ? `The server is on ${short(srv || SHA)} and the` : "The"} website is still on ${short(was)}. Re-run this job to finish${FOR === "staging" || FOR === "rollback" ? "" : ", or press Roll back"}. Vercel said: ${p.why}`);
}

async function back() {
  const was = await liveSite();
  const done = how => { output("done", "true"); note(`The website is back on ${short(SHA)}${how}.`); };
  if (was === SHA) return done(" already");
  const old = tagged();
  if (old) {
    const r = vercel(["rollback", old, "--yes", "--json", "--timeout", "90s"], 3);
    if (await siteServes(r.ok ? MIN : 0)) return done(", with no new deployment");
    console.log("The roll back at Vercel didn't take, so this commit is built again.");
  }
  const b = buildSite();
  const p = b.site ? await promoteSite(b.site) : b;
  if (p.ok && await siteServes(5 * MIN)) return done(", built again");
  const now = await liveSite();
  return stop(`The website can't go back to ${short(SHA)}: ${p.why || "Vercel said yes, but the live site doesn't show it."} ${!now ? "The live site can't be read right now, so look at it before pressing anything. The server didn't move." : now !== was ? `It is on ${short(now)} now, and the server didn't move.` : "Nothing changed: customers still have the version they had."} If the server is the problem and Vercel is down, start Ship on GitHub's Actions page with mode rollback, server_only ticked and a reason.`);
}

(async () => {
  const verb = { build, promote, back }[VERB];
  if (!verb || !/^[0-9a-f]{40}$/.test(SHA || "") || !LIVE || !["ship", "hotfix", "staging", "rollback"].includes(FOR)) {
    console.error("site-release: build | promote | back, with --for, --sha and --live"); process.exit(2);
  }
  for (const k of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID"]) if (!process.env[k]) return stop(`${k} is not set, so the website can't be released. Nothing changed.`);
  await verb();
})().catch(e => { console.error(`site-release: ${e.message}`); process.exit(1); });
