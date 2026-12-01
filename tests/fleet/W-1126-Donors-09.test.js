// fleet: "Everyone and Contacts flicker between 1,232 and 1,233 and 113 and 114 in the same session"
// fixed by: POLISH-13
// inputs: Grants → New grant with a funder name nobody had a record for ("Larkspur Valley Fund"), deleted a minute later; Everyone's count before, between and after (made-up data in the test's own org)
//
// GATE-1 backfill. The cause POLISH-13 found: a grant made its funder's organization record, and deleting the grant
// left it behind, so Everyone read one more for ever. Now the delete takes the funder it made, the count is back to
// where it started, and Undo brings both back. (The in-session flicker, 1b, was not reproduced and stays the fleet's.)
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1126d09", "Fleet W-1126-Donors-09 (test)");
  await person(tok, "Ottoline Brackwater");
  const count = async () => ((await api("GET", "/donors/counts", tok)).body || {}).total;
  const start = await count();
  const g = await api("POST", "/grants", tok, { funder: "Larkspur Valley Fund", amount: 5000, status: "researching" });
  ok("the grant is made, and its new funder is one more person on Everyone", g.status === 201 && (await count()) === start + 1, g.status);
  const del = await api("DELETE", `/grants/${g.body.id}`, tok);
  ok("deleting the grant answers with its Undo", del.status === 200 && Array.isArray(del.body.undoIds) && del.body.undoIds.length > 0, del.body);
  ok("Everyone is back where it started: the funder the grant made went with it", (await count()) === start, await count());
  const undo = await api("POST", "/removals/undo", tok, { undoIds: del.body.undoIds });
  ok("Undo brings the grant and its funder back", undo.status === 200 && (await count()) === start + 1, [undo.status, await count()]);
});
