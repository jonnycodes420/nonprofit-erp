// fleet: "blank giving-level values save silently with no error while very long values give an Internal server error."
// fixed by: HONEST-2
// inputs: Settings → Giving levels: Mid left blank and saved; then Major typed as forty 9s and saved (made-up data in the test's own org)
//
// GATE-1 backfill. Each bad value is refused with a 400 and a sentence for the field it is in, never saved and never
// a 500; the levels stay as they were. Before HONEST-2 a blank saved silently and forty 9s reached the column (500).
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1126a03", "Fleet W-1126-Atlas-03 (test)");
  const before = (await api("GET", "/settings/giving-levels", tok)).body || {};
  const blank = await api("PUT", "/settings/giving-levels", tok, { mid: "", major: "10000" });
  ok("a blank Mid is refused with a 400 naming Mid", blank.status === 400 && (blank.body.errors || []).some(e => e.field === "mid" && /can't be blank/.test(e.message)), blank);
  const long = await api("PUT", "/settings/giving-levels", tok, { mid: "1000", major: "9".repeat(40) });
  ok("forty 9s in Major is refused with a 400 naming Major, never a 500", long.status === 400 && (long.body.errors || []).some(e => e.field === "major"), long);
  const after = (await api("GET", "/settings/giving-levels", tok)).body || {};
  ok("the levels are as they were", JSON.stringify(before) === JSON.stringify(after), { before, after });
});
