// fleet: "Home 118 gifts, $88,336.91 waiting since Apr 22, 2025, while Reports Acknowledgment backlog shows 846 rows, $294,777.41 back to Oct 2024."
// fixed by: POLISH-14 (one window; NUMBERS-10 added "Older than the window")
// inputs: Home → Gifts not yet thanked; Reports → Acknowledgment backlog on its default range (made-up data in the test's own org)
//
// Unthanked gifts inside the thank-you window and two long before it. Home's "Gifts not yet thanked", the thank-you
// card's backlog and Reports' Acknowledgment backlog (on its default range) are one count and one total over one
// window, starting on the same day; the report shows the older gifts apart as "Older than the window", and the window
// plus the older figure is every gift still waiting. The fleet saw the report count every gift ever as the backlog.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, person, give, run, cents, wait } = require("./lib/org");

const ORG = "org_fleet_w1125ft7";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1125-Finance-T7 (test)");
  const a = await person(tok, "Marigold Penwarren"), b = await person(tok, "Oswin Calloway"), c = await person(tok, "Perpetua Hollins");
  // Steward started for this org 60 days ago (the window opens on its first person, THANKS-1)
  await q(`UPDATE donors SET created_at = $2::date + time '12:00' WHERE org_id = $1`, [ORG, dayOffset(-60)]);
  await q(`UPDATE orgs SET created_at = $2::date + time '12:00' WHERE id = $1`, [ORG, dayOffset(-60)]);
  await give(tok, a, { amount: 120, date: dayOffset(-5), paymentMethod: "check" });
  await give(tok, b, { amount: 75.5, date: dayOffset(-20), paymentMethod: "check" });
  await give(tok, c, { amount: 300, date: dayOffset(-40), paymentMethod: "check" });
  await give(tok, a, { amount: 50, date: dayOffset(-760), paymentMethod: "check" });
  await give(tok, b, { amount: 40, date: dayOffset(-800), paymentMethod: "check" });
  await wait(500);

  const dash = (await api("GET", "/dashboards/people", tok)).body || {};
  const m = (dash.metrics || []).find(x => x.key === "giftsNotYetThanked") || {};
  const rep = (await api("GET", "/saved-reports/std:ack-backlog/run", tok)).body || {};
  const ty = ((await api("GET", "/thank-yous", tok)).body || {}).backlog || {};
  const since = m.source && m.source.params && m.source.params.since;
  const fig = rep.figures || {};
  ok("Home, the thank-you card and the Acknowledgment backlog start their window on the same day",
    !!since && since === (rep.paging && rep.paging.from) && since === ty.since, [since, rep.paging && rep.paging.from, ty.since]);
  ok("all three count the same gifts waiting (the three inside the window)",
    Number(m.value) === 3 && Number(fig.count && fig.count.value) === 3 && ty.n === 3, [m.value, fig.count && fig.count.value, ty.n]);
  ok("the card and the report total the same dollars, $495.50", ty.cents === 49550 && cents(fig.total && fig.total.value) === 49550, [ty.cents, fig.total && fig.total.value]);
  ok("the report shows the two older gifts apart, as Older than the window, never in the backlog",
    !!fig.older && Number(fig.older.value) === 2, fig.older);
});
