// fleet: "$750,000 (waves 86, 127), $999,999.99 (waves 16, 213) save with no warning. The $999,999.99 save also wrote two identical Audit rows for one save (wave 217) and immediately suggested a $1,499,000 ask (waves 213, 219)."
// fixed by: HONEST-16
// inputs: an org whose largest gift is $146,425; $999,999.99 typed for somebody new, Save anyway, then The amount is right
//
// The question asked from ten times the org's largest gift EVER, so $999,999.99 sat under a $1,464,250 line, and each fake
// gift saved raised the line for the next. The line was then ten times the largest of the last 3 years;
// since FIX-63 it is ten times the usual large gift (the 95th percentile), whatever is on file.
// Red on main: 201 with no question; the saved gift sets the ask; there is no confirm.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run, cents } = require("./lib/org");
const { civilDay, dayOffset } = require("../clock");

const ORG = "org_fleet_w1216g1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1216-Gifts-01 (test)");
  const old = await person(tok, "Oldacre Benefactor");
  const amounts = [40, 55, 75, 100, 120, 250, 300, 500, 800, 1200, 10000, 24000];
  for (let i = 0; i < amounts.length; i++) await give(tok, await person(tok, `Pattern Giver${String.fromCharCode(65 + i)}`), { amount: amounts[i], date: dayOffset(-100 - i) });
  await give(tok, old, { amount: 146425, date: dayOffset(-365 * 6) });
  const p = await person(tok, "Merriam Recheck");
  for (const d of [-400, -200]) { const id = await give(tok, p, { amount: 250, date: dayOffset(d) }); await q(`UPDATE gifts SET thanked_at=NOW() WHERE id=$1`, [id]); }
  const n = async () => Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [ORG]))[0].n);
  const ask = async () => (await api("GET", `/donors/${p}/scores`, tok)).body.suggestedAsk;

  const before = await n(), body = { amount: "999999.99", date: civilDay(), type: "cash" };
  const asked = await api("POST", `/donors/${p}/gifts`, tok, body);
  ok("$999,999.99 on an org whose largest is $146,425 asks \"This is far larger than this organization's usual large gift ($10,000). Save anyway?\" and writes nothing",
    asked.status === 409 && asked.body.sentence === "This is far larger than this organization's usual large gift ($10,000). Save anyway?" && (await n()) === before, { status: asked.status, body: asked.body });

  const yes = await api("POST", `/donors/${p}/gifts`, tok, { ...body, confirmFarOutside: true });
  const g = yes.body && yes.body.gift;
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE id=$1`, [g && g.id]);   // thanked, so only the amount holds the ask
  const held = await ask();
  ok("Save anyway saves it, and it feeds no suggested ask: the profile says the amount waits to be confirmed",
    yes.status === 201 && cents(g.amount) === 99999999 && !!held && held.askCents == null && held.hold === "check", { status: yes.status, held });
  const aud = await q(`SELECT action, request_path FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND action='created'`, [ORG, g && g.id]);
  ok("one save is one audit row", aud.length === 1, aud);
  const second = await api("POST", `/donors/${old}/gifts`, tok, { ...body, amount: "900000" });
  ok("the unconfirmed gift does not raise the line: the next $900,000 still asks, against $10,000",
    second.status === 409 && /\(\$10,000\)/.test(second.body.sentence || ""), { status: second.status, body: second.body });

  const c = await api("POST", `/gifts/${g && g.id}/confirm-amount`, tok), c2 = await api("POST", `/gifts/${g && g.id}/confirm-amount`, tok);
  const now = await ask();
  ok("The amount is right: confirmed once, pressed twice, and the ask counts it", c.status === 200 && c2.status === 200 && !!now && now.askCents > 1000000, { c: c.body, now });
  const down = await api("POST", `/donors/${old}/gifts`, tok, { amount: "90000", date: civilDay(), type: "cash" });
  await api("PUT", `/gifts/${g && g.id}`, tok, { amount: "250" });
  const fixed = await ask();
  ok("an amount corrected to an ordinary one needs no confirming, and the ask goes back to their own level",
    down.status === 201 && !!fixed && fixed.hold !== "check" && fixed.askCents < 100000, { down: down.status, fixed });
  const set = await api("PUT", "/settings/gift-check", tok, { over: "2,000,000" }), bad = await api("PUT", "/settings/gift-check", tok, { over: "lots" });
  const under = await api("POST", `/donors/${p}/gifts`, tok, { ...body, amount: "400000" });
  ok("the org's own line wins: at $2,000,000, a $400,000 gift asks nothing; a word is refused", set.status === 200 && set.body.setCents === 200000000 && bad.status === 400 && under.status === 201,
    { set: set.body, bad: bad.status, under: under.status, body: under.body && under.body.sentence });
});
