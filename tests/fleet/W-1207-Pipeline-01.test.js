// fleet: "'First gift received, qualify this donor' prompt misfires on any new gift, including Fenwick's 99th, and does
// not retract when the gift is deleted."
// fixed by: MONEY-2
// inputs: a prospect with no gifts (made-up), then a first gift, a second gift, both deleted; a prospect with 99 gifts
// on file and a 100th; the profile's suggestion card each time (GET /donors/:id/move-suggestions)
//
// Read in code: server/majorGifts/routes.js computeMoveSuggestions asked `gift_count >= 1` of the stored rollup. It
// asks the person's live counted gifts (shared/numbers/giftCount.js) and only at exactly one.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1207pl1";
const first = async (tok, id) => ((((await api("GET", `/donors/${id}/move-suggestions`, tok)).body) || {}).suggestions || []).some(s => s.signal === "first_gift");
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1207-Pipeline-01 (test)");
  const prospect = async name => { const id = await person(tok, name); await q(`UPDATE donors SET stage='prospect' WHERE id=$1 AND org_id=$2`, [id, ORG]); return id; };
  const NEW = await prospect("Perpetua Wainscott");
  ok("no gifts: no 'First gift received'", !(await first(tok, NEW)));
  const g1 = await give(tok, NEW, { amount: 40, date: "2026-11-20", paymentMethod: "check" });
  ok("the first gift: 'First gift received'", await first(tok, NEW));
  const g2 = await give(tok, NEW, { amount: 60, date: "2026-12-01", paymentMethod: "check" });
  ok("a second gift: no longer the first gift", !(await first(tok, NEW)));
  await api("DELETE", `/gifts/${g2}`, tok); await api("DELETE", `/gifts/${g1}`, tok);
  ok("both deleted: the prompt retracts", !(await first(tok, NEW)));
  const FEN = await prospect("Fenwick Holloway");
  for (let i = 0; i < 99; i++) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by) VALUES ($1,$2,$3,25,$4,'cash','system:test/fleet')`,
    [`g_fleet_w1207pl1_${i}`, ORG, FEN, `2025-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`]);
  await give(tok, FEN, { amount: 25, date: "2026-12-07", paymentMethod: "check" });
  ok("Fenwick's 100th gift: no 'First gift received'", !(await first(tok, FEN)));
});
