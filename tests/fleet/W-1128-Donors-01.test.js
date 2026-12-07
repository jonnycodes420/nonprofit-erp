// fleet: "Epsilon's thank-you banner thanks a $100 gift on Oct 27, 2026 while his sidebar Next step names a $100 gift on Sep 27, 2025."
// fixed by: NUMBERS-11
// inputs: a profile's thank-you banner and its rail's Next step, with two unthanked // fixed by: NUMBERS-1100 gifts a year apart (made-up data in the test's own org)
//
// Epsilon-shaped, made up: $100 a year ago, which opened the thank-you step, and $100 since, neither thanked. The
// profile's thank-you line (/insights/donor's `after`) names the same gift as the rail's open thank-you step. Before
// NUMBERS-11 the banner took the newest unthanked gift and the rail the step's own; since HONEST-9 both take the newest.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1128d01";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1128-Donors-01 (test)");
  const eid = await person(tok, "Epsilon Varga");
  await give(tok, eid, { amount: 100, date: dayOffset(-427), paymentMethod: "check" });
  await give(tok, eid, { amount: 100, date: dayOffset(-32), paymentMethod: "check" });
  const [th] = await q(`SELECT opening_gift_id FROM threads WHERE org_id = $1 AND donor_id = $2 AND closed_at IS NULL`, [ORG, eid]);
  const [first] = await q(`SELECT id FROM gifts WHERE org_id = $1 AND donor_id = $2 ORDER BY date ASC LIMIT 1`, [ORG, eid]);
  ok("the rail's open thank-you step opened on the first $100 gift", !!th && th.opening_gift_id === first.id, [th, first]);
  const em = (await api("GET", `/insights/donor/${eid}`, tok)).body || {};
  // HONEST-9 item 6 turned the rule round: the rail's thank-you step names the newest gift still waiting, and the
  // profile's thank-you line names that same gift. Still one step about one gift.
  const [newest] = await q(`SELECT id FROM gifts WHERE org_id = $1 AND donor_id = $2 ORDER BY date DESC LIMIT 1`, [ORG, eid]);
  const rail = ((await api("GET", `/threads?donorId=${eid}&scope=all`, tok)).body || {}).list || [];
  const step = rail.find(it => it.kind === "thread" && it.lastTouch && it.lastTouch.kind === "gift");
  ok("the rail's thank-you step names the newest gift still waiting", !!step && step.lastTouch.ref.id === newest.id, step && step.lastTouch);
  ok("the profile's thank-you line names that same gift", !!em.after && !!step && em.after.giftId === step.lastTouch.ref.id, [em.after && em.after.giftId, step && step.lastTouch.ref.id]);
});
