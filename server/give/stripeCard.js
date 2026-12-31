// server/give/stripeCard.js · FLOWS-15 item 6 (W-1116-Atlas-30). THE STRIPE CARD SAYS TWO
// THINGS, EACH TRUE ON ITS OWN, AND ONE WEEKLY RATE.
//
// The expanded panel read "Connected, synced 5 days ago", "Stripe Healthy" and "Take gifts on your
// giving pages: On", while the same panel offered "Set up Stripe to accept online donations" and
// the public giving page said "Not open yet". "On" was "Stripe Connect finished OR any Stripe gift
// in the last thirty days" (routes/give.js), and the gifts Steward READ from Stripe's history
// counted, so reading the history turned taking gifts on. The panel also gave two weekly rates,
// "about 6.1 gifts a week" and "about 5.5 gifts a week": one from the gifts the pages took, one
// from the history connection's gifts, each through its own rhythm.
//
// THE RULE:
//   · Take gifts on your giving pages is the public page's own check (server/give/takesGifts.js
//     accountTakesGifts: Stripe connected and an account on file). On exactly when the page is open.
//   · Read your Stripe history is the history connection's own state, and says only that.
//   · One weekly rate for the card: shared/connections.js rhythmOf over every Stripe gift either
//     half brought in, its window named. The halves never carry a rate of their own.
"use strict";
const { accountTakesGifts, orgLinked } = require("./takesGifts");

const PAGES_ON = "On. Your giving pages take gifts through your Stripe account.";
const PAGES_DEMO = "This is a demo, so its giving pages take no gifts. The Stripe account connected before stays on file.";   // FIX-254
const PAGES_OFF = "Off. Your giving pages show donors \"Not open yet\" until Stripe is set up for them.";

// main-fix: an instant is read as the ORG's civil date, as `today` is. Its UTC
// date said "4 days ago" for a read 5 org-days ago every evening in a US org
// (flows15 §6 red after 7 PM Eastern). A bare date stays as it is.
function ago(at, today, org = null) {
  const OT = require("../../shared/numbers/orgTime");   // HONEST-15 item 5: the one relative day
  const d = OT.orgDayOf(at, org || {});
  return d && today ? OT.agoWords(OT.daysBetween(d, String(today).slice(0, 10))) : null;
}

// card: the Stripe card as routes/give.js built it; org: the orgs row; C: shared/connections.js;
// ownDates / historyDates: the gift dates each half brought in; historyCard: the provider card the
// history half was made from (or null); today: the org's civil today.
function settleStripeCard(card, { org, C, ownDates = [], historyDates = [], historyCard = null, today }) {
  if (!card) return card;
  const takes = accountTakesGifts(org);
  const pages = (card.parts || []).find(p => p.key === "pages");
  // SAFE-3 item 1: Stripe refused a gift. Its reason, in its words, is the pages half's sentence.
  const refusal = require("./stripeRefusal").cardNotice(org);
  if (pages) Object.assign(pages, { connected: takes, sentence: takes && !orgLinked(org) ? PAGES_DEMO : refusal || (takes ? PAGES_ON : PAGES_OFF),
    action: takes ? null : "connect", actionLabel: takes ? null : (refusal ? "Fix it in Stripe" : "Set up Stripe") });
  const history = (card.parts || []).find(p => p.key === "history");
  const reads = !!(history && history.connected);
  if (history && reads) {
    const when = ago(historyCard && historyCard.lastSyncedAt, today, org);
    history.sentence = `On. Steward reads the gifts Stripe already holds onto your donor records${when ? `; it last read them ${when}` : ""}.`;
  }
  // The card: connected when either half is; its status and its one rate over every Stripe gift.
  const connected = takes || reads;
  const dates = [...new Set([...(ownDates || []), ...(historyDates || [])])];
  const lastGiftDate = dates.slice().sort().pop() || null;
  const a = C.assessConnection({ connected, lastError: historyCard && historyCard.status === "broken" ? historyCard.sentence : null,
    lastGiftDate, giftDates: dates, today });
  Object.assign(card, {
    lastGiftDate,   // FIX-72 item 1: the newest gift either half brought in, so "last gift" is never the pages' older one
    connected, status: a.status, sentence: a.sentence, statusDefinition: a.definition,
    rhythmSentence: a.rhythm ? a.rhythm.sentence : null, rhythm: a.rhythm || null, silentDays: a.silentDays ?? null, quietAfterDays: a.quietAfterDays ?? null,
    takesGifts: takes, readsHistory: reads, stripeRefusal: refusal,
    credentialHeld: card.credentialHeld || !!(historyCard && historyCard.credentialHeld),   // CONNECT-5: by either half
  });
  return card;
}

module.exports = { settleStripeCard, ago, PAGES_ON, PAGES_OFF };
