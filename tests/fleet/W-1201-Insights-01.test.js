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
  // HONEST-12 item 6 (fleet, 10 Dec: "Ledger Recheck One is four distinct duplicate records at $2,686.20 each with the same
  // email ... The Home label '(record 1 of 2)' is wrong, four exist."). The label counts every record of the name in the
  // org, not only those on the card. Red on main: "(record 1 of 2)".
  const four = new Map(["r1", "r2", "r3", "r4"].map(id => [id, { id, name: "Ledger Recheck One", email: "recheck@fleet.invalid" }]));
  const onCard = [{ name: "Ledger Recheck One", lead: "r1", cents: 268620 }, { name: "Ledger Recheck One", lead: "r2", cents: 268620 }];
  INS.sameNamesApart(onCard, four);
  ok("four records of one name read 'record 1 of 4' and 'record 2 of 4', even with two on the card",
    onCard[0].name === "Ledger Recheck One (record 1 of 4)" && onCard[1].name === "Ledger Recheck One (record 2 of 4)", onCard.map(i => i.name));
  ok("and say three other records have the name", /^3 other records have this name\./.test(onCard[0].sameName || ""), onCard[0].sameName);
  const alone = [{ name: "Ledger Recheck One", lead: "r3", cents: 268620 }];
  INS.sameNamesApart(alone, four);
  ok("one of the four alone on a card still says which of four it is", alone[0].name === "Ledger Recheck One (record 3 of 4)", alone[0].name);
  // SAFE-7 met HONEST-12: an erased record is not one of the records with the name (it can't be merged or named).
  const withErased = new Map([...four].map(([id, p]) => [id, id === "r4" ? { ...p, erased_at: "2026-12-13" } : { ...p }]));
  const three = [{ name: "Ledger Recheck One", lead: "r1", cents: 268620 }];
  INS.sameNamesApart(three, withErased);
  ok("an erased record of the name is not counted: 'record 1 of 3'", three[0].name === "Ledger Recheck One (record 1 of 3)" && /^2 other records/.test(three[0].sameName || ""), [three[0].name, three[0].sameName]);
  // Review lists a row per gift: two gifts of ONE record are not two records (CI insights §M, Dec 3).
  const oneRecord = [{ name: "Orla Brine", lead: "y1" }, { name: "Orla Brine", lead: "y1" }];
  INS.sameNamesApart(oneRecord, new Map([["y1", { city: "Salem" }]]));
  ok("two rows of one record keep the plain name", oneRecord.every(i => i.name === "Orla Brine" && !i.sameName), oneRecord.map(i => i.name));
  const mixed = [{ name: "Orla Brine", lead: "y1" }, { name: "Orla Brine", lead: "y1" }, { name: "Orla Brine", lead: "y2" }];
  INS.sameNamesApart(mixed, new Map([["y1", { city: "Salem" }], ["y2", { city: "Lynn" }]]));
  ok("rows of one record share its tag beside another record", mixed.map(i => i.name).join("|") === "Orla Brine (Salem)|Orla Brine (Salem)|Orla Brine (Lynn)", mixed.map(i => i.name));
});
