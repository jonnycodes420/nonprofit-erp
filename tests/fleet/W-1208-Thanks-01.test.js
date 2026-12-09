// fleet: "Dec 31 gift due Dec 10; Jan 15 2027 due Dec 10 (36 days early); Feb 29 2028 due Dec 10 (446 days early). Due
// date is today plus 2 days regardless of gift date. Next step also labels Cash gifts as Stripe."
// fixed by: MONEY-2
// inputs: a gift dated a month back (made-up donor); a Cash gift on a person whose thank-you step a Stripe gift opened;
// the thank-you rule for Dec 31, Jan 15 2027 and Feb 29 2028 against today; the profile's Next step
//
// Read in code: openGiftThread (server/boot/helpers-3.js) counted its two days from today and never read the gift's
// date; the step's line named whoever opened the thread (the Stripe webhook) beside the Cash gift waiting. The step
// now counts from the later of the gift's date and today (shared/numbers/thankDue.js) and names the gift's own
// source (shared/numbers/giftSource.js). tests/thanks1-receipt-vs-thanks.test.js §7 runs it too.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1208t01";
const plus2 = d => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + 2); return t.toISOString().slice(0, 10); };
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1208-Thanks-01 (test)");
  const C = require("../clock"), today = C.civilDay();
  let thankFrom = null;
  try { ({ thankFrom } = require("../../shared/numbers/thankDue")); } catch (_) { /* the rule's module: missing before MONEY-2 */ }
  for (const d of ["2026-12-31", "2027-01-15", "2028-02-29"].filter(x => x > today))
    ok(`a gift dated ${d} is due ${plus2(d)}, never before it`, !!thankFrom && plus2(thankFrom(d, today)) === plus2(d));
  const who = await person(tok, "Euphemia Raskelly");
  await give(tok, who, { amount: 75, date: C.dayOffset(-30), paymentMethod: "check" });
  const [t] = await q(`SELECT due_date::text AS due, LEFT(opened_on::text, 10) AS opened FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, who]);
  ok("a gift dated a month back is due two days from today (the org's day it opened)", !!t && t.due === plus2(t.opened), t);
  await q(`UPDATE threads SET created_by='system:stripe-webhook', created_by_name='Stripe (online)' WHERE org_id=$1 AND donor_id=$2`, [ORG, who]);
  await give(tok, who, { amount: 20, date: today, paymentMethod: "cash" });
  const step = ((((await api("GET", `/threads?donorId=${who}&scope=all`, tok)).body) || {}).list || []).find(it => it.lastTouch && it.lastTouch.kind === "gift");
  ok("the Next step labels the Cash gift Cash, never Stripe", !!step && step.lastTouch.source === "Cash" && !/stripe/i.test(JSON.stringify(step.lastTouch)), step && step.lastTouch);
});
