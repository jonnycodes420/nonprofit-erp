// fleet: "Deleting a gift leaves no line on the donor profile timeline, although the delete dialog promises 'one line on their timeline says so'. The gift card and row simply vanish. Pledge deletes do leave lines."
// fixed by: NUMBERS-13 item 5
// inputs: a gift with nothing to cancel, deleted from the profile, then Undo (made-up person)
//
// The delete wrote a timeline line only when it cancelled a thank-you (NUMBERS-10). Every delete now leaves one line, as
// a pledge delete does ("Gift deleted: $40 of …"), and Undo takes it away. The dialog says exactly that.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { dayOffset } = require("../clock");

const ORG = "org_fleet_w1201del";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet Delete Walk");
  const who = await person(tok, "Linnea Strathmore");
  const gid = await give(tok, who, { amount: 40, date: dayOffset(-60), paymentMethod: "Check" });
  await q(`UPDATE tasks SET voided_at=NOW(), voided_reason='test' WHERE org_id=$1 AND source_gift_id=$2`, [ORG, gid]);
  await q(`UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='test' WHERE org_id=$1 AND opening_gift_id=$2`, [ORG, gid]);
  const lines = async () => (await api("GET", `/donors/${who}`, tok)).body.interactions.map(i => String(i.note || "")).filter(n => /^Gift deleted:|^Thank-you cancelled:/.test(n));
  const del = await api("DELETE", `/gifts/${gid}`, tok);
  const l1 = await lines();
  ok("deleting the gift leaves one line on their timeline, naming it", del.status === 200 && l1.length === 1 && /^Gift deleted: \$40 of /.test(l1[0]), { del: del.body, l1 });
  const un = await api("POST", `/gifts/${gid}/restore`, tok, {});
  ok("Undo puts the gift back and takes the line away", un.status === 200 && (await lines()).length === 0);
  const words = fs.readFileSync(path.join(__dirname, "..", "..", "client/src/lib/giftDeleteWords.js"), "utf8");
  ok("the dialog promises exactly that: one line, every time", /One line on their timeline says the gift was deleted\./.test(words));
});
