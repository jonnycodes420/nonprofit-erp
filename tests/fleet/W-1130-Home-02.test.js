// fleet: "Ledger Recheck One occupied ranks 1, 2 and 3 at $2,686 each." · "after the rank 1 five article is emptied, the next article shows the draft quote with no Open the draft, Copy, or Send it buttons"
// fixed by: TRUST-3
// inputs: Home → This week's five, rank 1 emptied (Not now / Done), then the next article (made-up data in the test's own org)
//
// This week's five picks people. On staging the four rows were one person on four records (the same name and email,
// made by one import), each a slot. The ranking now keys a slot by the person (records sharing an email are one), a
// person with several moves gets one slot with the other reasons inside it, and rows stored before the fix are read
// as one slot too. A draft on a row always has a way to use it: Copy the draft, and Write to them (her email, where
// she sends it). Sending from Home is not added: a person presses Send in the composer.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { rankMoves } = require("../../server/insights/weekFive");

const ORG = "org_fleet_w1130h02";

run(async () => {
  // 1. The ranking, by hand: four records of one person (one email), and one person with two moves.
  const deck = { tabs: [
    { key: "keep", moves: [
      { lead: "d1", ids: ["d1"], kind: "thank", itemKey: "g:1", what: "Gave $2,686.20 on Nov 3." },
      { lead: "d2", ids: ["d2"], kind: "thank", itemKey: "g:2", what: "Gave $2,686.20 on Nov 3." },
      { lead: "d3", ids: ["d3"], kind: "thank", itemKey: "g:3", what: "Gave $2,686.20 on Nov 3." },
      { lead: "e1", ids: ["e1"], kind: "lapsing", itemKey: "l:e1", what: "Past their usual time to give." },
    ] },
    { key: "grow", moves: [
      { lead: "d4", ids: ["d4"], kind: "upgrade", itemKey: "u:d4", what: "Ready to be asked for more." },
      { lead: "e1", ids: ["e1"], kind: "upgrade", itemKey: "u:e1", what: "Gave more this year than last." },
      { lead: "f1", ids: ["f1"], kind: "upgrade", itemKey: "u:f1", what: "A second gift this year." },
    ] },
  ] };
  const personOf = new Map(["d1", "d2", "d3", "d4"].map(id => [id, "email:ledger.recheck@fleet.invalid"]));
  const ranked = rankMoves(deck, [], new Set(), personOf);
  ok("one person on four records is one slot", ranked.filter(c => ["d1", "d2", "d3", "d4"].includes(c.lead)).length === 1, ranked.map(c => c.lead));
  ok("the five picks people: three people, three slots", ranked.length === 3, ranked.map(c => c.lead));
  const e1 = ranked.find(c => c.lead === "e1");
  ok("a person with two reasons has one slot and the other reason inside it", e1 && e1.also.length === 1 && /Gave more this year/.test(e1.also[0]), e1 && e1.also);
  ok("without the person map a record is still its own slot (nothing merged by name alone)", rankMoves(deck).filter(c => /^d/.test(c.lead)).length === 4);

  // 2. Rows stored before the fix: three records of one person, a row each, read as one slot.
  const tok = await freshOrg(ORG, "Fleet W-1130-Home-02 (test)");
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(await person(tok, "Ledger Recheck One", { email: `ledger.recheck.${i}@fleet.invalid` }));
  await q(`UPDATE donors SET email = 'ledger.recheck@fleet.invalid' WHERE org_id = $1 AND id = ANY($2::text[])`, [ORG, ids]);
  const first = (await api("GET", "/home/five", tok)).body || {};
  if (first.preparing || !first.weekOf) ok("the five's week is known (or Insights are still being prepared, said so)", !!(first.preparing || first.weekOf), first);
  else {
    for (const [i, id] of ids.entries())
      await q(`INSERT INTO home_week_five (id, org_id, user_id, week_of, donor_id, rank, move, state, created_by, created_by_name)
               VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'open', 'system:fleet', 'Fleet test')`,
        [`wf_w1130h02_${i}`, ORG, "u_" + ORG, first.weekOf, id, i + 1, JSON.stringify({ kind: "review", itemKey: `g:${i}`, ids: [id], name: "Ledger Recheck One", pill: "Keep",
          stakeCents: 268620, figure: "year", what: i ? `Reason ${i + 1}.` : "Gave $2,686.20 on Nov 3.", say: "Thank you for your gift." })]);
    const five = (await api("GET", "/home/five", tok)).body || {};
    const theirs = (five.open || []).filter(r => ids.includes(r.donorId));
    ok("rows stored before the fix are one slot for the one person", theirs.length === 1, (five.open || []).map(r => r.donorId));
    ok("and that slot lists the other rows' reasons", theirs[0] && (theirs[0].also || []).length === 2, theirs[0] && theirs[0].also);
  }

  // 3. A draft always has its buttons (WeekFive.jsx): never gated on the preview or the row's id.
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "client/src/components/home/WeekFive.jsx"), "utf8");
  const block = (src.match(/\{r\.say && <div[\s\S]{0,700}?<\/div>\}/) || [""])[0];
  ok("a draft shows Copy the draft and Write to them", /five-draft-copy/.test(block) && /five-draft-write/.test(block), block.slice(0, 200));
  ok("its buttons don't wait for the preview to be kept", !/data\.preview/.test(block));
});
