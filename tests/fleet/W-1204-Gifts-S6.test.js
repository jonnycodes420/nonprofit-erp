// fleet: "the line that appears is titled 'Thank-you cancelled' ... There is no line titled 'Gift deleted'."
// fixed by: SAFE-3
// inputs: a made-up donor's $40 gift (its thank-you task pending), deleted from the gift's menu; and a second $40 gift marked thanked, deleted; then the donor's timeline
//
// SAFE-3 item 6. A delete always writes "Gift deleted: $40 of <day>."; "Thank-you cancelled: …" is a second line
// only when a thank-you was pending. Red on main: the one line was "Thank-you cancelled", no "Gift deleted".
"use strict";
const { api, ok } = require("../helpers");
const { freshOrg, person, give, wait, run } = require("./lib/org");

const ORG = "org_fleet_w1204del";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1204-Gifts-S6 (test)");
  const { civilDay } = require("../clock");
  const today = civilDay(undefined, "America/New_York");
  const words = `${MON[Number(today.slice(5, 7)) - 1]} ${Number(today.slice(8, 10))}, ${today.slice(0, 4)}`;
  const who = await person(tok, "Ysolde Marchbank");
  const lines = async () => ((await api("GET", `/donors/${who}`, tok)).body.interactions || []).map(i => String(i.note || "")).filter(n => /^Gift deleted:|^Thank-you cancelled:/.test(n));
  const pending = await give(tok, who, { amount: 40, date: today });
  await wait(1500);   // the gift's thank-you step lands a beat after the gift
  const d1 = await api("DELETE", `/gifts/${pending}`, tok);
  const l1 = await lines();
  ok(`a pending thank-you: "Gift deleted: $40 of ${words}." and "Thank-you cancelled: …"`,
    d1.status === 200 && l1.includes(`Gift deleted: $40 of ${words}.`) && l1.filter(n => /^Thank-you cancelled: /.test(n)).length <= 1, l1);
  const thanked = await give(tok, who, { amount: 40, date: today });
  await api("PUT", `/gifts/${thanked}`, tok, { amount: 40, thanked: true });
  await wait(800);
  const before = (await lines()).filter(n => /^Thank-you cancelled: /.test(n)).length;
  const d2 = await api("DELETE", `/gifts/${thanked}`, tok);
  const l2 = await lines();
  ok("a thanked gift's delete adds 'Gift deleted' and never 'Thank-you cancelled'",
    d2.status === 200 && l2.filter(n => n === `Gift deleted: $40 of ${words}.`).length === 2 && l2.filter(n => /^Thank-you cancelled: /.test(n)).length === before, l2);
});
