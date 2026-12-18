// fleet: "rows say Anonymous gift but Atlas never says from someone since erased (kept as an anonymous gift)."
// fixed by: ERASE-2
// inputs: the month's largest gift ($70) came from someone since erased; "What was our largest gift this month?" typed to Atlas
//
// ERASE-2 item 4. Atlas says "an anonymous gift (from someone since erased)" (shared/numbers/giftPerson.js ANON_GIFT_SAID),
// never a name or a link. Red on main: the answer named the record.
"use strict";
const { api, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const { erase2Org, leak } = require("../lib/erase2Fixture");
const ORG = "org_fleet_w1214eras3";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1214-Erased-03 (test)");
  const f = await erase2Org(ORG, tok);
  for (const [who, t] of [["admin", tok], ["staff", f.staff]]) {
    const r = await api("POST", "/atlas", t, { text: "What was our largest gift this month?" });
    // FIX-66: an erased person's gift is in no total, so the largest gift is the $40 of the person on file, never their $70.
    ok(`${who}: Atlas's largest gift is the $40 on file, never the erased person's $70`, /largest gift in [A-Z][a-z]+ \d{4} was \$40\b/.test(JSON.stringify(r.body)) && !/\$70\b/.test(JSON.stringify(r.body)), JSON.stringify(r.body).slice(0, 400));
    ok(`${who}: and names and links nobody`, !leak(f, r), leak(f, r));
  }
});
