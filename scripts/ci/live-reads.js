// scripts/ci/live-reads.js · FIX-71 item 2 (Bug 9). A LIST OR A COUNT THAT READS ONCE IS STALE AFTER THE NEXT SAVE.
//
// FRESH-5's check asked whether a FILE listens for changes, so one live list in a file excused every other read in it:
// Data health's counts, Groups, Memberships and the panel every number opens all read once and kept what they had. This
// asks each COMPONENT. One that reads person, gift or task data when it opens (an apiFetch GET inside a component with an
// effect) and listens for nothing (no useLive / useLiveRead / useLiveRev, useChanged, ...) fails, unless it is on ALLOWED
// below with the reason it can't go stale. arch-check runs it; `node scripts/ci/live-reads.js` prints the problems.
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "client/src");

const HOOK = /\buseLive(?:Read|Rev)?\(|\buseChang(?:ed|eRev)\(|\buseProfileRefresh\(|\buseWrite(?:Stamp|Rev)\(|\buseEventRowsRev\(|\bonWrite\(|\buseStewardTold\(|\bonAnyChange\(/;
// A top-level component or hook: `function X(`, `const X = (`, with export / default / memo in front.
const TOP = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+(\w+)|(?:const|let)\s+(\w+)\s*=\s*(?:(?:React\.)?(?:memo|forwardRef)\()?(?:async\s*)?(?:\(|function|\w+\s*=>))/gm;
// The reads whose rows are people, gifts or tasks, or a figure made of them. FIX-90: a journey's steps, the board pack and
// planned gifts were not named here, so three deaf screens passed (a settings form of /org saves its own fields and is not).
const DATA = /^\/(journeys|board-pack|planned-gifts|donors|people|gifts|gift-starts|tasks|groups|households|pledges|recurring|memberships|acknowledgments|thank-yous|data-health|drift|home|dashboard|dashboards|saved-dashboards|saved-reports|your-dashboard|figures|reports|finance|funders|major-gifts|pipeline|meetings|calendar|insights|peer-fundraisers|receipts|readouts|recent-changes|campaigns|capture|volunteer-hub|events|ask\/pins|going-out|grants|portfolio|threads)\b/;
// A finder or a picker asks afresh at each key or press: it is an answer to what was just typed, not a list that stands.
const FINDER = /[?&](?:q|search|match)=|\/pick\b|funder-search|\/ids\b/;

// "file#Component": why it can't go stale.
const OWN = "a dialog or form opened for one act: it reads at the press, and a re-read would take back what she is typing";
const PARENT = "its parent listens and hands it a new key or re-runs its load";
const LOOKUP = "a list of choices for a form (funds, campaigns, groups), read when the form opens";
const ALLOWED = require("./live-reads-allowed.json");

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!["node_modules", "__tests__", "ops"].includes(e.name)) walk(p, out); }
    else if (/\.jsx$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}
// [{ key: "file#Component", reads: [path] }]. `src` (optional) replaces a file's text, so a suite can plant a defect.
function deaf(src = {}) {
  const out = [];
  const files = [...new Set([...walk(SRC).map(f => path.relative(SRC, f).split(path.sep).join("/")), ...Object.keys(src)])].sort();
  for (const rel of files) {
    const text = rel in src ? src[rel] : fs.readFileSync(path.join(SRC, rel), "utf8");
    const cuts = [...text.matchAll(TOP)].map(m => [m.index, m[1] || m[2]]);
    cuts.forEach(([at, name], i) => {
      const body = text.slice(at, i + 1 < cuts.length ? cuts[i + 1][0] : text.length);
      if (HOOK.test(body) || !/\buseEffect\(/.test(body)) return;
      const reads = [];
      for (const m of body.matchAll(/\bapiFetch\(\s*([`"'])([^`"']*)\1([^)]{0,160})/g)) {
        if (/method\s*:\s*["'`](?!GET)/.test(m[3])) continue;
        if (DATA.test(m[2]) && !FINDER.test(m[2])) reads.push(m[2]);
      }
      if (reads.length) out.push({ key: `${rel}#${name}`, reads: [...new Set(reads)] });
    });
  }
  return out;
}
function problems(src = {}, { allowed = ALLOWED } = {}) {
  const found = deaf(src), now = new Set(found.map(f => f.key));
  const why = { own: OWN, parent: PARENT, lookup: LOOKUP };
  return [...found.filter(f => !allowed[f.key]).map(f => `${f.key} reads ${f.reads.join(", ")} when it opens and listens for no change: what it shows stays as it was after the next save or delete. Read it through client/src/lib/liveRead.js (useLive / useLiveRev) and name it in lib/surfaces.js`),
    ...Object.keys(allowed).filter(k => !now.has(k)).map(k => `${k} is on scripts/ci/live-reads-allowed.json but listens now, or is gone: take it off`),
    ...Object.entries(allowed).filter(([, v]) => !why[v] && String(v).length < 20).map(([k]) => `${k}: say why it can't go stale`)];
}
module.exports = { deaf, problems };
if (require.main === module) { const p = problems(); p.forEach(x => console.log(x)); console.log(p.length ? `${p.length} problem(s)` : "live reads: every list and count listens"); process.exit(p.length ? 1 : 0); }
