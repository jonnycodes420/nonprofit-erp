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
const { ok, api, q } = require("../helpers");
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

  // HONEST-12 item 3 (fleet, 10 Dec): "The text says Dec 2 to 5 checks 'were stored every day' while the same days'
  // chart tooltips say 'no checks stored,' for both Stripe gift sync and Other connection syncs." The bar's words now
  // come from the same reading of the day's row as the dip sentence (statusDips.barWords), sent with the day. Red on
  // main: no barWords, and the page drew "no checks stored" for any day that measured nothing.
  ok("HONEST-12: a day that stored checks and measured nothing reads as stored on its bar, as its sentence says",
    typeof D.barWords === "function" && D.barWords({ day: "2026-12-02", measured: 0, up: 0, down: 0, stored: 2880 }) === "2,880 checks stored, none measured anything",
    typeof D.barWords === "function" && D.barWords({ day: "2026-12-02", measured: 0, up: 0, down: 0, stored: 2880 }));
  ok("HONEST-12: every blank day in a stretch the sentence names has a bar that says checks were stored",
    typeof D.barWords === "function" && cDays.filter(d => d.day >= "2026-11-29" && d.day <= "2026-12-06").every(d => /checks stored, none measured/.test(D.barWords(d))));
  ok("HONEST-12: a measured day's bar reads the dip sentence's own percentage; an empty day says none was stored",
    typeof D.barWords === "function" && D.barWords(stripeDays[1]) === "29.4% of 2,844 checks working" && D.barWords({ day: "2026-12-01", measured: 0, up: 0, stored: 0 }) === "no checks stored");
  const pageSrc = require("fs").readFileSync(path.join(ROOT, "client", "src", "marketing", "pages", "trust.jsx"), "utf8");
  ok("HONEST-12: the /status page draws each bar's words as the server sends them, never from `measured` alone",
    /x && x\.words \? `\$\{fmtDay\(day\)\}: \$\{x\.words\}`/.test(pageSrc) && !/x && x\.measured \? `\$\{fmtDay/.test(pageSrc));

  // The live page: the standing sentences describe the check, and every card carries its dips.
  // HONEST-12 item 3, through the route: one day of Other connection syncs that stored checks and measured nothing
  // (40 Eastern days back, FIX-89 item 3, so no other day of the window is touched), removed again below.
  const MARK = "HONEST-12 fleet test: nothing to measure.";
  await q(`INSERT INTO status_checks (service, state, detail, checked_at)
           SELECT 'connections', 'unknown', $1, (date_trunc('day', NOW() AT TIME ZONE 'America/New_York') - INTERVAL '40 days') AT TIME ZONE 'America/New_York' + (n || ' minutes')::interval
             FROM generate_series(1, 3) n`, [MARK]);
  const blankDay = (await q(`SELECT TO_CHAR((NOW() AT TIME ZONE 'America/New_York') - INTERVAL '40 days', 'YYYY-MM-DD') AS d`))[0].d;
  const s = await api("GET", "/status/summary").finally(() => q(`DELETE FROM status_checks WHERE detail = $1`, [MARK]));
  const blankRow = ((((s.body && s.body.services) || []).find(x => x.key === "connections") || {}).days || []).find(d => d.day === blankDay);
  ok("HONEST-12: /status/summary sends that day's bar as stored, not as 'no checks stored'",
    !!blankRow && blankRow.measured === 0 && Number(blankRow.stored) >= 3 && /^\d+ checks stored, none measured anything$/.test(blankRow.words || ""), blankRow);
  const by = k => (s.body && s.body.services || []).find(x => x.key === k) || {};
  ok("Stripe gift sync's standing sentence says what the guard compares, never that it found nothing",
    /compares the last three days of Stripe charges/.test(by("stripe").says || "") && !/found no charge/.test(by("stripe").says || ""), by("stripe").says);
  ok("Other connection syncs' standing sentence says what is measured, never that it ran without an error",
    /working means its latest run finished without an error/.test(by("connections").says || "") && !/ran recently/.test(by("connections").says || ""), by("connections").says);
  ok("HONEST-12: every stored day on every card carries its bar's words", s.status === 200 && s.body.services.every(x => (x.days || []).every(d => typeof d.words === "string" && d.words)),
    s.body && s.body.services && s.body.services.map(x => [x.key, (x.days || []).slice(-2)]));
  ok("every card carries its dip sentences (an array, maybe empty)", s.status === 200 && s.body.services.every(x => Array.isArray(x.dips)), s.body && s.body.services && s.body.services.map(x => [x.key, x.dips]));
  // FIX-67 item 4 (FIX-67-F7, Jarvis 17 to 18 Dec): "/status says checked every minute while its own stored counts say
  // about 2,880 a day" (every 30 seconds: the web and the worker each store a round a minute), and the Stripe card said
  // "every hour" over a guard that runs every 20 minutes. Each cadence is now measured from the stored runs
  // (server/admin/statusCadence.js). Red on main: no statusCadence module, the lede typed "every minute", the cards
  // typed "every minute" / "Every hour" / "Every six hours".
  const fs = require("fs");
  const cadFile = path.join(ROOT, "server", "admin", "statusCadence.js");
  ok("FIX-67: the cadence module exists", fs.existsSync(cadFile));
  if (fs.existsSync(cadFile)) {
    const C = require(cadFile);
    const at = (n, sec) => Array.from({ length: n }, (_, i) => new Date(Date.parse("2026-12-17T00:00:00Z") + i * sec * 1000).toISOString());
    ok("FIX-67: 2,880 checks a day reads as about every 30 seconds", C.cadenceWords(C.cadenceOf(at(2880, 30))) === "about every 30 seconds", C.cadenceWords(C.cadenceOf(at(2880, 30))));
    ok("FIX-67: one a minute is about every minute; 20 minutes and six hours are said as they are",
      C.cadenceWords(C.cadenceOf(at(10, 60))) === "about every minute" && C.cadenceWords(C.cadenceOf(at(5, 1200))) === "about every 20 minutes"
      && C.cadenceWords(C.cadenceOf(at(5, 6 * 3600))) === "about every 6 hours" && C.cadenceWords(C.cadenceOf(at(5, 3600))) === "about every hour");
    ok("FIX-67: a missed run does not move the middle gap", C.cadenceWords(C.cadenceOf([...at(6, 1200)].filter((_, i) => i !== 3))) === "about every 20 minutes");
    ok("FIX-67: fewer than three runs is not a cadence", C.cadenceOf(at(2, 30)) === null && C.cadenceWords(null) === null);
  }
  const RMARK = "FIX-67 fleet test: cadence.";
  await q(`INSERT INTO status_checks (service, state, detail, checked_at) SELECT 'app', 'up', $1, NOW() + INTERVAL '1 hour' - (n * INTERVAL '30 seconds') FROM generate_series(0, 7) n`, [RMARK]);
  await q(`INSERT INTO tick_log (id, name, started_at, finished_at, ok, detail) SELECT 'tick_fix67_' || n, 'reconcileStripeVsGifts', NOW() + INTERVAL '2 days' - (n * INTERVAL '20 minutes'), NOW() + INTERVAL '2 days' - (n * INTERVAL '20 minutes'), TRUE, $1 FROM generate_series(0, 5) n`, [RMARK]);
  const c = await api("GET", "/status/summary").finally(async () => {
    await q(`DELETE FROM status_checks WHERE detail = $1`, [RMARK]);
    await q(`DELETE FROM tick_log WHERE detail = $1`, [RMARK]);
  });
  const cby = k => (c.body && c.body.services || []).find(x => x.key === k) || {};
  ok("FIX-67: the page's lede reads the checks' measured spacing", c.body && c.body.checksCadence === "about every 30 seconds", c.body && c.body.checksCadence);
  ok("FIX-67: the app card says how often it was checked, from its stored checks", /checked about every 30 seconds\./.test(cby("app").says || ""), cby("app").says);
  ok("FIX-67: the Stripe card says the guard's real cadence, never a typed 'every hour'",
    /running about every 20 minutes/.test(cby("stripe").says || "") && !/every hour|every minute/i.test(cby("stripe").says || ""), cby("stripe").says);
  ok("FIX-67: no card types a cadence", (c.body && c.body.services || []).every(x => !/every minute|Every hour|Every six hours/.test(x.says || "")), (c.body && c.body.services || []).map(x => x.says));
  const leSrc = fs.readFileSync(path.join(ROOT, "client", "src", "marketing", "pages", "trust.jsx"), "utf8");
  ok("FIX-67: the /status page types no cadence of its own", !/checked every minute/.test(leSrc) && /checksCadence/.test(leSrc));
  ok("FIX-67: the footer and the cards say quiet and unmeasured days by one sentence",
    !!(c.body && c.body.dayRule) && (c.body.sentence || "").includes(c.body.dayRule)
    && (c.body.services || []).every(x => x.dayRule == null || x.dayRule === c.body.dayRule)
    && /dayRule/.test(leSrc), c.body && [c.body.sentence, c.body.dayRule]);
});
