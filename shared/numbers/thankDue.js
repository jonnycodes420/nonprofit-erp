// shared/numbers/thankDue.js · MONEY-2 item 8. A THANK-YOU IS NEVER DUE BEFORE ITS GIFT.
//
// Fleet (7 to 8 Dec): "Dec 31 gift due Dec 10; Jan 15 2027 due Dec 10 (36 days early); Feb 29 2028 due Dec 10
// (446 days early). Due date is today plus 2 days regardless of gift date." The thank step counts its two days
// (shared/threadShape.js NEXT_STEP_DEFAULTS.gift) from the LATER of the gift's date and today: a gift dated ahead
// is thanked after it comes in, and an old gift typed in today is still thanked within two days.
"use strict";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The day the thank step counts from: "YYYY-MM-DD" strings, so they compare as days.
function thankFrom(giftDay, today) {
  const g = DAY.test(String(giftDay || "")) ? String(giftDay) : null;
  return g && g > today ? g : today;
}

module.exports = { thankFrom };
