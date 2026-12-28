#!/usr/bin/env node
// scripts/ci/flaky-week.js · FLAKE-4. THE NEXT FLAKE BUILD'S INPUT.
//
// The nightly (.github/workflows/flaky-nightly.yml) downloads every CI run's
// flaky.json from the last seven days into <dir>/<run id>/flaky.json; this
// counts, per suite, the RUNS in which it passed only on its retry, and lists
// every suite at --min or more (default 3). One run counts once, however many
// shards named it.
//
//   node scripts/ci/flaky-week.js --in <dir> [--min 3] [--days 7] [--now <ISO>] [--out <file.md>]
//
//   --nights <nights.json>   FIX-129: the last night's two shuffled batteries (scripts/ci/battery-nightly.js), said above the list
//
// Prints the list (markdown). Never a gate: it always exits 0.
const fs = require("fs");
const path = require("path");

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf("--" + n); return i === -1 ? d : argv[i + 1]; };

function filesUnder(dir) {
  const out = [];
  const walk = d => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name === "flaky.json") out.push(p);
    }
  };
  walk(dir);
  return out;
}

function tally(reports, { min = 3, days = 7, now = Date.now() } = {}) {
  const since = now - days * 86400e3;
  const by = new Map();
  for (const r of reports) {
    const at = Date.parse(r.at || "");
    if (!Number.isFinite(at) || at < since || at > now + 3600e3) continue;
    const runKey = r.run || r.__file || at;
    for (const s of new Set((r.suites || []).map(x => x.name))) {
      const e = by.get(s) || { name: s, runs: new Set(), lastLines: [] };
      e.runs.add(String(runKey));
      const one = (r.suites || []).find(x => x.name === s);
      if (one && one.firstLast) e.lastLines.push(one.firstLast);
      by.set(s, e);
    }
  }
  return [...by.values()]
    .map(e => ({ name: e.name, times: e.runs.size, runs: [...e.runs].sort(), lastLines: [...new Set(e.lastLines)].slice(0, 3) }))
    .filter(e => e.times >= min)
    .sort((a, b) => b.times - a.times || a.name.localeCompare(b.name));
}

function markdown(list, { min, days }) {
  if (!list.length) return `No suite passed only on its retry ${min}+ times in the last ${days} days.\n`;
  return [
    `**Suites flaky ${min}+ times in ${days} days** (FLAKE-4): the next FLAKE build's input.`,
    "Each count is CI runs in which the suite failed once and passed on its retry.",
    "",
    ...list.map(e => `- \`${e.name}\`: ${e.times} runs (${e.runs.join(", ")})` + (e.lastLines.length ? `. First-run last lines: ${e.lastLines.map(l => "`" + l.replace(/`/g, "'") + "`").join(" · ")}` : "")),
  ].join("\n") + "\n";
}

// FIX-129 · what the two overnight batteries said: that they ran, in which order, and what failed in each.
function nightMarkdown(night) {
  if (!night) return "**Overnight battery:** no record of one yet.\n";
  const day = String(night.at || "").slice(0, 10), rows = [];
  for (const r of night.runs || []) {
    const url = process.env.GITHUB_REPOSITORY ? ` ([run](https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${r.run}))` : "";
    rows.push(`- Order ${r.order} on ${String(r.sha || "").slice(0, 7)}: ${r.conclusion === "success" && !r.reds.length ? "every suite passed on its first run" : r.conclusion}${url}`);
    for (const x of r.reds) rows.push(`  - ${x.suite ? `\`${x.suite}\` ` : ""}${String(x.kind || "").toLowerCase()}: ${String(x.line).replace(/\s+/g, " ")}`);
  }
  return [`**Overnight battery, ${day} (UTC)** (FIX-129): main, whole, once in each order below.`, ...(rows.length ? rows : ["- It did not run."]), ...(night.note ? [night.note] : []),
    "To run an order again: `gh workflow run battery-nightly.yml -f orders=<order>`."].join("\n") + "\n";
}

if (require.main === module) {
  const IN = flag("in", "/tmp/flaky-week");
  const min = Number(flag("min", "3"));
  const days = Number(flag("days", "7"));
  const now = flag("now", "") ? Date.parse(flag("now")) : Date.now();
  const reports = [];
  for (const f of filesUnder(IN)) {
    try { reports.push({ ...JSON.parse(fs.readFileSync(f, "utf8")), __file: f }); } catch { /* a torn download is skipped */ }
  }
  const nights = flag("nights", "");
  let night = null;
  if (nights) { try { night = JSON.parse(fs.readFileSync(nights, "utf8")); } catch { /* no night on record */ } }
  const md = (nights ? nightMarkdown(night) + "\n" : "") + markdown(tally(reports, { min, days, now }), { min, days });
  process.stdout.write(md);
  const OUT = flag("out", "");
  if (OUT) fs.writeFileSync(OUT, md);
}

module.exports = { tally, markdown, filesUnder, nightMarkdown };
