// fleet: "Board pack November gift count 204 vs month close 208 vs Overview 209 vs transactions posted 210, same dollars"
// fixed by: HONEST-6
// inputs: Reports → Board pack for last month; Finance → Month close for that month; Fundraising → Overview over the same dates (made-up data in the test's own org: three gifts, a $20 part-refund of one, one refunded in full)
//
// HONEST-6 item 3. On the walk org the four were 204 gifts (board pack, Overview: counted gifts), 208 (month close: every row,
// the 3 refund rows and a gift refunded in full included) and 210 (ledger lines). Where they should be one number they are
// one rule now (shared/numbers/giftCount.js): month close's "receipted" counts gifts, and a refund needs no receipt. Where
// they count different things each says so: the bookkeeper's file is rows, and says how many are gifts; the ledger says
// what a transaction is. Red on main: "receipted" counted the refund rows, and the file said its rows were gifts.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { civilDay, dayOffset } = require("../clock");

run(async () => {
  const tok = await freshOrg("org_fleet_w1201board", "Fleet W-1201-Board-01 (test)");
  const today = civilDay();
  const first = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = dayOffset(-1, Date.parse(first + "T17:00:00Z"));
  const ym = lastMonthEnd.slice(0, 7), from = `${ym}-01`, to = lastMonthEnd, mid = `${ym}-12`;
  const a = await person(tok, "Perpetua Lindqvist"), b = await person(tok, "Corwin Ashdown");
  const g1 = await give(tok, a, { amount: 100, date: mid });
  await give(tok, a, { amount: 60, date: mid });
  const g3 = await give(tok, b, { amount: 40, date: mid });
  const r1 = await api("POST", `/gifts/${g1}/refund`, tok, { amount: 20, date: mid, reason: "Paid twice by mistake" });
  const r2 = await api("POST", `/gifts/${g3}/refund`, tok, { amount: 40, date: mid, reason: "Card disputed" });
  ok("a part refund and a full refund are recorded", r1.status < 300 && r2.status < 300, [r1.status, r2.status, r1.body, r2.body]);

  const bp = (await api("GET", `/board-pack?from=${from}&to=${to}`, tok)).body || {};
  let packCount = null;
  const find = o => { if (!o || typeof o !== "object") return; if (o.key === "giftCount" && "value" in o) packCount = o.value; for (const v of Object.values(o)) if (v && typeof v === "object") find(v); };
  find(bp);
  const ov = (await api("GET", `/fundraising/overview?period=custom&from=${from}&to=${to}`, tok)).body || {};
  ok("the board pack and the Overview count the same gifts: two (one refunded in full is not a gift)", packCount === 2 && ov.period && ov.period.giftCount === 2, { packCount, overview: ov.period && ov.period.giftCount });
  const mc = (await api("GET", `/finance/month-close?month=${ym}`, tok)).body || {};
  const item = k => (mc.items || []).find(i => i.key === k) || {};
  ok("month close: the gifts with no receipt are counted as gifts, never the refund rows (2, by the board pack's rule)", item("receipted").count === 2, item("receipted"));
  ok("month close: the bookkeeper's file says it is rows, and how many are gifts", item("export").count === 5
    // HONEST-7 item 3: the other three rows are named for what they are, from the file's own rows (it said "3 refund or adjustment rows")
    && /^5 rows, \$140: 2 gifts, as Finance counts them; the other 3 are 2 refunds \(rows below zero\) and 1 gift refunded in full, kept beside its refund\./.test(item("export").sentence || ""), item("export"));
  ok("month close: the ledger says what it counts", /posted to the ledger for this month: each gift and each refund is its own line/.test(item("ledger").sentence || "") || item("ledger").count === 0, item("ledger"));
});
