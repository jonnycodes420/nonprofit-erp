// scripts/ci/gate-verdict.js · SIGNAL-1. GREEN MEANS EVERY SUITE IN EVERY SHARD PASSED THE FIRST TIME.
//
// The one function that decides the merge report. Pure: it is handed what the
// shards said and what their jobs did, and returns the verdict. The CLI that
// gathers those (scripts/ci/merge-report.js) and tests/signal1-gate.test.js
// both call it.
//
// RED, by name, when any of these is true (a quarantined suite's own failure
// is reported yellow instead, tests/lib/quarantine.js):
//   · FAIL     a suite failed (its last line)
//   · RETRY    a suite passed only on its retry (FLAKE-4 still runs the retry;
//              the pass no longer counts). The first run's last line is shown.
//   · DEAD     a shard's latest run left no result, said it did not run, or its
//              JOB did not end in success even though its result file reads
//              fine. Every shard's exit is counted, not only its file.
//   · NUMBERS  a shard's after-battery check (NUMBERS-6) found a stale total
//   · ONCE     a suite in this tree did not run exactly once across the shards
//   · LANE     the plan is not this run's lane, or left out a suite the lane requires (LANES-1)
//   · QUARANTINE  tests/quarantine.json has an entry it refuses
//
// RE-RUNS. "Re-run failed jobs" makes a new attempt of the same run, and until
// SIGNAL-1 the gate read only the newest attempt's files, so a red shard that
// went green on its second go left no trace (run 47675048646: shard 4's
// after-battery check found org_race1's stored total wrong, the job was re-run,
// and the PR merged). Now every run of every shard counts: a suite that failed
// or needed its retry in an EARLIER attempt is red too, with the attempt named.
// An earlier attempt whose shard died before any suite ran (a setup step, a
// server that never started) is noted and does not gate: no suite had a first
// run there. One that died inside the battery step with no result is red,
// because suites ran there and nobody knows how they did. The one exception (CI-SPEED-2): "Re-run all jobs"
// deletes the earlier attempt's files, so a shard whose job ended in success in an attempt whose own `test`
// ended in success is noted. That report had read every suite; a dead, red or retried one would have made it red.
//
//   verdict({ want, shards, runs, quarantine, quarantineProblems, shardJobsResult })
//     want      the suite names this tree has (tests/lib/suites.js discover().run)
//     shards    how many shards the plan has
//     runs      { [n]: [{ attempt, result: <shard-n.json>|null, job: { conclusion, failedStep }|null, testWas }] }
//               oldest first; the last is the shard's latest run
//     quarantine          Map(suite → entry), the ACTIVE entries for today
//     quarantineProblems  refused entries (each is red)
//     shardJobsResult     the matrix's own result (needs.shard.result), a backstop
//                         for when the jobs could not be read
//   → { green, reds: [{ kind, shard, attempt, suite, line }], quarantined: [...], notes: [...], suites, firstTime }
const { ranOnce } = require("../../tests/lib/shardResults");

const BATTERY_STEP = /battery/i;

function verdict({ want = [], shards = 6, runs = {}, quarantine = new Map(), quarantineProblems = [], shardJobsResult = "", lane = "full", planProblems = [] } = {}) {
  const reds = [], quarantined = [], notes = [];
  const latestSuites = [];
  let jobsKnown = false;
  const at = (run, latest) => (latest ? "" : `attempt ${run.attempt}: `);

  const judgeSuites = (n, run, latest) => {
    for (const s of run.result.suites || []) {
      if (s.missing) continue;
      let kind = null, line = "";
      if (s.rc !== 0) {
        kind = "FAIL";
        line = `${s.name} failed: ${s.last || "(no last line)"}` + (s.err ? `. ${s.err}` : "") + (s.tries > 1 && s.firstErr && s.firstErr !== s.err ? ` (first run: ${s.firstErr})` : "");
      } else if ((s.tries || 1) > 1 || s.flaky === true) {
        kind = "RETRY";
        line = `${s.name} passed only on its retry. First run: ${s.firstLast || "(no last line)"}${s.firstErr ? `. ${s.firstErr}` : ""}`;
      }
      if (!kind) continue;
      const q = quarantine.get(s.name);
      const row = { kind, shard: n, attempt: run.attempt, suite: s.name, line: `${at(run, latest)}${line}` };
      if (q) quarantined.push({ ...row, cause: q.cause, until: q.until });
      else reds.push(row);
    }
    if (run.result.numbers && run.result.numbers.rc !== 0)
      reds.push({ kind: "NUMBERS", shard: n, attempt: run.attempt, suite: null, line: `${at(run, latest)}shard ${n}'s after-battery check: ${run.result.numbers.last}` });
  };

  for (let n = 1; n <= shards; n++) {
    const list = runs[n] || [];
    if (!list.length) { reds.push({ kind: "DEAD", shard: n, attempt: null, suite: null, line: `shard ${n} produced no result at all` }); continue; }
    list.forEach((run, i) => {
      const latest = i === list.length - 1;
      const job = run.job || null;
      if (job) jobsKnown = true;
      const how = job ? ` (its job ended ${job.conclusion || "unknown"}${job.failedStep ? ` at "${job.failedStep}"` : ""})` : "";
      if (!run.result) {
        if (latest) reds.push({ kind: "DEAD", shard: n, attempt: run.attempt, suite: null, line: `shard ${n} produced no result${how}` });
        else if (job && job.failedStep && !BATTERY_STEP.test(job.failedStep))
          notes.push(`attempt ${run.attempt}: shard ${n} stopped at "${job.failedStep}" before any suite ran; not counted`);
        // Its files went with "Re-run all jobs", after this same gate had read them and passed that attempt.
        else if (run.testWas === "success" && job && job.conclusion === "success")
          notes.push(`attempt ${run.attempt}: shard ${n} was green in that attempt's own report; GitHub deleted its files when every job was re-run`);
        else reds.push({ kind: "DEAD", shard: n, attempt: run.attempt, suite: null, line: `attempt ${run.attempt}: shard ${n} died inside the battery and left no result${how}` });
        return;
      }
      if (run.result.error) {
        if (latest) reds.push({ kind: "DEAD", shard: n, attempt: run.attempt, suite: null, line: `shard ${n} did not run: ${run.result.error}` });
        else notes.push(`attempt ${run.attempt}: shard ${n} did not run (${run.result.error}); no suite ran, not counted`);
        return;
      }
      judgeSuites(n, run, latest);
      if (latest) {
        for (const s of run.result.suites || []) latestSuites.push({ ...s, shard: n });
        if (job && job.conclusion && job.conclusion !== "success")
          reds.push({ kind: "DEAD", shard: n, attempt: run.attempt, suite: null, line: `shard ${n}'s job ended ${job.conclusion}${job.failedStep ? ` at "${job.failedStep}"` : ""}, though its result file was written` });
      }
    });
  }

  // Every suite in this tree ran exactly once across the latest runs. Only
  // asked when every shard left a result: a dead shard is already red, and
  // listing its sixty suites as "never ran" would bury the one line that matters.
  if (!reds.some(r => r.kind === "DEAD" && !r.line.startsWith("attempt ")))
    for (const p of ranOnce(want, latestSuites)) reds.push({ kind: "ONCE", shard: null, attempt: null, suite: p.split(" ")[0], line: p });

  for (const p of planProblems) reds.push({ kind: "LANE", shard: null, attempt: null, suite: null, line: p });   // LANES-1
  for (const p of quarantineProblems) reds.push({ kind: "QUARANTINE", shard: null, attempt: null, suite: null, line: p });

  // The backstop: the matrix says a shard job failed, the jobs could not be
  // read, and nothing above explains it. Never green on that.
  if (!jobsKnown && shardJobsResult && shardJobsResult !== "success" && !reds.length)
    reds.push({ kind: "DEAD", shard: null, attempt: null, suite: null, line: `a shard job ended ${shardJobsResult} and no shard's result explains it` });

  const ranSuites = latestSuites.filter(s => !s.missing);
  const firstTime = ranSuites.filter(s => s.rc === 0 && (s.tries || 1) === 1 && s.flaky !== true).length;
  return { green: reds.length === 0, reds, quarantined, notes, suites: ranSuites.length, firstTime, lane };
}

// The report, as markdown: the step summary and the PR comment.
function markdown(v, { runUrl = "" } = {}) {
  const out = [];
  if (v.green) out.push(v.quarantined.length
    ? `**test: GREEN.** ${v.firstTime} of ${v.suites} suites passed on their first run; ${v.quarantined.length} quarantined (below) did not gate.`
    : `**test: GREEN.** All ${v.suites} suites passed on their first run, in every shard.`);
  else out.push(`**test: RED, not green.** ${v.reds.length} thing${v.reds.length === 1 ? "" : "s"} failed. ${v.firstTime} of ${v.suites} suites passed on their first run.`);
  if (v.lane && v.lane !== "full") out.push("", `Lane \`${v.lane}\`: the battery's other suites run on main, after the merge.`);
  if (v.reds.length) {
    out.push("", "| | shard | what |", "|---|---|---|");
    for (const r of v.reds) out.push(`| ${r.kind} | ${r.shard ?? "·"} | ${String(r.line).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ")} |`);
    out.push("", "A pass on the retry, a re-run of a failed job, or a shard that left no result does not make this green. Fix the suite, or quarantine it with its cause and a date (`tests/quarantine.json`).");
  }
  if (v.quarantined.length) {
    out.push("", `Quarantined (reported, not gating):`);
    for (const q of v.quarantined) out.push(`- ${q.kind} ${q.line}. Cause: ${q.cause}. Gates again on ${q.until}.`);
  }
  if (v.notes.length) { out.push(""); for (const n of v.notes) out.push(`- note: ${n}`); }
  if (runUrl) out.push("", `Logs: ${runUrl} (artifact \`shard-<n>\`; \`<suite>.try1.log\` is a retried suite's first run).`);
  return out.join("\n") + "\n";
}

module.exports = { verdict, markdown, BATTERY_STEP };
