// fleet: six restore attempts on the tribute closed as success while "In honor of Cornelius Ambersmith" stayed; "Tell" did not persist; the tribute showed nowhere on the gift row or timeline.
// fixed by: SAFE-2
// inputs: a person's Giving tab > Add gift $60 with In honor of <a second person>, Tell "the <surname> family"; then Edit > Not a tribute gift > Save (made-up people)
//
// The tribute is kept (Tell too), shown (gift row fields, the honoree's honored_by) and removable (tribute: null),
// and the removal writes a "Gift edited" timeline line. tests/gifts1-money.test.js §5 holds the audit rule.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1203d02", "Larkhill Pantry (fleet test)");
  const giver = await person(tok, "Rufus Tallgrass");
  const honoree = await person(tok, "Cornelius Ambersmith");
  const made = await api("POST", `/donors/${giver}/gifts`, tok, { amount: "60.00", date: "2026-11-28", payment_method: "Check",
    tribute: { type: "honor", donorId: honoree, name: "Cornelius Ambersmith", notifyName: "the Ambersmith family" } });
  const G = made.body && made.body.gift && made.body.gift.id;
  const x = (await api("GET", `/gifts/${G}/extras`, tok)).body || {};
  ok("Tell is kept", x.tributeNotice && x.tributeNotice.notify_name === "the Ambersmith family", x.tributeNotice);
  const row = ((await api("GET", `/donors/${giver}`, tok)).body.gifts || []).find(g => g.id === G) || {};
  ok("the gift row carries In honor of Cornelius Ambersmith", row.tribute_type === "honor" && row.tribute_name === "Cornelius Ambersmith", row);
  ok("the honoree's profile has the gift", ((await api("GET", `/donors/${honoree}`, tok)).body.honored_by || []).some(h => h.id === G));
  const off = await api("PUT", `/gifts/${G}/extras`, tok, { softCredits: [], tribute: null });
  const [g] = await q(`SELECT tribute_type, tribute_name FROM gifts WHERE id=$1`, [G]);
  ok("Not a tribute gift + Save takes it off", off.status === 200 && g.tribute_type === null && g.tribute_name === null, { off: off.body, g });
  const lines = await q(`SELECT note FROM interactions WHERE donor_id=$1 AND metadata->>'via'='gift_edit'`, [giver]);
  ok("…and says so on the timeline", lines.some(l => /Tribute removed \(it was in honor of Cornelius Ambersmith\)/.test(l.note)), lines);
});
