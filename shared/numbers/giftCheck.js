// shared/numbers/giftCheck.js · HONEST-16 item 1. A GIFT WHOSE AMOUNT NOBODY HAS CONFIRMED FEEDS NO ASK.
//
// Fleet, 16 Dec: a $999,999.99 test gift saved with no question "and immediately suggested a $1,499,000 ask". A gift
// saved through "This is larger than any gift on file. Save anyway?" (giftOutlier.js) carries amount_asked_at, and until
// a person presses "The amount is right" on the profile (amount_confirmed_at) it is UNCONFIRMED:
//   · it is money: it is in every total, the ledger and the receipts, because somebody said to save it;
//   · nobody in that person's household is asked for anything (mayAsk.js, the hold "check");
//   · it is in no suggested ask (ask.js), no at-stake figure (atRisk.js, Insights) and no usual gift (Drift);
//   · it is not "the largest gift on file" for the next question (giftOutlier.js), so one mistyped gift never
//     raises the line for the one after it.
"use strict";

// SQL: gift row `g` was saved through the question and nobody has confirmed its amount.
const UNCONFIRMED = (g = "g") => `(${g}.amount_asked_at IS NOT NULL AND ${g}.amount_confirmed_at IS NULL)`;
// SQL: gift row `g`'s amount may feed an ask or an at-stake figure.
const CONFIRMED = (g = "g") => `(${g}.amount_asked_at IS NULL OR ${g}.amount_confirmed_at IS NOT NULL)`;
// The same, for a row already read.
const isUnconfirmed = r => !!(r && r.amount_asked_at && !r.amount_confirmed_at);

// Drift reads a gift's day and its amount. The day is real; the amount is not yet, so until it is confirmed it reads
// as the person's usual gift (the median of their others, or 0 with none). rows: [{ date, amount, unconfirmed }].
function atUsual(rows) {
  if (!(rows || []).some(r => r.unconfirmed)) return rows || [];
  const sure = rows.filter(r => !r.unconfirmed).map(r => Number(r.amount) || 0).sort((a, b) => a - b);
  const m = sure.length >> 1, usual = !sure.length ? 0 : sure.length % 2 ? sure[m] : (sure[m - 1] + sure[m]) / 2;
  return rows.map(r => (r.unconfirmed ? { ...r, amount: usual } : r));
}

module.exports = { UNCONFIRMED, CONFIRMED, isUnconfirmed, atUsual };
