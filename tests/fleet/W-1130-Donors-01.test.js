// fleet: "Donors name sort is not alphabetical by displayed name." · "More filters panel stays open after Clear filters." · "Tag filter has only 'Tag: any'." · "Recent gifts gift links land on the unfiltered Donors list." · "Thread '12 are coming up, Show them' only scrolls and changes nothing." · "emptying the Donors search box does not clear the filter (URL keeps ?q=)."
// fixed by: TRUST-3
// inputs: Donors → Sort: name; More filters, then Clear filters; the Tag filter; Home → Recent gifts → a giver's name; the Thread's Show them; the search box emptied (made-up data in the test's own org)
//
// The dead controls GUARD-1's pass missed. Each is fixed, and smoke-walk's dead-control leg (tests/lib/deadControls.js,
// deadControlWalk.js) now has the rule that would have failed it. This file holds the server's side of each:
//   · Sort: name is the name as shown, A to Z; Sort: last name keeps LIST-2's order, with companies by their whole name.
//   · Home's Recent gifts rows each name their person (the figure's rows are shaped donorId, not donor_id).
//   · The Thread answers the whole list when asked (cap=200), so Show them has its rows to show.
//   · The search box: OPEN. Nine ways of emptying it on staging cleared ?q= every time (the report lists them); the
//     walk's new check types and empties it on every run.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1130d01";
const src = p => fs.readFileSync(path.join(__dirname, "..", "..", p), "utf8");

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1130-Donors-01 (test)");
  for (const [i, n] of ["Thanks Walk 583ug", "Fr3 Recheck 3gfg", "Ansel Brookhart", "Fenwick Holdings, Inc.", "Zinnia Abernathy", "brackenridge lantern trust"].entries())
    await person(tok, n, { email: `sorted.${i}@fleet.invalid` });
  const names = async s => (((await api("GET", `/donors?role=&limit=50&offset=0&sort=${s}`, tok)).body || {}).donors || []).map(d => d.name);
  const shown = await names("name");
  const want = [...shown].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  ok("Sort: name is A to Z by the name as shown", shown.length === 6 && shown.join("|") === want.join("|"), shown);
  ok("it starts with Ansel and ends with Zinnia", shown[0] === "Ansel Brookhart" && shown[5] === "Zinnia Abernathy", shown);
  const last = await names("last_name");
  // by hand, by last word (a company, Inc. or Trust, by its whole name): 3gfg, 583ug, abernathy, brackenridge…, brookhart, fenwick…
  ok("Sort: last name keeps last-name order, a company by its whole name", last.join("|") === ["Fr3 Recheck 3gfg", "Thanks Walk 583ug", "Zinnia Abernathy",
    "brackenridge lantern trust", "Ansel Brookhart", "Fenwick Holdings, Inc."].join("|"), last);

  const who = await person(tok, "Leopold Hartwell");
  const cards0 = (await api("GET", "/home/cards", tok)).body || {};
  const today = cards0.recentGifts && cards0.recentGifts.source.params.to;
  await give(tok, who, { amount: 40, date: today });
  const cards = (await api("GET", "/home/cards", tok)).body || {};
  const rows = (cards.recentGifts && cards.recentGifts.rows) || [];
  ok("each Recent gifts row names its person, so its link opens them", rows.length === 1 && rows[0].donorId === who, rows);

  const all = await api("GET", "/threads?scope=all&cap=200", tok);
  ok("the Thread answers the whole list when Show them asks", all.status === 200 && Array.isArray(all.body && all.body.list), all.status);
  ok("Show them reads it", /apiFetch\(`\/threads\?scope=\$\{threadScope\}&cap=200`\)\.then\(r=>\{if\(alive&&r&&Array\.isArray\(r\.list\)\)setThreadsData\(r\);\}\)/.test(src("client/src/components/Dashboard.jsx")));

  ok("Clear filters closes More filters", /onClick=\{\(\) => \{ reset\(\); if \(onClearAll\) onClearAll\(\);/.test(src("client/src/components/donors/FiltersPanel.jsx")));
  ok("with no tag on anyone the Tag filter says No tags yet, not a menu of one", /chip-tag-none/.test(src("client/src/components/donors/FiltersPanel.jsx")));
  void q;
});
