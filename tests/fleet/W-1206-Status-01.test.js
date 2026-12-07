// fleet: "/status syncs have been silent since Nov 28 on staging (7 days, no checks stored Sep 8 to Nov 10); prod /status, read without sign in, shows the same pattern shorter: syncs silent 6 days, last checks Nov 29, gap Sep 8 to 30, and prod shows no Last checked time."
// fixed by: HONEST-8
// inputs: the public /status line for "Stripe gift sync" with a real connection held and its newest real gift 20 days old (the line's own function); the heading over services whose first stored check was Nov 11; the heartbeat two hours and one minute after the last stored check; npm run status's check of the same; the live /status/summary
//
// HONEST-8 item 1. The checks never stopped: staging stored one every minute throughout. On Nov 28 16:11 UTC (staging)
// and Nov 29 (prod) the newest real gift through a Stripe or giving-source connection passed 14 days old, and
// HONEST-4's rule stored each check as "unknown" (nothing measured), which SAFE-3 shows as "Silent". A sync that ran
// and found nothing wrong is now stored "up", its quiet said in words. The days before the first stored check are
// "before checks began", not a stretch nobody checked. With no check stored for two hours the heading says
// "Checks haven't run since <time>" and `npm run status` fails. Red on main: the quiet line stored "unknown", the
// heading called Sep 8 to Nov 10 unchecked, and there was no heartbeat.
"use strict";
const path = require("path");
const { ok, api } = require("../helpers");
const { run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");

const days = (from, to) => { const o = []; for (let d = Date.parse(from + "T00:00:00Z"); d <= Date.parse(to + "T00:00:00Z"); d += 864e5) o.push({ day: new Date(d).toISOString().slice(0, 10), measured: 1440, up: 1440, down: 0 }); return o; };
run(async () => {
  const PF = require(path.join(ROOT, "server", "connections", "proof.js"));
  const SH = require(path.join(ROOT, "server", "admin", "statusHeading.js"));
  const ST = require(path.join(ROOT, "scripts", "ci", "status.js"));
  const now = Date.parse("2026-12-06T15:00:00Z"), last = "2026-12-06";
  const quiet = PF.publicLine({ state: "up", detail: null }, { held: 1, at: new Date(now - 20 * 864e5).toISOString() }, { noun: "Stripe", now });
  // HONEST-9 item 3: stored "quiet" (ran, passed, nothing to measure), which /status shows as working; never "unknown".
  ok("a sync that ran with nothing real in 14 days is stored as a check that ran (quiet), never as nothing measured", quiet.state === "quiet" && /Nothing real came through in the last 14 days/.test(quiet.detail), quiet);
  const down = PF.publicLine({ state: "down", detail: "Stripe did not answer." }, { held: 0, at: null }, { noun: "Stripe", now: Date.parse("2026-12-06T15:00:00Z") });
  ok("a failing check is stored as the failure, never as nothing, even with no live connection held", down.state === "down" && /Stripe did not answer/.test(down.detail), down);

  const svc = ["The app", "Stripe gift sync"].map(label => ({ label, state: "up", days: days("2026-11-11", last), lastMeasuredAt: "2026-12-06T14:59:00Z", firstCheckedAt: "2026-11-11T09:00:00Z" }));
  const h = SH.statusHeading(svc, 0, last, { heartbeat: SH.heartbeatOf("2026-12-06T14:59:00Z", now) });
  ok("days before the first stored check are 'before checks began', never 'no checks stored Sep 8 to Nov 10'",
    h.allClear && !/Sep 8|no checks were stored/i.test(h.h + (h.note || "")) && /Checks began Nov 11/.test(h.note || "") && SH.serviceGapSentence(svc[1], last) === null, h);

  const hb = SH.heartbeatOf("2026-12-06T12:59:00Z", now);
  const stale = SH.statusHeading(svc, 0, last, { heartbeat: hb });
  ok("no check stored for over two hours: the heading says 'Checks haven't run since <time>' first", hb.ok === false && stale.h === "Checks <b>haven't run</b> since Dec 6, 7:59 AM ET." && !stale.allClear, stale);
  ok("an hour and 59 minutes is not stale", SH.heartbeatOf("2026-12-06T13:01:00Z", now).ok === true);

  const sr = ST.statusChecksReport({ lastCheckedAt: "2026-12-06T12:59:00Z" }, now);
  ok("npm run status fails on the same two hours, and passes on a fresh check", sr.ok === false && ST.statusChecksReport({ lastCheckedAt: "2026-12-06T14:59:00Z" }, now).ok === true
    && ST.statusChecksReport({ lastCheckedAt: null }, now).ok === false, sr);

  const s = await api("GET", "/status/summary");
  ok("the live summary carries the heartbeat and when checks began", s.status === 200 && s.body && "heartbeat" in s.body && "checksBegan" in s.body, Object.keys(s.body || {}));
});
