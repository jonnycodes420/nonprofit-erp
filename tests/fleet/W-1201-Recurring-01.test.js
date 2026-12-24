// fleet: "Recurring has five conflicting headline sets in the walk org (page MRR $20 and 1 sustainer; Monthly givers report 0; dashboard tile 0 plans and $0; Recurring dashboard $0; Groups monthly givers 2 people, neither of them the sustainer) and the same three unlabeled sets as prior nights in Harborlight (72 and $3,760; 73 and $3,785; 71 and $3,610)."
// fleet: "An offline plan whose next payment (Nov 27) is four days past is 'On track' everywhere ... the Past due filter returns zero rows for it."
// fixed by: NUMBERS-13 item 2
// inputs: an org shaped like the walk org's (one $20 offline monthly sustainer, two people who give about monthly with no
// plan) plus what split Harborlight's three sets: a card plan past due, one paused, one yearly; and offline plans 4 and
// 10 days past their date. Made-up people in the test's own org.
//
// The Recurring page counted card plans charging or past due plus offline plans; the report and the tile counted every
// card plan in every state at its raw amount and no offline plan; the Recurring dashboard counted charging card plans;
// Groups counted people on a running monthly card plan or a monthly gift rhythm. One rule now
// (shared/numbers/recurringPlans.js), and assertSurfacesAgree's numbers13 check holds all five to a key worked by hand.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { assertSurfacesAgree } = require("../lib/surfacesAgree");
const { dayOffset } = require("../clock");

const ORG = "org_fleet_w1201rec";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet Recurring Walk");
  const RUFUS = await person(tok, "Rufus Tallbridge");      // the sustainer: one $20 offline monthly plan
  const MAY = await person(tok, "Maybelle Orchard");        // gives about monthly, no plan
  const IVO = await person(tok, "Ivo Pembrake");            // gives about monthly, no plan
  const CARD = await person(tok, "Clementine Harrowgate");  // card plans
  const LATE = await person(tok, "Lazarus Fenwold");        // offline plans past their date
  for (const who of [MAY, IVO]) for (let k = 1; k <= 7; k++) await give(tok, who, { amount: 30, date: dayOffset(-30 * k), paymentMethod: "Check" });
  const p1 = await api("POST", `/donors/${RUFUS}/offline-plans`, tok, { amount: 20, frequency: "monthly", startDate: dayOffset(20), method: "Check" });
  const p4 = await api("POST", `/donors/${LATE}/offline-plans`, tok, { amount: 40, frequency: "monthly", startDate: dayOffset(-4), method: "Check" });
  const p10 = await api("POST", `/donors/${LATE}/offline-plans`, tok, { amount: 60, frequency: "quarterly", startDate: dayOffset(-10), method: "Cash" });
  ok("the three offline plans are recorded", [p1, p4, p10].every(r => r.status === 201), [p1.status, p4.status, p10.status]);
  const sub = (id, amount, interval, status) => q(`INSERT INTO recurring_subscriptions (id, org_id, donor_id, stripe_subscription_id, amount, interval, status, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`, [id, ORG, CARD, "sub_" + id, amount, interval, status]);
  await sub("rs_w1201_a", 25, "month", "active");
  await sub("rs_w1201_b", 15, "month", "past_due");
  await sub("rs_w1201_c", 50, "month", "paused");
  await sub("rs_w1201_d", 120, "year", "active");
  await sub("rs_w1201_e", 35, "month", "canceled");

  // Running: 2 charging + 1 past due by card, 3 offline = 6 plans; a month: 25 + 15 + 10 + 20 + 40 + 20 = $130.
  const mv = (await api("GET", "/recurring/movement", tok)).body || {};
  ok("the Recurring page: 6 plans running, $130 a month", mv.healthyCount + mv.atRiskCount + mv.offlineCount === 6 && mv.mrr === 130, mv.headline);
  ok("the page's sentence names the parts and what it leaves out", mv.mrrWords === "6 plans running, $130 a month: $50 by card (2 charging, 1 past due), $80 from 3 offline plans recorded by staff. 1 plan paused, not counted.", mv.mrrWords);
  // HONEST-13 item 1 (fleet: "1 plan running, $20 a month" over 28 rows): the page says which of its rows that counts.
  // A declined first payment, and a canceled plan whose person is in the Trash (listed as history) are rows too.
  await sub("rs_w1201_f", 45, "month", "incomplete_expired");
  const GONE = await person(tok, "Quillon Marsh");
  const pg = await api("POST", `/donors/${GONE}/offline-plans`, tok, { amount: 17, frequency: "monthly", startDate: dayOffset(-2), method: "Check" });
  await q(`UPDATE offline_recurring_plans SET status='cancelled', canceled_at=NOW() WHERE org_id=$1 AND donor_id=$2`, [ORG, GONE]);
  await api("DELETE", `/donors/${GONE}`, tok);
  const ro = (await api("GET", "/recurring/roster", tok)).body || {}, rows = ro.subs || [], counted = rows.filter(r => r.counted);
  const perMonth = r => r.amount * ({ year: 1 / 12, quarter: 1 / 3, week: 52 / 12 }[r.interval] || 1);
  ok("HONEST-13: the rows the list marks as counted are the headline's count and its money", pg.status === 201 && rows.length === 10 && counted.length === mv.headline.plans
    && Math.round(counted.reduce((n, r) => n + perMonth(r), 0) * 100) === mv.headline.monthlyCents, { rows: rows.map(r => [r.displayStatus, r.amount, r.interval, r.counted]), headline: mv.headline });
  ok("HONEST-13: one sentence sorts every row it lists", ro.listSentence === "10 plans are listed below: 6 running, counted here, and 1 paused, 2 canceled (1 for somebody in the Trash) and 1 declined before starting, not counted.", ro.listSentence);
  const res = await assertSurfacesAgree(ORG, { token: tok, only: ["numbers13"], soft: true, label: "the walk org's shape" });
  ok("the page, the report, the tile, the Recurring dashboard and Groups give one answer (assertSurfacesAgree numbers13)", res.ok, res.diffs);
  const tile = (await api("GET", "/your-dashboard/preview/recurring", tok)).body || {};
  ok("the tile says running, and that paused plans are not counted (never \"Every monthly plan\")", /running/.test(tile.description || "") && /Paused/.test(tile.description || "") && !/Every monthly plan/.test(JSON.stringify(tile)), tile.description);
  const st = (await api("GET", "/groups/starters/monthly", tok)).body || {};
  ok("Groups' Monthly givers holds the sustainer as well as the two monthly rhythm givers", (st.people || []).some(p => p.id === RUFUS) && [MAY, IVO].every(id => (st.people || []).some(p => p.id === id)), st.people);

  // The late offline plans: 4 days past is Waiting (with why), 10 days past is Past due and the filter finds it.
  const subs = ((await api("GET", "/recurring/roster", tok)).body || {}).subs || [];
  const four = subs.find(s => s.id === (p4.body.id || (p4.body.plan && p4.body.plan.id)));
  const ten = subs.find(s => s.id === (p10.body.id || (p10.body.plan && p10.body.plan.id)));
  ok("4 days past its date: not On track, Waiting, and the sentence says why it is not yet Past due", four && four.displayStatus === "waiting" && /not recorded yet/.test(four.stateSentence) && /past due 7 days after its date/.test(four.stateSentence), four && [four.displayStatus, four.stateSentence]);
  ok("10 days past its date: Past due, so the Past due filter returns it", ten && ten.displayStatus === "past_due" && subs.filter(s => s.displayStatus === "past_due").some(s => s === ten), ten && [ten.displayStatus, ten.stateSentence]);
});
