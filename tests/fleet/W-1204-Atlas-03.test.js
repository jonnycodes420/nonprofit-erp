// fleet: "Walk org LYBUNT: Atlas 2 people against the app's 11 donors and $1,540 ... Harborlight lapsed: Atlas 155 against 465, where Harborlight's own Fundraising page prints 'LYBUNT: 465 people not yet in FY 2026-27'."
// fixed by: ATLAS-16
// inputs: a fiscal year from July; two people who gave last fiscal year and not this one; "How many people gave in <last year> but not in <this year>?" and "How many lapsed donors do we have?" (made-up data in the test's own org)
//
// The calendar-year question was counted in calendar years, unsaid, and "lapsed" read the rolling 12 months. Both now
// answer Reports > LYBUNT in the fiscal year, saying so, with the calendar years (or the rolling list) named after.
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
  const ORG = "org_fleet_w1204a03";
  const tok = await freshOrg(ORG, "Fleet W-1204-Atlas-03 (test)", { sql: FY7 });
  const today = civilDay(), y = Number(today.slice(0, 4)), fyFrom = `${Number(today.slice(5, 7)) >= 7 ? y : y - 1}-07-01`;
  const lastFy = (() => { for (let k = 200; k < 560; k += 7) { const d = dayOffset(-k); if (d < fyFrom && d >= `${Number(fyFrom.slice(0, 4)) - 1}-07-01`) return d; } return null; })();
  for (const [n, a] of [["Ansel Quillfeather", 150], ["Bettina Marrowby", 90]]) await give(tok, await person(tok, n), { amount: a, date: lastFy, paymentMethod: "check" });
  const rows = (await api("GET", "/reports/lybunt", tok)).body.rows.length;
  const two = said(await askAtlas(tok, `How many people gave in ${y - 1} but not in ${y}?`));
  ok(`calendar years named: the fiscal LYBUNT first (${rows}), said, then the calendar years`, rows === 2 && /^You named calendar years\./.test(two[0] || "") && nIn(two[0], /\. ([\d,]+) (?:person is|people are) LYBUNT/) === rows && /fiscal year \d{4}–\d{2}, July to June/.test(two[0]) && /calendar year/.test(two[1] || ""), two);
  const lap = said(await askAtlas(tok, "How many lapsed donors do we have?"))[0] || "";
  ok("lapsed is LYBUNT in the fiscal year, said so, with the rolling list named apart", /^Lapsed, the way the Fundraising page and Reports count it, is LYBUNT\. ([\d,]+) people are LYBUNT/.test(lap) && nIn(lap, /LYBUNT\. ([\d,]+) people/) === rows && /The Donors list's Lapsed filter is a different list/.test(lap), lap);
});
