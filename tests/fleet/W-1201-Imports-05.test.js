// fleet: "email-only row set aside for a column shift reason rather than asked about"
// fixed by: HONOR-1
// inputs: A gift file with a row holding only an email in the Name column and a date where the amount goes ("pat@…,,2026-11-17"), previewed (made-up data in the test's own org)
//
// The row was set aside as 'the amount "2026-11-17" is not a number' (and a short email row "reads shifted"). Now a row
// that only has an email is asked about, and "Use the email as their name" makes a person with no gift.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run, cents } = require("./lib/org");
const grid = t => t.trim().split("\n").map(l => l.split(","));
const body = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: grid(text) }], answers });
const ORG = "org_fleet_w1201i05";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Imports-05 (test)");
  const text = `Name,Email,Amount,Date
Una Merriweather,una@fleet.invalid,40,2026-11-10
Vale Thornbury,vale@fleet.invalid,60,2026-11-11
pat@fleet.invalid,,2026-11-17`;
  const u = (await api("POST", "/sheet-import/understand", tok, body("gifts.csv", text))).body || {};
  const eq = (u.questions || []).find(x => x.id === "emailOnly");
  ok("the email-only row is asked about, never 'is not a number' or 'shifted'", eq && eq.count === 1 && !(u.aside || []).some(a => /not a number|shifted/.test(a.reason)), [eq && eq.text, (u.aside || []).map(a => a.reason)]);
  const c = await api("POST", "/sheet-import/commit", tok, { ...body("gifts.csv", text, { emailOnly: "name" }), importId: "imp_fleet_w1201i05" });
  const pat = await q(`SELECT total_giving::text AS t FROM donors WHERE org_id=$1 AND email='pat@fleet.invalid'`, [ORG]);
  ok("'Use the email as their name' lands a person with no gift", c.status === 201 && pat.length === 1 && cents(pat[0].t) === 0, [c.status, pat]);
});
