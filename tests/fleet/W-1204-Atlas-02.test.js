// fleet: "Unthanked gifts: Atlas 274 against 205 waiting in the walk org ... and 118 against 117 in Harborlight."
// fixed by: ATLAS-16
// inputs: four gifts this year (one thanked) and one from a person since deleted; "How many thank-yous are waiting?", "How many gifts haven't been acknowledged?", "How many gifts are unthanked?" (made-up data in the test's own org)
//
// "Not thanked" read every gift with no thank-you; the Acknowledgments queue leaves out the deleted person's gift
// and gifts from before the org started with Steward. Each wording now answers the queue's count and dollars.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, login, BASE } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run, PASSWORD } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1204a02";
  const tok = await freshOrg(ORG, "Fleet W-1204-Atlas-02 (test)", { sql: FY7 });
  const ids = [];
  for (const [n, amt] of [["Ines Harrowgate", 40], ["Piet Calloway", 25.5], ["Rosalind Ebb", 120], ["Tobiah Wence", 35]]) { const d = await person(tok, n); ids.push(await give(tok, d, { amount: amt, date: dayOffset(-3), paymentMethod: "check" })); }
  await q(`UPDATE gifts SET thanked_at = NOW() WHERE id = $1 AND org_id = $2`, [ids[3], ORG]);
  const gone = await person(tok, "Gideon Vanishwell"); await give(tok, gone, { amount: 80, date: dayOffset(-2), paymentMethod: "check" });
  await api("DELETE", `/donors/${gone}`, tok);
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '3 years' WHERE org_id = $1`, [ORG]);
  const w = (await api("GET", "/acknowledgments/backlog", tok)).body.waiting;
  const dollars = "$" + (w.cents / 100).toLocaleString("en-US", { minimumFractionDigits: w.cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const bad = [];
  for (const q1 of ["How many thank-yous are waiting?", "How many gifts haven't been acknowledged?", "How many gifts are unthanked?"]) {
    const l = said(await askAtlas(tok, q1))[0] || "";
    if (nIn(l, /^([\d,]+) gifts? \(/) !== w.n || !l.includes(dollars) || !/Acknowledgments/.test(l)) bad.push(`${q1}: ${l}`);
  }
  ok(`every wording is the Acknowledgments queue: ${w.n} gifts, ${dollars}`, w.n === 3 && bad.length === 0, bad);
});
