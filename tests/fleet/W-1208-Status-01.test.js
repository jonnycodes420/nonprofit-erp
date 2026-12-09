// fleet: "Stripe gift sync collapsed: Dec 7 29.4% of 2844, Dec 8 0% of 1456 at last read ... Guard text self contradictory: 'found no charge without a gift. A charge reached Stripe without a gift.'"
// fixed by: HONEST-10
// inputs: /status/summary's Stripe gift sync and Other connection syncs cards: Dec 7 at 29.4% of 2,844 checks and Dec 8 at 0% of 1,456, each degraded check storing "A charge reached Stripe without a gift; it is being looked at."; Other connection syncs storing "unknown" ("No live giving-source connection to measure yet.") every minute Nov 29 to Dec 6 while its card said the sync "ran recently without an error"
//
// HONEST-10 item 1. Read on staging by SELECT: the "charge without a gift" was the walker's own $10 monthly test gift,
// recorded by the webhook and then deleted by hand, twice (tests/reconciliation.test.js Scenario 9 fixes the guard).
// The page had two faults of its own, fixed here:
//   - each card's standing sentence stated a RESULT ("found no charge without a gift", "ran recently without an
//     error"), so beside a failing check, or a day that measured nothing, the card said two opposite things;
//   - a bar that dipped said nothing about why. Each dip now carries the share that found it working and what the
//     others stored.
// The planted defect (brief): a family that stores nothing measurable for a day while its text says it ran. Red on
// main: the says sentence claimed "ran recently without an error", the gap sentence said "No checks were stored" over
// days that stored thousands, and there were no dip sentences at all.
"use strict";
const path = require("path");
const { ok, api } = require("../helpers");
const { run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");

run(async () => {
  const D = require(path.join(ROOT, "server", "admin", "statusDips.js"));
  const SH = require(path.join(ROOT, "server", "admin", "statusHeading.js"));
  const last = "2026-12-08";

  // The Stripe card, as staging stored it.
  const stripeDays = [{ day: "2026-12-06", measured: 911, up: 911, down: 0, stored: 2884 },
    { day: "2026-12-07", measured: 2844, up: 837, down: 0, stored: 2892 }, { day: "2026-12-08", measured: 1456, up: 0, down: 0, stored: 1478 }];
  const said = "A charge reached Stripe without a gift; it is being looked at. Last real gift read Dec 7, 8:04 AM ET.";
  const stripeCauses = [{ day: "2026-12-07", state: "degraded", detail: said, n: 2007 }, { day: "2026-12-07", state: "unknown", detail: "Not checked since the last restart.", n: 48 },
    { day: "2026-12-08", state: "degraded", detail: said, n: 1456 }];
  const dips = D.dipsOf(stripeDays, stripeCauses, { lastDay: last });
  ok("Dec 8's dip says 0% of 1,456 and what those checks said", dips[0] && dips[0].words === 'Dec 8: 0% of 1,456 checks found it working; 1,456 said: "A charge reached Stripe without a gift; it is being looked at."', dips);
  ok("Dec 7's dip says 29.4% of 2,844 and names the main reason, not the restart", dips[1] && /^Dec 7: 29\.4% of 2,844 checks found it working; 2,007 said: "A charge reached Stripe/.test(dips[1].words), dips);
  ok("a fully working day has no dip sentence", !dips.some(x => x.day === "2026-12-06"), dips);

  // The planted defect: Other connection syncs stores a check every minute that measures nothing.
  const cDays = [];
  for (let d = Date.parse("2026-11-11T00:00:00Z"); d < Date.parse("2026-11-29T00:00:00Z"); d += 864e5) cDays.push({ day: new Date(d).toISOString().slice(0, 10), measured: 2890, up: 2890, down: 0, stored: 2890 });
  for (let d = Date.parse("2026-11-29T00:00:00Z"); d <= Date.parse("2026-12-06T00:00:00Z"); d += 864e5) cDays.push({ day: new Date(d).toISOString().slice(0, 10), measured: 0, up: 0, down: 0, stored: 2890 });
  cDays.push({ day: "2026-12-07", measured: 1285, up: 1285, down: 0, stored: 2892 }, { day: "2026-12-08", measured: 2899, up: 2899, down: 0, stored: 2899 });
  const cCauses = cDays.filter(d => !d.measured).map(d => ({ day: d.day, state: "unknown", detail: "No live giving-source connection to measure yet.", n: d.stored }));
  const svc = { label: "Other connection syncs", days: cDays, firstCheckedAt: "2026-11-11T09:00:00Z" };
  const cd = D.dipsOf(cDays, cCauses, { lastDay: last });
  ok("a stretch that stored checks but measured nothing is one sentence that says so, with what they said",
    cd.length === 1 && cd[0].words === 'Nov 29 to Dec 6: checks were stored every day and none measured anything; they said: "No live giving-source connection to measure yet."', cd);
  const gap = SH.serviceGapSentence(svc, last);
  ok("the gap sentence never says 'No checks were stored' over days that stored checks", gap === "Checks were stored Nov 29 to Dec 6 but none measured anything, so those days are left out of the percentage.", gap);
  const both = SH.serviceGapSentence({ ...svc, days: cDays.filter(d => d.day < "2026-11-20" || d.day >= "2026-11-25") }, last);
  ok("days with nothing stored and days that measured nothing are each named for what they were",
    both === "No checks were stored Nov 20 to Nov 24, and checks were stored Nov 29 to Dec 6 but none measured anything, so those days are left out of the percentage.", both);

  // The live page: the standing sentences describe the check, and every card carries its dips.
  const s = await api("GET", "/status/summary");
  const by = k => (s.body && s.body.services || []).find(x => x.key === k) || {};
  ok("Stripe gift sync's standing sentence says what the guard compares, never that it found nothing",
    /compares the last three days of Stripe charges/.test(by("stripe").says || "") && !/found no charge/.test(by("stripe").says || ""), by("stripe").says);
  ok("Other connection syncs' standing sentence says what is measured, never that it ran without an error",
    /working means its latest run finished without an error/.test(by("connections").says || "") && !/ran recently/.test(by("connections").says || ""), by("connections").says);
  ok("every card carries its dip sentences (an array, maybe empty)", s.status === 200 && s.body.services.every(x => Array.isArray(x.dips)), s.body && s.body.services && s.body.services.map(x => [x.key, x.dips]));
});
