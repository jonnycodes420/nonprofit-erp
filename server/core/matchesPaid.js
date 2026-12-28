// server/core/matchesPaid.js · FIX-112. A COMPANY'S MATCH ARRIVED IN A FILE: THE MATCH IT WAS PROMISED AS IS PAID BY IT.
//
// Steward keeps an expected match as a promise on the company (shared/giftCredit.js). The promises are the pledges
// product's (server/pledges/matchPaid.js registers here); the gift is Core's. Undo opens the promise again (giftsGone.js).
"use strict";
let pay = null;
const register = f => { pay = f; };

// matches: [{ giftId, companyId, cents }] → how many promises were paid
async function matchesPaid(x, orgId, matches) {
  if (!matches.length) return 0;
  if (!pay) require("../boot/signalReaders");
  let n = 0;
  for (const m of matches) {
    const pledgeId = await pay(x, orgId, m);
    if (!pledgeId) continue;
    await x.run("UPDATE gifts SET pledge_id=?, type=CASE WHEN type='cash' THEN 'pledge payment' ELSE type END WHERE id=? AND org_id=?", [pledgeId, m.giftId, orgId]);
    await x.recalcPledgePayment(pledgeId, orgId);
    n++;
  }
  return n;
}

module.exports = { register, matchesPaid };
