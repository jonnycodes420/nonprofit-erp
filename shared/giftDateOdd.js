// shared/giftDateOdd.js · INPUT-1 item 4, FIX-90 item 6. A GIFT DATE THAT LOOKS LIKE A SLIP.
//
// Before 1970, or more than a year ahead. It asks and never blocks (an estate's old gift is real). The server asks it once,
// with the gift form's other questions (server/donors/giftAsks.js), so every door a person types a gift into asks it: it
// used to live in two forms of the browser, and a gift typed anywhere else saved 1900 with no question. An edit of a gift's
// date asks in the browser with the same rule (client/src/lib/giftDateCheck.js).
export const OLD_BEFORE = "1970-01-01";
const plusYear = d => `${Number(d.slice(0, 4)) + 1}${d.slice(4, 10)}`;

export function oddGiftDate(date, today) {
  const d = String(date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  if (d < OLD_BEFORE) return { date: d, why: "That is before 1970." };
  if (d > plusYear(String(today).slice(0, 10))) return { date: d, why: "That is more than a year from today." };
  return null;
}
