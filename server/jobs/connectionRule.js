// server/jobs/connectionRule.js · FIX-149. A BACKGROUND JOB HOLDS ONE CONNECTION AND ASKS FOR AT MOST ONE MORE.
//
// The worker has DB_POOL_MAX connections (5) and runs at most one job fewer than that. A job may keep one connection (a
// lock, a transaction) while it asks for another to do its work. Then, whatever the jobs are, one connection is always
// free or in the hands of work that needs no more, so something always finishes. Two kept while a third is asked for
// breaks that: every connection can end up kept by work waiting for one more, and nothing in the background moves again
// until a restart (two organizations making year-end statements at once did exactly that).
//
// Several at once inside ONE job count together: four lanes that each keep a connection and ask for another are four.
// A connection whose work asks for nothing more (withPinnedLock, withPinnedClient, a plain transaction) doesn't count:
// it always comes back.
//
// THE COUNT IS TEST MODE ONLY. counted() gives server/db/query.js its LIMITS with the count in it, or, outside TEST_MODE, the very
// same LIMITS. A job past the rule says so once per place in its log, "[conn-rule] ...", and
// tests/fix149-background-work.test.js fails on that line. STEWARD_CONN_RULE_LOG=<file> also writes each to a file.
"use strict";
const { AsyncLocalStorage } = require("async_hooks");

const ON = process.env.TEST_MODE === "1";
const jobs = new AsyncLocalStorage();    // { name, asking: Set of kept connections whose work has asked for another }
const kept = new AsyncLocalStorage();    // the innermost connection kept around this code: { open, up }
const said = new Set();

const asJob = (name, fn) => jobs.run({ name, asking: new Set() }, fn);
const inJob = () => !!jobs.getStore();   // query.js: a job's locks share the connection it already keeps

async function holding(fn) {
  const job = jobs.getStore();
  if (!job) return fn();
  const mine = { open: true, up: kept.getStore() };
  try { return await kept.run(mine, fn); } finally { mine.open = false; job.asking.delete(mine); }
}

function asks() {
  const job = jobs.getStore();
  if (!job) return;
  let nested = false;
  for (let k = kept.getStore(); k; k = k.up) if (k.open) { job.asking.add(k); nested = true; }
  if (nested && job.asking.size > 1) say(job);
}

function say(job) {
  const at = new Error().stack.split("\n").slice(3).filter(l => !/node:|node_modules|connectionRule|db\/(query|pool|jobActor)\.js/.test(l))
    .slice(0, 5).map(l => (/((?:server|routes|shared|tests)\/[\w./-]+:\d+)/.exec(l) || [])[1]).filter(Boolean).join(" < ");
  const key = `${job.name}|${at}`;
  if (said.has(key)) return;
  said.add(key);
  const line = `[conn-rule] job ${job.name} kept ${job.asking.size} connections and asked for another: ${at}`;
  console.error(line);
  if (process.env.STEWARD_CONN_RULE_LOG) require("fs").appendFileSync(process.env.STEWARD_CONN_RULE_LOG, line + "\n");
}

// LIMITS and the one-statement helper, counted. Only the main pool counts: the set-wise pool's reads keep nothing else.
function counted(limits, pool, once) {
  if (!ON) return { limits, once };
  return {
    limits: { ...limits,
      checkout: p => { if (p === pool) asks(); return limits.checkout(p); },
      holding: (fn, client) => limits.holding(() => holding(fn), client) },
    once: (p, ...a) => { if (p === pool) asks(); return once(p, ...a); },
  };
}

module.exports = { asJob, inJob, counted };
