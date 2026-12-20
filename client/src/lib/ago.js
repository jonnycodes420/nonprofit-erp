// "today", "yesterday", "N days ago" for a screen (FIX-72 item 1): shared/numbers/ago.js, the one place they are written.
// Its own file, not lib/orgToday.js: the main script carries that one, and it is at its size budget (tests/page-budget.test.js).
import AGO from "../../../shared/numbers/ago.js";
export const { agoWords, agoLabel } = AGO;
