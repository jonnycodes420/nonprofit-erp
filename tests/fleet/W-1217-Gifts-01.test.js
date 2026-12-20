// fleet: "A $999,999.99 gift and a $750,000 gift saved with no warning, no confirmation, no sanity check, on every build walked, retested at least twice per segment in segments 1, 2, 6, 9, 12 and 15."
// fixed by: FIX-63
// inputs: an org of 40 gifts up to $24,000 that already holds a confirmed $1,000,000; a scheduled and a refunded $900,000
//
// HONEST-16 asked only of a gift larger than any on file, so one confirmed giant gift switched the question off. The line
// is now ten times the org's usual large gift (giftOutlier.js), whatever is on file. Red on main: 201, no question, at
// every door below.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run, cents } = require("./lib/org");
const { civilDay, dayOffset } = require("../clock");

const ORG = "org_fleet_w1217g1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1217-Gifts-01 (test)");
  const p = await person(tok, "Merriam Recheck");
  for (let i = 0; i < 40; i++) await give(tok, p, { amount: i % 10 === 9 ? 24000 : 25 + i, date: dayOffset(-10 - i) });
  const giant = await give(tok, p, { amount: 1000000, date: dayOffset(-5) });   // give() answers the question and confirms
  await q(`UPDATE gifts SET amount_asked_at=NULL WHERE id=$1`, [giant]);          // saved before anything asked, as the walk org's was
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,scheduled_on,type,created_by) VALUES ('g_w1217s',$1,$2,900000,$3,$3,'cash','system:test')`, [ORG, p, dayOffset(90)]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refunded_in_full,created_by) VALUES ('g_w1217r',$1,$2,900000,$3,'cash',TRUE,'system:test')`, [ORG, p, dayOffset(-4)]);
  const n = async () => Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [ORG]))[0].n);
  const SAID = "This is far larger than this organization's usual large gift ($24,000). Save anyway?";
  const asks = r => r.status === 409 && r.body.code === "far_outside" && r.body.sentence === SAID;
  const form = (amount, extra = {}) => api("POST", `/donors/${p}/gifts`, tok, { amount, date: civilDay(), type: "cash", ...extra });

  const before = await n(), bad = [];
  for (const a of ["9999999", "999999.99", "750000"]) { const r = await form(a); if (!asks(r)) bad.push([a, r.status, r.body && r.body.sentence]); }
  const np = await api("POST", "/gifts/new-person", tok, { person: { firstName: "Pellam", lastName: "Newgrave" }, amount: "750000", date: civilDay(), type: "cash" });
  if (!asks(np)) bad.push(["+ New person", np.status, np.body && np.body.sentence]);
  ok(`$9,999,999, $999,999.99 and $750,000 ask "${SAID}" with a confirmed $1,000,000 on file, on Record a gift and + New person, and write nothing`, !bad.length && (await n()) === before, bad);

  const small = await form("25");
  const gid = small.body && small.body.gift && small.body.gift.id;
  ok("a $25 gift asks nothing", small.status === 201, small.body);
  const up = await api("PUT", `/gifts/${gid}`, tok, { amount: "750000" });
  ok("the same gift edited up to $750,000 asks, and stays $25", asks(up) && cents((await q(`SELECT amount FROM gifts WHERE id=$1`, [gid]))[0].amount) === 2500, up.body);

  const yes = await form("750000", { confirmFarOutside: true }), id = yes.body && yes.body.gift && yes.body.gift.id;
  const next = await form("750000", { confirmOnFile: true });
  const conf = await api("POST", `/gifts/${id}/confirm-amount`, tok);
  const after = await form("750000", { confirmOnFile: true });
  ok("Save anyway saves it, and the next $750,000 still asks, before and after The amount is right", yes.status === 201 && asks(next) && conf.status === 200 && asks(after), { yes: yes.status, next: next.status, after: after.body });

  // Never below $25,000 (LOWEST_LINE): an org whose usual large gift is $75 is asked of no ordinary gift, and its own amount in Settings still wins.
  const SMALL = "org_fleet_w1217g2", st = await freshOrg(SMALL, "Fleet W-1217-Gifts-01 small (test)"), sp = await person(st, "Wendeline Smallcote");
  for (let i = 0; i < 12; i++) await give(st, sp, { amount: 20 + i * 5, date: dayOffset(-10 - i) });
  const typed = amount => api("POST", `/donors/${sp}/gifts`, st, { amount, date: civilDay(), type: "cash" });
  const under = [await typed("1000"), await typed("24999")], at = await typed("25000");
  const set = await api("PUT", "/settings/gift-check", st, { over: "500" }), own = await typed("600");
  ok("a small org's $1,000 and $24,999 ask nothing, its $25,000 asks, and the amount it sets itself ($500) wins", under.every(r => r.status === 201) && at.status === 409 && set.status === 200 && own.status === 409,
    { under: under.map(r => r.status), at: at.status, set: set.status, own: own.status });

  // SPEED-5: the quick answer (giftOutlier.plainlyInside) says "no question" only where the whole reading does too: an org
  // with an amount of its own, one whose usual gifts are known, and a young one with too few to say. Planted: ORG_PATTERN read as 1 → red.
  const GO = require("../../shared/numbers/giftOutlier");
  const qm = (sql, args) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); };
  const YOUNG = "org_fleet_w1217g3", yt = await freshOrg(YOUNG, "Fleet W-1217-Gifts-01 young (test)"), yp = await person(yt, "Orla Newbridge");
  for (let i = 0; i < 4; i++) await give(yt, yp, { amount: 30 + i, date: dayOffset(-10 - i) });
  const wrong = []; let quick = 0;
  for (const [o, who] of [[ORG, p], [SMALL, sp], [YOUNG, yp]]) for (const c of [100, 5000, 49999, 50000, 99999, 600000, 2499999, 2500000, 90000000]) {
    const full = GO.farOutside({ cents: c, ...(await GO.patternOf(qm, o, who)) });
    const fast = await GO.plainlyInside(qm, o, c);
    if (fast) quick++;
    if (fast && full) wrong.push([o, c, full]);
  }
  // quick: the seven amounts under $25,000 in the org with a pattern, and the three under the small org's own $500; none in the young org.
  ok("the quick answer never says no where the whole reading asks, and does answer the ordinary gift", !wrong.length && quick === 10, { wrong, quick });
});
