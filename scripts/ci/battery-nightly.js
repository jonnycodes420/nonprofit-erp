#!/usr/bin/env node
// scripts/ci/battery-nightly.js · FIX-129. TIMING FAULTS ARE FOUND AT NIGHT, NOT ON SOMEBODY'S PULL REQUEST.
//
// A suite that fails one time in twenty was only ever found when it failed on a PR. Once a night, after the staging walk's
// window, .github/workflows/battery-nightly.yml runs this: the whole battery on main twice, one after the other, each in a
// shuffled order of its own (the number is written down, and gives the same order again). Each is a `workflow_dispatch` of
// ci.yml, so it is CI's own battery on CI's own machines and is judged by the same merge report. It gates nothing, deploys
// nothing (every deploy job asks for a push) and comments on no PR.
//
// Before each one it lets any other CI run finish, up to WAIT_MIN; past that it leaves the rest of the night alone and says so.
// It writes nights.json: { at, note, runs: [{ order, run, sha, conclusion, reds: [{ suite, line }] }] }, which
// flaky-nightly.yml puts in the one "Flaky suites (nightly)" issue. Exit 0 whatever the batteries said; 1 only when it
// could not do its own job.
//
//   node scripts/ci/battery-nightly.js --out <file.json>        (GH_TOKEN with actions: write; GITHUB_REPOSITORY)
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const flag = (n, d) => { const i = process.argv.indexOf("--" + n); return i === -1 ? d : process.argv[i + 1]; };
const WAIT_MIN = 60, RUN_MIN = 100, POLL_S = 60;                // a wait for others; one battery, waiting for machines too

// The order of a night, with everything it touches handed in (tests/pipe1-pipeline.test.js runs it on a made-up GitHub):
//   active()        how many other CI runs are going        start(order)   begin one, and say its run id
//   ended(id)       null while going, else its conclusion   reds(id)       what its merge report calls red or flaky
//   pause()         one POLL_S                              now()          ms
async function night({ orders, is }) {
  const out = { at: new Date(is.now()).toISOString(), note: "", runs: [] };
  for (const order of orders) {
    const t0 = is.now();
    let n;
    while ((n = await is.active()) > 0 && is.now() - t0 < WAIT_MIN * 60e3) await is.pause();
    if (n > 0) { out.note = `${out.runs.length ? "The second order was" : "Both orders were"} skipped: ${n} other CI run${n === 1 ? " was" : "s were"} still going after ${WAIT_MIN} minutes, and people's changes come first.`; break; }
    const { id, sha } = await is.start(order), t1 = is.now();
    let conclusion;
    while (!(conclusion = await is.ended(id)) && is.now() - t1 < RUN_MIN * 60e3) await is.pause();
    out.runs.push({ order, run: id, sha, conclusion: conclusion || `still going after ${RUN_MIN} minutes`, reds: conclusion ? await is.reds(id) : [] });
    if (!conclusion) { out.note = "The night stopped there."; break; }
  }
  return out;
}
// Two different numbers from the night's date, so a night can be read back and no two nights are alike.
const ordersFor = ms => { const d = Number(new Date(ms).toISOString().slice(0, 10).replace(/-/g, "")); return [d * 10 + 1, d * 10 + 2]; };

function github() {
  const repo = process.env.GITHUB_REPOSITORY, runs = `repos/${repo}/actions/workflows/ci.yml/runs`;
  const gh = (...a) => execFileSync("gh", ["api", ...a], { encoding: "utf8", maxBuffer: 256 << 20 });
  // One lost connection does not end the night. Never used for the POST, which must not go twice.
  const get = p => { for (let i = 1; ; i++) { try { return JSON.parse(gh(p)); } catch (e) { if (i === 4) throw e; execFileSync("sleep", [String(i * 10)]); } } };
  const wait = s => new Promise(r => setTimeout(r, s * 1000));
  return {
    now: () => Date.now(), pause: () => wait(POLL_S),
    active: () => ["in_progress", "queued", "waiting", "pending"].reduce((n, s) => n + get(`${runs}?status=${s}&per_page=1`).total_count, 0),
    start: async order => {
      gh("-X", "POST", `repos/${repo}/actions/workflows/ci.yml/dispatches`, "-f", "ref=main", "-f", `inputs[shuffle]=${order}`);
      for (let i = 0; i < 20; i++) {
        await wait(6);
        const r = get(`${runs}?event=workflow_dispatch&per_page=10`).workflow_runs.find(x => String(x.display_title).endsWith(`order ${order}`));
        if (r) { console.log(`order ${order}: ${r.html_url}`); return { id: r.id, sha: r.head_sha }; }
      }
      throw new Error(`GitHub never listed the run for order ${order}`);
    },
    ended: id => { const r = get(`repos/${repo}/actions/runs/${id}`); return r.status === "completed" ? r.conclusion : null; },
    reds: id => {
      const a = get(`repos/${repo}/actions/runs/${id}/artifacts?name=merge-report`).artifacts[0];
      if (!a) return [{ suite: "", line: "it left no merge report" }];
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-report-")), zip = path.join(d, "a.zip");
      fs.writeFileSync(zip, execFileSync("gh", ["api", `repos/${repo}/actions/artifacts/${a.id}/zip`], { maxBuffer: 64 << 20 }));
      execFileSync("unzip", ["-oq", zip, "-d", d]);
      return redsOf(JSON.parse(fs.readFileSync(path.join(d, "report.json"), "utf8")));
    },
  };
}
const redsOf = report => [...(report.reds || []), ...(report.quarantined || [])].map(r => ({ suite: r.suite || "", kind: r.kind || "QUARANTINED", line: String(r.line || "").slice(0, 300) }));

if (require.main === module) (async () => {
  const again = (process.env.ORDERS || "").split(/[\s,]+/).filter(s => /^\d{1,9}$/.test(s)).map(Number);   // by hand: these orders, not tonight's
  const out = await night({ orders: again.length ? again : ordersFor(Date.now()), is: github() });
  fs.writeFileSync(flag("out", "nights.json"), JSON.stringify(out, null, 1) + "\n");
  const md = require("./flaky-week").nightMarkdown(out);
  console.log(md); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
})().catch(e => { console.error(`::error::the nightly battery could not run: ${e.message}`); process.exit(1); });
module.exports = { night, ordersFor, redsOf };
