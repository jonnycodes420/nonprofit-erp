// server/perf/poolSignals.js · POOL-2 item 1. WHAT THE WAIT COUNTERS MEAN.
//
// /health.pool carried capWaits as one number counted since boot. On 13-14 Dec
// the fleet read "capWaits 26,316", then "60,597", as an incident. It wasn't one:
// a capWait is a request's own read waiting for one of its own places (the
// PER_REQUEST_MAX connections one request may hold, requestLimits.takePlace),
// and Home's bundles do that thousands of times an hour on a normal night. The
// counters that mean a person was kept waiting are the busy answers (no
// connection within CONNECTION_WAIT_MS, so the screen was told "Steward is
// busy") and the waits that gave up (checkoutTimeouts).
//
// So each counter is reported per minute beside its running total, from a
// sample taken once a minute (no query, the counters only), with one sentence
// that says which is normal and which is a problem.
"use strict";

const KEYS = ["capWaits", "busyAnswers", "checkoutTimeouts", "statementTimeouts"];
const WINDOW_MIN = 15;   // the per-minute rate over the last quarter hour
const samples = [];      // [{ at, capWaits, busyAnswers, ... }], oldest first
let timer = null;

const SENTENCE = "capWaits counts a request's own reads waiting for one of its own connections; thousands a minute on a busy night are normal. "
  + "A problem is busyAnswers or checkoutTimeouts above zero in the last minute: someone was told Steward is busy.";

function sample(stats, at = Date.now()) {
  const s = { at };
  for (const k of KEYS) s[k] = Number(stats[k]) || 0;
  samples.push(s);
  while (samples.length > WINDOW_MIN + 1) samples.shift();
  return s;
}

// Started by the first read of /health, so a process nobody asks about pays nothing.
function start(readStats) {
  if (timer) return;
  sample(readStats());
  timer = setInterval(() => sample(readStats()), 60000);
  if (timer.unref) timer.unref();
}

// The counters now, per minute over the last minute and over the window.
// `now` is the current counters; a counter reset (resetPeaks) reads as zero, never negative.
function read(now, at = Date.now()) {
  const out = { sentence: SENTENCE, perMinute: {}, perMinuteOver: null, total: {} };
  for (const k of KEYS) out.total[k] = Number(now[k]) || 0;
  const last = samples.length ? samples[samples.length - 1] : null;
  const first = samples.length ? samples[0] : null;
  const rate = (from, k) => {
    if (!from || at - from.at < 1000) return null;
    return Math.round(Math.max(0, out.total[k] - from[k]) / ((at - from.at) / 60000) * 10) / 10;
  };
  // The last minute: from the newest sample at least a minute old, else the oldest one.
  const minuteAgo = [...samples].reverse().find(s => at - s.at >= 60000) || first;
  for (const k of KEYS) out.perMinute[k] = rate(minuteAgo, k);
  if (first && last && first !== last) {
    out.perMinuteOver = { minutes: Math.round((at - first.at) / 60000), capWaits: rate(first, "capWaits"), busyAnswers: rate(first, "busyAnswers") };
  }
  const busyNow = (out.perMinute.busyAnswers || 0) + (out.perMinute.checkoutTimeouts || 0);
  out.state = out.perMinute.capWaits == null ? "warming" : busyNow > 0 ? "people waited" : "normal";
  return out;
}

const _reset = () => { samples.length = 0; if (timer) clearInterval(timer); timer = null; };
module.exports = { KEYS, SENTENCE, sample, start, read, _reset };
