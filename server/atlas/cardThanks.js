// server/atlas/cardThanks.js · TWO PEOPLE, EACH WITH A THANK-YOU CARD FOR ONE GIFT: THE DONOR IS THANKED ONCE.
//
// Each card makes or takes a task of its own, so the one-press rule (server/mail/oneSend.js) saw two different emails. Here a
// card's press is named by the person and the gift's day, because one letter thanks for all of a day's gifts, and it keeps that
// name until the gift is marked thanked. Then the mark answers every later card, by the one rule (shared/numbers/thanks.js).
// A thank-you somebody writes by hand on a task doesn't come through here, so a second one on purpose still goes.
"use strict";
const ONCE = require("../core/oneSend");
const THANKS = require("../core/giftThanked");

const no = (error, sentence) => ({ status: 409, error, sentence });

// Somebody else's press has it: who, in place of "this is being sent".
async function goingNow(orgId, e, by) {
  if (!ONCE.isOnce(e) || e.code !== "being_sent") throw e;
  const her = e.last && e.last.created_by;
  const who = her && her === by.id ? "You are" : `${(await THANKS.colleague(orgId, her)) || "Somebody else"} is`;
  return no("being_sent", `${who} sending them a thank-you right now, so nothing was sent twice.`);
}

// Already thanked: by whom and when, or null when the gift still waits.
async function already(orgId, giftId, zone) {
  const g = await THANKS.thankedBy(orgId, giftId);
  if (!g) return null;
  const at = o => new Date(g.at).toLocaleString("en-US", { timeZone: zone, ...o });
  const when = g.at ? ` on ${at({ month: "long", day: "numeric" })} at ${at({ hour: "numeric", minute: "2-digit" })}` : "";
  return `${g.who ? `${g.who} already thanked them for this gift` : "This gift was already thanked"}${when}`;
}

// The card is for two things, and only the thank-you is done: a gift with no receipt yet still gets its receipt.
async function receiptAlone(thanked, receipt) {
  const r = await receipt();
  if (!r || r.onFile) return no("already_thanked", `${thanked}, so nothing was sent.`);
  if (r.error) return { status: r.status, error: "receipt_failed", sentence: `${thanked}, and the receipt was not sent: ${r.why}.` };
  return { ...r, thankYouSent: false, taskId: null, said: `${r.receiptSent ? "Sent the receipt." : "Made the receipt, but it was not emailed."} ${thanked}, so no second thank-you went.` };
}

// One card at a time: send() is the thank-you and the receipt, receipt() the receipt alone. The answer is theirs, or a refusal.
async function once({ orgId, gift, by, zone }, { send, receipt }) {
  let press;
  try { press = await ONCE.recordPress({ orgId, to: "", what: "Thank-you card", by, about: `thanks-card:${gift.donor_id}:${gift.day || gift.id}` }); }
  catch (e) { return goingNow(orgId, e, by); }
  try {
    const thanked = await already(orgId, gift.id, zone);
    return thanked ? await receiptAlone(thanked, receipt) : await send();
  } finally { await ONCE.letGo(press); }
}

module.exports = { once };
