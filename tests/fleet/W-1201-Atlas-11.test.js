// fleet: "Atlas banner on the Fundraising page shows the Ottoline gift twice, at $6,345.50 and $6,345."
// fixed by: HONEST-6
// inputs: Atlas told "Ottoline Fenwhistle gave $6,345.50" once before MONEY-1 (its line stored on $6,345) and once after ($6,345.50); then the Fundraising page's Atlas notes and the bell (made-up rows in the test's own org, written as each reader wrote them)
//
// HONEST-6 item 4. MONEY-1 fixed the reader; the line it wrote before still waited on $6,345, so the page listed the gift
// twice. Reading the line's own words again with today's reader finds the cents it lost: it is set aside, saying why, and the
// right line stays. Red on main: both lines waited and the bell counted two.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

const ORG = "org_fleet_w1201atlas";
const USER = "u_" + ORG;
const lineFor = cents => (cents % 100 ? "$6,345.50" : "$6,345") + " gift from Ottoline Fenwhistle: tap to record.";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Atlas-11 (test)");
  const d = await person(tok, "Ottoline Fenwhistle");
  const words = "Ottoline Fenwhistle gave $6,345.50";
  for (const [rid, cents] of [["vm_w1201_old", 634500], ["vm_w1201_new", 634550]]) {
    const cards = [{ id: "c1", kind: "money", moneyKind: "gift", cents, donorId: d, quote: words, state: "waiting", title: "Record a gift?" }];
    await q("INSERT INTO voice_memos (id,org_id,text,cards,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'Fenna Fleetwood')", [rid, ORG, words, JSON.stringify(cards), USER]);
    await q(`INSERT INTO atlas_actions (id,org_id,request_id,card_id,kind,state,line,donor_id,place,place_id,waits,actor_id,actor_name,created_by,created_by_name)
             VALUES ($1,$2,$3,'c1','gift','waiting',$4,$5,'gifts',$5,true,$6,'Fenna Fleetwood',$6,'Fenna Fleetwood')`, ["aa_" + rid, ORG, rid, lineFor(cents), d, USER]);
  }
  const notes = (((await api("GET", "/atlas/notes?place=gifts", tok)).body || {}).notes) || [];
  const waiting = notes.filter(n => n.state === "waiting");
  ok("the Fundraising page waits on one Ottoline gift, at $6,345.50", waiting.length === 1 && /\$6,345\.50 gift/.test(waiting[0].line), notes.map(n => [n.state, n.line]));
  const old = notes.find(n => /older reading/.test(n.line || ""));
  ok("the $6,345 line is set aside and says why", !!old && old.state !== "waiting" && /Set aside: an older reading took \$6,345 from these words\. They say \$6,345\.50/.test(old.line), old);
  const bell = (await api("GET", "/atlas/activity", tok)).body || {};
  ok("the bell counts one thing waiting, not two", bell.waiting === 1, bell.waiting);
});
