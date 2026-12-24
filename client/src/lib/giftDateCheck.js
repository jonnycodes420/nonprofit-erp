// INPUT-1 item 4 · A GIFT DATE HAS TO BE POSSIBLE.
// The rule is shared/giftDateOdd.js. A new gift is asked about by the server, once, with its other questions
// (lib/farOutside.js sendAsking); this is the question an edit of a gift's date asks.
import { fmtDay } from "./money";
import { orgTodayCivil } from "./orgToday";
import { oddGiftDate } from "../../../shared/giftDateOdd.js";

// true = save as typed; false = she chose to change it.
export async function confirmGiftDate(askConfirm, date, today = orgTodayCivil()) {
  const odd = oddGiftDate(date, today);
  if (!odd) return true;
  return !!(await askConfirm({ title: `Is ${fmtDay(odd.date)} right?`, body: `${odd.why} Keep the date as typed, or change it.`, yes: "Yes, keep it", no: "Change it" }));
}
