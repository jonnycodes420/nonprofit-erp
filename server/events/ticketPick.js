// server/events/ticketPick.js · DONOR-2. WHICH TICKET A LOOK'S FORM ASKED FOR.
//
// The Classic event page posts one ticket type as `levelId` and `quantity`. The
// event page in a look shows every ticket type with its own number box
// (`q_<level id>`), so the same plain form POST works with no script at all.
// The checkout is one ticket type at a time (donateHandler prices one level), so
// a form that asks for two kinds is answered in words, and nothing is charged.
// Pricing is never read from the form: the server prices the level, as before.
"use strict";
const MAX_QTY = 50;   // shared/eventShape.js MAX_QTY

function pickTicket(body) {
  const b = body || {};
  if (String(b.levelId || "").trim()) return { levelId: String(b.levelId), quantity: String(b.quantity || "1") };
  const asked = Object.keys(b).filter(k => /^q_[A-Za-z0-9_-]{1,64}$/.test(k))
    .map(k => ({ levelId: k.slice(2), n: Math.min(MAX_QTY, Math.max(0, parseInt(b[k], 10) || 0)) }))
    .filter(x => x.n > 0);
  if (!asked.length) return { error: "Choose how many tickets you would like." };
  if (asked.length > 1) return { error: "One kind of ticket at a time, please. Buy the first, then come back for the other." };
  return { levelId: asked[0].levelId, quantity: String(asked[0].n) };
}

module.exports = { pickTicket };
