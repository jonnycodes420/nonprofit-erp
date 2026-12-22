// fleet: "The identical $25 gift submitted three times in separate forms landed three times."
// fixed by: SAFE-5
// inputs: one made-up person; $25 today on the gift form three times (separate presses, separate idempotency keys)
//
// The gift form had no duplicate rule; the deposit sheet's (SAFE-4: same person, cents and date) now asks on the form
// too (server/donors/giftOnFile.js). Red on main: three gifts.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { civilDay } = require("../clock");

const ORG = "org_fleet_w1206g2";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1206-Gifts-02 (test)");
  const id = await person(tok, "Dulcie Dupmore");
  const press = k => api("POST", `/donors/${id}/gifts`, tok, { amount: "25", date: civilDay(), type: "cash", askIfOnFile: true, idempotencyKey: "w1206g2-" + k });
  const r = [await press(1), await press(2), await press(3)];
  const n = Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [ORG]))[0].n);
  ok("the second and third $25 ask about the gift on file and one gift is written",
    r[0].status === 201 && r[1].status === 409 && r[2].status === 409 && /^(A \$25 gift .*entered by hand, dated [A-Z][a-z]{2} \d{1,2}, already exists\. Same gift\?|This looks like a gift you already have: \$25( for [^.]+)? on [A-Z][a-z]{2} \d{1,2}(, [^.]+)?\. Is this a second one\?)$/.test(r[1].body.sentence || "") && n === 1,
    { statuses: r.map(x => x.status), sentence: r[1].body && r[1].body.sentence, n });
});
