// GATE-1 item 4 · WHAT THE FLEET HAS VERIFIED, BUILD BY BUILD, FOR /ops.
//
// A build's checks are the IDs in its docs/fleet/<BRIEF>.md (fleetChecks.checksIn). docs/ is not
// in the backend's tarball (.railwayignore), so the file is read from GitHub at the commit that
// matters: staging's, for the builds waiting to ship. The verdicts are every report uploaded on
// /ops (ops_imports), read by fleetChecks.verdictsIn. Read-only.
//
//   readBuilds({ query, builds, ref })  → [{ build, state, done, checks, unverified, error }]
//   recentBuilds({ query })             → the builds the uploaded reports give a verdict, newest first
//   unverifiedOf(rows)                  → the list Ship shows above its button: every check not
//                                         verified yet, and every build with no checks at all
"use strict";
const SHIP = require("../shipSources");
const FC = require("./fleetChecks");
const IMPORTS = require("../opsImports");

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();   // `${build}@${ref}` → { at, text }

async function fleetDoc(build, ref) {
  const key = `${build}@${ref}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.text;
  let text = null;
  try {
    const f = await SHIP.gh(`/repos/${SHIP.REPO()}/contents/docs/fleet/${encodeURIComponent(build)}.md?ref=${encodeURIComponent(ref)}`);
    text = f && f.content ? Buffer.from(f.content, "base64").toString("utf8") : "";
  } catch (e) { if (e.status !== 404) throw e; text = ""; }
  cache.set(key, { at: Date.now(), text });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return text;
}

async function readBuilds({ query, builds, ref }) {
  const names = [...new Set((builds || []).filter(Boolean))];
  if (!names.length) return [];
  const reports = await IMPORTS.readImports(query).catch(() => []);
  const verdicts = FC.verdictsIn(reports);
  const byBuild = FC.buildVerdictsIn(reports);
  const out = [];
  for (const build of names) {
    try {
      const md = await fleetDoc(build, ref || "main");
      out.push({ build, hasDoc: !!md, ...FC.stateOf(FC.checksIn(md, build), verdicts, byBuild.get(build) || null), error: null });
    } catch (e) {
      out.push({ build, hasDoc: null, checks: [], state: "unknown", done: false, unverified: [], verdict: byBuild.get(build) || null, error: e instanceof SHIP.SourceError ? e.message : "its fleet checks could not be read" });
    }
  }
  return out;
}

// GATE-1 (30 Nov): a verdict can arrive at any hour. The builds the imported reports name, newest
// verdict first: each build's own verdict and every check ID's, so /ops shows a build's verdict as
// soon as its report is uploaded, whether or not it is still waiting to ship.
async function recentBuilds({ query, limit = 15 }) {
  const reports = await IMPORTS.readImports(query).catch(() => []);
  const last = new Map();
  const note = (build, v) => { const was = last.get(build); if (!was || String(v.date || "").localeCompare(String(was.date || "")) > 0 || (v.date === was.date && (v.seq || 0) > (was.seq || 0))) last.set(build, v); };
  for (const [build, v] of FC.buildVerdictsIn(reports)) note(build, v);
  for (const [id, v] of FC.verdictsIn(reports)) note(id.replace(/-F\d+$/, ""), v);
  const names = [...last.entries()].sort((a, b) => String(b[1].date || "").localeCompare(String(a[1].date || "")) || (b[1].seq || 0) - (a[1].seq || 0)).slice(0, limit).map(([b]) => b);
  const rows = await readBuilds({ query, builds: names, ref: "main" });
  return rows.map(r => ({ ...r, lastVerdictOn: (last.get(r.build) || {}).date || null }));
}

function unverifiedOf(rows) {
  const items = [];
  for (const r of rows || []) {
    if (r.error) items.push({ build: r.build, id: null, state: "unknown", text: `Its fleet checks could not be read (${r.error}).` });
    else if (!r.checks.length && r.verdict) { if (!r.done) items.push({ build: r.build, id: null, state: r.state, text: `Its verdict is ${r.verdict.verdict}${r.verdict.words ? `: ${r.verdict.words}` : "."}` }); }
    else if (!r.checks.length) items.push({ build: r.build, id: null, state: "no checks", text: r.hasDoc ? `docs/fleet/${r.build}.md has no ${r.build}-F<n> checks.` : `No docs/fleet/${r.build}.md.` });
    else for (const u of r.unverified) items.push({ build: r.build, id: u.id, state: u.state, text: u.text });
  }
  return items;
}

module.exports = { readBuilds, recentBuilds, unverifiedOf, fleetDoc };
