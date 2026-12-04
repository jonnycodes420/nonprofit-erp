// fleet: "Lapsing donors dialog lists Osric Ravensmere twice ($1,500 and $1,200)."
// fixed by: HONEST-6
// inputs: Home → Insights → Lapsing donors, opened, on a file with two records under one name (the demo's duplicate-record story: one in Beverly, one in Salem; made-up rows handed to the card's own finishing step)
//
// HONEST-6 item 4. They were two records of one person, and the card read as one person listed twice. Each row now carries
// what tells it apart (the city, else the email) and says another record has the same name, with the merge in Data health.
// Red on main: the two rows read the same name.
"use strict";
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");

run(async () => {
  const INS = require(path.join(__dirname, "..", "..", "server", "insights", "insights.js"));
  ok("the card's rows are told apart by one step", typeof INS.sameNamesApart === "function");
  if (typeof INS.sameNamesApart !== "function") return;
  const people = new Map([["d1", { id: "d1", city: "Beverly", email: "o.r@fleet.invalid" }], ["d2", { id: "d2", city: "Salem", email: "osric@fleet.invalid" }], ["d3", { id: "d3", city: "Beverly" }]]);
  const items = [{ name: "Osric Ravensmere", lead: "d1", cents: 150000 }, { name: "Osric Ravensmere", lead: "d2", cents: 120000 }, { name: "Verity Underhill", lead: "d3", cents: 500 }];
  INS.sameNamesApart(items, people);
  ok("the two Osric Ravensmere rows read differently: by city", items[0].name === "Osric Ravensmere (Beverly)" && items[1].name === "Osric Ravensmere (Salem)", items.map(i => i.name));
  ok("each says another record has the name, and where to merge", /Another record has this name\. If they are one person, merge them in Data health\./.test(items[0].sameName || "") && items[0].sameName === items[1].sameName, items[0].sameName);
  ok("a name listed once is untouched", items[2].name === "Verity Underhill" && !items[2].sameName, items[2]);
  const same = [{ name: "Ada Fern", lead: "x1" }, { name: "Ada Fern", lead: "x2" }];
  INS.sameNamesApart(same, new Map([["x1", { city: "Salem" }], ["x2", { city: "Salem" }]]));
  ok("two records in one city fall back to 'record 1 of 2'", same[0].name === "Ada Fern (record 1 of 2)" && same[1].name === "Ada Fern (record 2 of 2)", same.map(i => i.name));
  // Review lists a row per gift: two gifts of ONE record are not two records (CI insights §M, Dec 3).
  const oneRecord = [{ name: "Orla Brine", lead: "y1" }, { name: "Orla Brine", lead: "y1" }];
  INS.sameNamesApart(oneRecord, new Map([["y1", { city: "Salem" }]]));
  ok("two rows of one record keep the plain name", oneRecord.every(i => i.name === "Orla Brine" && !i.sameName), oneRecord.map(i => i.name));
  const mixed = [{ name: "Orla Brine", lead: "y1" }, { name: "Orla Brine", lead: "y1" }, { name: "Orla Brine", lead: "y2" }];
  INS.sameNamesApart(mixed, new Map([["y1", { city: "Salem" }], ["y2", { city: "Lynn" }]]));
  ok("rows of one record share its tag beside another record", mixed.map(i => i.name).join("|") === "Orla Brine (Salem)|Orla Brine (Salem)|Orla Brine (Lynn)", mixed.map(i => i.name));
});
