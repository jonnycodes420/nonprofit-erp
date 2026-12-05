// fleet: "The gift form promises 'Public recognition and acknowledgment lists say Anonymous', but the profile gift row carries no Anonymous marker, the thank-you draft uses the donor's name, and the Acknowledgment backlog lists 'Rufus Tallgrass' by name."
// fixed by: SAFE-3
// inputs: Rufus Tallgrass (made up), a $40 gift with Anonymous ticked; then his profile, Drafts to review, and Reports › Acknowledgment backlog
//
// SAFE-3 item 3. The form promises what the product does: public pages and donor lists say Anonymous; staff see who
// gave and thank them by name in a private letter. The gift's row is marked, the draft says it is a private thank-you
// to a donor who gave anonymously, and the backlog marks the gift. Red on main: none of the three.
"use strict";
const { api, ok } = require("../helpers");
const { freshOrg, person, give, wait, run } = require("./lib/org");

const ORG = "org_fleet_w1204anon";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1204-Gifts-S3 (test)");
  const { civilDay } = require("../clock");
  const AW = await import("../../shared/anonymousWords.js").catch(() => ({}));
  const rufus = await person(tok, "Rufus Tallgrass");
  const gid = await give(tok, rufus, { amount: 40, date: civilDay(undefined, "America/New_York"), anonymous: true });
  const prof = (await api("GET", `/donors/${rufus}`, tok)).body || {};
  const g = (prof.gifts || (prof.donor || {}).gifts || []).find(x => x.id === gid);
  ok("the profile's gift is marked Anonymous", !!g && g.anonymous === true && !!AW.ANON_ROW, g && g.anonymous);
  let d = null;
  for (let i = 0; i < 30 && !d; i++) { d = (((await api("GET", "/thank-yous", tok)).body || {}).drafts || []).find(x => x.donorId === rufus); if (!d) await wait(150); }
  ok("the thank-you draft is a private letter by name that says the gift was anonymous", !!d && /Rufus/.test(d.body) && !!AW.ANON_DRAFT && d.body.includes(AW.ANON_DRAFT), d && d.body);
  const bl = (await api("GET", "/saved-reports/std:ack-backlog/run", tok)).body || {};
  const row = (bl.rows || []).find(r => r._pid === rufus);
  ok("the Acknowledgment backlog marks the gift anonymous", !!row && row.c0 === "Rufus Tallgrass (anonymous gift)", row);
});
