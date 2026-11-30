// fleet: "a director footing the file to the import still gets a different total without the scheduled-gift explanation in the headline."
// fixed by: NUMBERS-10
// inputs: an import file with gifts dated ahead (scheduled) and a row over the cap; the preview headline and the receipt (made-up data in the test's own org)
//
// A small CSV: six gifts dated in the past, two dated ahead (scheduled gifts), and one row over the $100,000,000 cap
// (set aside). The preview and the import's receipt carry one headline that foots the file in rows and dollars and
// names the scheduled gifts with their dollars: "9 rows: 8 gifts $… in (2 of them scheduled gifts, $360, that count on
// their dates), 1 set aside ($…)." Before NUMBERS-10 there was no headline at all.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, run, cents, wait } = require("./lib/org");

const ORG = "org_fleet_w1127f02";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1127-Finance-02 (test)");
  const grid = [["Donor ID", "Name", "Amount", "Date", "Fund", "Note"]];
  const names = ["Ansel Brookhart", "Bettina Corrow", "Caspar Dunmore", "Delia Esterbrook", "Emrys Fallowfield", "Fenella Gorsedge"];
  names.forEach((n, i) => grid.push([`F${100 + i}`, n, `$${(100 + i * 25).toFixed(2)}`, `2025-0${1 + i}-15`, "General", ""]));
  grid.push(["F200", "Galen Hartwick", "$160.00", dayOffset(30), "General", ""]);
  grid.push(["F201", "Hester Ivesdale", "$200.00", dayOffset(90), "General", ""]);
  grid.push(["F900", "Edge Overcap", "$1,000,000,000.00", "2025-05-05", "General", "too big"]);
  const body = { fileName: "fleet-w1127f02.csv", sheets: [{ name: "Sheet1", grid }] };
  const u = await api("POST", "/sheet-import/understand", tok, body);
  const { previewHeadline } = await import("../../shared/importHeadline.js");
  const ph = previewHeadline(u.body || {});
  ok("the preview's headline names the two scheduled gifts and their $360", u.status === 200 && !!ph && ph.scheduled === 2
    && /\(2 of them scheduled gifts, \$360, that count on their dates\)/.test(ph.sentence || ""), [u.status, ph && ph.sentence]);

  const c = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  let end = null;
  for (let i = 0; i < 400 && c.status === 202; i++) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(c.body.importId)}`, tok);
    if (j.status === 200 && j.body.status !== "running") { end = j.body; break; }
    await wait(150);
  }
  ok("the file imports", !!end && end.status === "done", [c.status, end && end.status]);
  if (!end) return;
  const [imp] = await q("SELECT rows_in, dollars_in, summary_json FROM imports WHERE id=$1", [c.body.importId]);
  const S = typeof imp.summary_json === "string" ? JSON.parse(imp.summary_json) : imp.summary_json;
  const hl = (S && S.headline) || {};
  ok("the receipt's headline foots the file: 9 rows, its dollars to the cent, every row a gift or set aside",
    hl.rows === 9 && hl.rows === Number(imp.rows_in) && hl.cents === cents(imp.dollars_in) && hl.gifts + hl.already + hl.pledges + hl.aside === hl.rows, [hl, imp.rows_in, imp.dollars_in]);
  ok("the receipt's headline says \"9 rows: 8 gifts … in (2 of them scheduled gifts, $360, that count on their dates), 1 set aside\"",
    /^9 rows: 8 gifts \$[\d,.]+ in \(2 of them scheduled gifts, \$360, that count on their dates\), 1 set aside \(\$[\d,.]+\)\.$/.test(hl.sentence || ""), hl.sentence);
  ok("the preview and the receipt say the same rows and dollars", !!ph && ph.rows === hl.rows && ph.cents === hl.cents, [ph && ph.sentence, hl.sentence]);
});
