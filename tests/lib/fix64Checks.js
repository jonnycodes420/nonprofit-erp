// tests/lib/fix64Checks.js · FIX-64 item 5. ONE WINDOW ON EVERY COUNT OF A PERSON'S WAITING GIFTS.
// A part of tests/thanks1-receipt-vs-thanks.test.js (its org, its token). Made-up people.
//
// The fleet (17 Dec): one donor's waiting gifts read 98 on Home, 88 in the profile's Next line, 87 on the rail and in
// Atlas, and only Home's card said which days it counted. And LYBUNT's Last gift showed gifts the profiles did not hold:
// it read the stored summary, which an undo that stopped half way had left behind.
//
// Seen red on main: the Next line named all eight gifts with no count, the rail sent no window, the brief said "And N
// more gifts not yet thanked." with none, and LYBUNT answered the stored date and amount.
"use strict";

async function windows({ ok, api, q, ORG, tok, person, TODAY, dayOffset, ACT }) {
  const pg = (sql, a) => q(sql.replace(/\?/g, (() => { let i = 0; return () => "$" + (++i); })()), a);
  const since = await require("../../shared/numbers/stewardStart").stewardStartFor(pg, ORG);
  const { formatCivil } = require("../../shared/numbers/orgTime");
  const W = `since you started with Steward on ${formatCivil(since)}`;
  const WIN = await person("d_fix64_win", "Winifred Oakhollow");
  const put = (id, amount, date, donor = WIN) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash','check',$6,$7)`,
    [id, ORG, donor, amount, date, ...ACT]);
  // six since the org started (today), two from before it
  for (let i = 0; i < 6; i++) await put("g_fix64_new" + i, 100 + i, TODAY);
  for (const [i, n] of [[0, -40], [1, -60]]) await put("g_fix64_old" + i, 50 + i, dayOffset(n));
  ok("§14 the fixture's old gifts are from before the org started", dayOffset(-40) < since && since <= TODAY, { since, TODAY });

  const after = ((await api("GET", `/insights/donor/${WIN}`, tok)).body || {}).after || {};
  ok("§14 the profile's Next line counts the six since the start, and says so", after.thankWords === `their 6 gifts ${W}`, after.thankWords);
  ok("§14 …with the two older ones counted apart, in words", /2 older gifts from before you started with Steward are not thanked either/.test(after.why || ""), after.why);

  const rail = (await api("GET", `/donors/${WIN}/rail`, tok)).body || {};
  ok("§14 the rail's count is the same six, with the same window", (rail.thankYous || []).length === 6 && rail.thankYousWindow === W, { n: (rail.thankYous || []).length, w: rail.thankYousWindow });

  const brief = await require("../../server/atlas/briefOpen").openItems(pg, ORG, WIN, { today: TODAY, first: "Winifred" });
  const more = (brief.find(x => x.kind === "unthanked" && /^And /.test(x.line)) || {}).line || "";
  ok("§14 Atlas's brief says the same six and the same window", more.includes(`6 gifts ${W}`), more);

  // Home's move: the same words over the same gifts, both windows said.
  const TF = require("../../server/insights/thankFirst");
  const g = (id, cents, date) => ({ id, donorId: WIN, cents, date });
  const gifts = [g("a", 10500, TODAY), g("b", 10400, TODAY), g("c", 10300, TODAY), g("d", 10200, TODAY), g("e", 10100, TODAY), g("f", 10000, TODAY), g("x", 5000, dayOffset(-40)), g("y", 5100, dayOffset(-60))];
  const home = TF.thankWords({ gifts, greet: "Hi Winifred", since }).what;
  ok("§14 Home's move says six since the start and two from before that day", home.startsWith(`6 gifts ${W} and 2 from before that day aren't thanked yet, $716 in all.`), home);

  // LYBUNT's Last gift is the profile's, never the stored summary.
  const LYB = await person("d_fix64_lyb", "Lysander Oakhollow");
  const rep0 = (await api("GET", "/reports/lybunt", tok)).body || {};
  const prior = rep0.priorPeriod || {};
  await put("g_fix64_lyb", 250, prior.to, LYB);
  await q(`UPDATE donors SET total_giving=250, gift_count=1, last_gift_date=$2, last_gift_amount=999 WHERE id=$1`, [LYB, TODAY]);
  // LYBUNT is a stored report (SPEED-5): after a write it may answer with the stored copy, marked stale, while
  // it refreshes (POOL-2, storedServe.js). A busy CI runner got that copy, so read the settled answer.
  let lyb = {};
  for (let i = 0; i < 30; i++) {
    lyb = (await api("GET", "/reports/lybunt", tok)).body || {};
    if (!(lyb.storedAnswer && lyb.storedAnswer.stale)) break;
    await new Promise(r => setTimeout(r, 300));
  }
  const row = (lyb.rows || []).find(r => r.id === LYB) || {};
  ok("§14 LYBUNT's last gift is the gift on the profile, not a stored one nobody gave", row.lastGiftDate === prior.to && Number(row.lastGiftAmount) === 250, { row, want: prior.to });
  for (const id of [WIN, LYB]) { await q("DELETE FROM gifts WHERE org_id=$1 AND donor_id=$2", [ORG, id]); await q("DELETE FROM donors WHERE org_id=$1 AND id=$2", [ORG, id]).catch(() => {}); }
}

module.exports = { windows };
