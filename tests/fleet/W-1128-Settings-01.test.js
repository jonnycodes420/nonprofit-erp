// fleet: "Giving tab 55 gifts, profile 'gave 51 times this fiscal year', Room to give 'gave $325 once in 2026 and usually gives $11', and Next move naming a $310 pledge while three open pledges total $920."
// fixed by: NUMBERS-11
// inputs: a profile's Giving tab, its glance line, Room to give and Next move (eight // fixed by: NUMBERS-111 gifts, one $325, three open pledges) (made-up data in the test's own org)
//
// Rufus-shaped, made up: eight $11 gifts, one $325, and three open pledges ($310, $310, $300).
//   · Room to give's "usually gives" is the profile's Average gift, $45.89 ((8 × $11 + $325) / 9), never a median
//     ($11) the profile shows nowhere;
//   · his pledge move names all three: "One of 3 open pledges ($310, $310, $300), $920 still to come in all.", never
//     one $310 pledge alone.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, person, give, run, wait } = require("./lib/org");

const ORG = "org_fleet_w1128s01";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1128-Settings-01 (test)");
  const rid = await person(tok, "Rufus Penhallow");
  for (let k = 0; k < 8; k++) await give(tok, rid, { amount: 11, date: dayOffset(-300 + k * 30), paymentMethod: "check" });
  await give(tok, rid, { amount: 325, date: dayOffset(-90), paymentMethod: "check" });
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE org_id=$1`, [ORG]);   // HONEST-15: a pledge is asked for once their gifts are thanked
  for (const [a, d] of [[310, 20], [310, 110], [300, 200]]) await api("POST", `/donors/${rid}/pledges`, tok, { amount: a, dueDate: dayOffset(d), secondPledge: true });

  const st = (await api("GET", `/donors/${rid}/status`, tok)).body || {};
  const rtg = (await api("GET", `/donors/${rid}/room-to-give`, tok)).body || {};
  const big = (rtg.reasons || []).find(r => r.key === "bigGift");
  ok("the profile's Average gift is $45.89", !!st.glance && !!st.glance.average && st.glance.average.cents === 4589, st.glance && st.glance.average);
  ok("Room to give's \"usually gives\" is that Average gift, $45.89, never $11", !!big && /usually gives \$45\.89 \(their average gift\)/.test(big.text), big && big.text);

  let deck = null;
  for (let i = 0; i < 30; i++) { const r = await api("GET", "/insights", tok); deck = r.body; if (r.status === 200 && deck && !deck.preparing && !deck.stale) break; await wait(500); }
  const rp = ((deck && deck.cards) || []).filter(c => c.kind === "pledges").flatMap(c => c.items || []).filter(i => (i.ids || []).includes(rid));
  ok("his pledge move names all three open pledges and $920 still to come in all",
    rp.length > 0 && rp.every(i => /One of 3 open pledges \(\$310, \$310, \$300\), \$920 still to come in all\./.test(i.what)), rp.map(i => i.what));
});
