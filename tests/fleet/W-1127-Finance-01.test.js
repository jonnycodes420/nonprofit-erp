// fleet: "Tidewater's Next move in Harborlight still says 'Your gift of $15,000' for two $7,500 gifts ... a person with 2 to 6 gifts still shows Next move 'First gift, no second yet' while the same page says gave twice, 3 times, or 5 times."
// fleet (27 Nov, first night): "A next-move draft merges two same-day gifts ($1,000 plus $25) into 'Your gift of $1,025' as if one gift"
// fixed by: NUMBERS-11 (the move; the draft in NUMBERS-10)
// inputs: a person's Next move and thank-you draft after two gifts on one day ($7,500 and $7,500; // fixed by: NUMBERS-11 (the move; the draft in NUMBERS-10),000 and $25) (made-up data in the test's own org)
//
// The fleet's shapes, made up, in an org of this file's own:
//   · Tidemark gave $5,000 two years running, then two $7,500 gifts on one day: its next move names "$7,500 and
//     $7,500", never "gift of $15,000";
//   · Quillon gave twice on one day and never before: never "First gift, no second yet" (the move counted giving
//     days, not gifts);
//   · the thank-you draft for Quillon's day names each gift ("your gifts of $40 and $60"), never "$100".
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, person, give, wait, run } = require("./lib/org");

const ORG = "org_fleet_w1127f01";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1127-Finance-01 (test)");
  const tid = await person(tok, "Tidemark Trust", { kind: "organization" });
  for (const [a, d] of [[5000, -770], [5000, -400], [7500, -40], [7500, -40]]) await give(tok, tid, { amount: a, date: dayOffset(d), paymentMethod: "check" });
  const qid = await person(tok, "Quillon Ashby");
  await give(tok, qid, { amount: 40, date: dayOffset(-1), paymentMethod: "check" });
  await give(tok, qid, { amount: 60, date: dayOffset(-1), paymentMethod: "check" });

  let deck = null;
  for (let i = 0; i < 30; i++) { const r = await api("GET", "/insights", tok); deck = r.body; if (r.status === 200 && deck && !deck.preparing && !deck.stale) break; await wait(500); }
  const items = ((deck && deck.cards) || []).flatMap(c => (c.items || []).map(i => ({ ...i, kind: c.kind })));
  const of = id => items.filter(i => (i.ids || []).includes(id));
  const tWords = of(tid).map(i => [i.what, i.how && i.how.say].join(" ")).join(" ");
  ok("Tidemark's move names each $7,500 gift, never \"gift of $15,000\"", /\$7,500 and \$7,500/.test(tWords) && !/gift of \$15,000/.test(tWords), tWords.slice(0, 400));
  ok("two gifts on one day are never \"First gift, no second yet\"", items.length > 0 && !of(qid).some(i => i.kind === "second_gift"), of(qid).map(i => i.kind));

  let drafts = [];
  for (let i = 0; i < 20 && !drafts.length; i++) { drafts = await q(`SELECT body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, qid]); if (!drafts.length) await wait(400); }
  await wait(800);
  drafts = await q(`SELECT body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, qid]);
  ok("one thank-you draft for the day names each gift (\"your gifts of $40 and $60\"), never one gift of $100",
    drafts.length === 1 && /your gifts of \$40 and \$60\b/.test(drafts[0].body || "") && !/\$100\b/.test(drafts[0].body || ""), drafts.map(d => String(d.body || "").slice(0, 200)));
});
