// shared/numbers/thankWindow.js · FIX-64 item 5. A COUNT OF GIFTS NOT THANKED SAYS WHICH DAYS IT COUNTS.
//
// One donor's count read 98 on Home (every date), 88 in the profile's Next line (a year of gifts) and 87 on the rail and
// in Atlas (since the org started with Steward), and only Home's card said which. Every count of one person's waiting
// gifts is now counted from the day the org started with Steward (stewardStart.js), the window Home's Thank-yous card
// and the Acknowledgments page use, and carries these words. Gifts from before that day are counted apart, in words of
// their own. Pure: the caller passes the start day.
"use strict";
const { formatCivil } = require("./orgTime");

const num = n => Number(n || 0).toLocaleString("en-US");
const day10 = d => String(d || "").slice(0, 10);
const gifts = n => `${num(n)} ${n === 1 ? "gift" : "gifts"}`;

// "since you started with Steward on November 23, 2026"
const sinceWords = since => (since ? `since you started with Steward on ${formatCivil(day10(since))}` : "");
// "from before you started with Steward"
const BEFORE_WORDS = "from before you started with Steward";

// [{ date }] -> { inside: the gifts dated on or after `since`, before: the rest }
function split(rows, since) {
  const s = day10(since), inside = [], before = [];
  for (const r of rows || []) (!s || day10(r.date) >= s ? inside : before).push(r);
  return { inside, before };
}

// "87 gifts since you started with Steward on November 23, 2026 and 11 from before you started with Steward"
function countWords(rows, since) {
  const { inside, before } = split(rows, since);
  if (!since) return gifts(inside.length);
  if (!inside.length) return `${gifts(before.length)} ${BEFORE_WORDS}`;
  return `${gifts(inside.length)} ${sinceWords(since)}${before.length ? ` and ${num(before.length)} from before that day` : ""}`;
}

module.exports = { sinceWords, BEFORE_WORDS, split, countWords };
