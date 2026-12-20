// FIX-67 item 4 · HOW OFTEN A CHECK RUNS IS READ FROM WHAT IT STORED.
//
// Fleet (Jarvis, 17 to 18 Dec): "/status says each service is checked every minute; its own stored counts say about
// 2,880 a day", about every 30 seconds (the web and the worker each store a round a minute). The Stripe card said
// "every hour" while the guard ran every 20 minutes, and the giving-source sync's "every six hours" was typed, not read.
// Each card's cadence now comes from the spacing of its own stored runs: the status checks for the checks themselves,
// tick_log for the Stripe reconciliation guard and the giving-source sync. One function words them all.
//
// Pure apart from `readCadences`, which is given `query`.
"use strict";

// The usual spacing, in seconds, of stored runs (any order in). Null with fewer than three runs: two points are one
// gap, and one gap is not a habit.
//
// FIX-72 item 3: not the middle gap. The web and the worker each store a round a minute, so the gaps alternate (5 s,
// 55 s, 5 s, …) and the middle one is whichever side has one more: /status said "about every 5 seconds" on prod and
// "about every 25 seconds" on staging over the same two rounds a minute. The spacing is averaged over a few runs at a
// time, which is the same number wherever the rounds fall, and a stretch holding a missed run (more than 1.4 times the
// tight ones) is left out, as before.
function cadenceOf(times) {
  const t = [...new Set((times || []).map(x => new Date(x).getTime()).filter(Number.isFinite))].sort((a, b) => a - b);
  if (t.length < 3) return null;
  const w = t.length > 12 ? 6 : 2;   // six gaps at a time holds whole cycles of one, two or three processes
  const each = [];
  for (let i = w; i < t.length; i++) each.push((t[i] - t[i - w]) / 1000 / w);
  each.sort((a, b) => a - b);
  const tight = each[Math.floor((each.length - 1) / 4)];
  const kept = each.filter(x => x <= tight * 1.4), h = kept.length / 2;
  const m = kept.length % 2 ? kept[Math.floor(h)] : (kept[h - 1] + kept[h]) / 2;
  return m > 0 ? m : null;
}

const unit = (n, one) => (n === 1 ? `every ${one}` : `every ${n} ${one}s`);
// "about every 30 seconds", "about every minute", "about every 20 minutes", "about every 6 hours", or null.
function cadenceWords(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return null;
  if (s < 55) return `about every ${Math.max(5, Math.round(s / 5) * 5)} seconds`;
  if (s < 90) return "about every minute";
  if (s < 55 * 60) return `about ${unit(Math.round(s / 60), "minute")}`;
  if (s < 36 * 3600) return `about ${unit(Math.round(s / 3600), "hour")}`;
  return `about ${unit(Math.round(s / 86400), "day")}`;
}

// What a card says when there are not yet three stored runs to measure from.
const UNMEASURED = "on a schedule not measured yet (fewer than three runs stored)";

// FIX-67 item 4 · THE ONE SENTENCE for quiet and unmeasured days, read by the page's footer and by every card that has
// such a day. A quiet check ran and passed with nothing real to measure: it is working, and counts as working. A check
// that could not measure anything (stored as unknown) is left out; a day with only those is grey and out of the
// percentage, exactly like a day with no checks stored.
const DAY_RULE = "A check that ran and passed with nothing to measure is quiet, and counts as working; a check that measured nothing is left out, so a day with only those is grey and left out of the percentage, the same as a day with no checks stored.";

// Where each card's runs are stored. `checks`: its own status_checks rows. `tick`: the job it reports on.
const RUN_SOURCE = { stripe: { tick: "reconcileStripeVsGifts" }, connections: { tick: "processGivingSources" } };

// { [serviceKey]: seconds|null } for the given keys, plus `checks`: the spacing of the status checks themselves.
async function readCadences(query, keys) {
  const out = {};
  const timesFor = async src => (src.tick
    ? await query(`SELECT started_at AS at FROM tick_log WHERE name = ? ORDER BY started_at DESC LIMIT 50`, [src.tick]).catch(() => [])
    : await query(`SELECT checked_at AS at FROM status_checks WHERE service = ? ORDER BY checked_at DESC LIMIT 200`, [src.service]).catch(() => []));
  for (const k of keys) out[k] = cadenceOf((await timesFor(RUN_SOURCE[k] || { service: k })).map(r => r.at));
  return out;
}

module.exports = { cadenceOf, cadenceWords, readCadences, UNMEASURED, DAY_RULE, RUN_SOURCE };
