// shared/numbers/money.js · NUMBERS-3. WHAT A TOTAL COUNTS AS MONEY.
//
// One predicate, and every money sum in Steward reads it:
//   · hard credit only. A gift row typed as a soft or matching credit is
//     recognition, never money (creditTypes.js, FIX-49); a soft-credit pointer
//     (gift_soft_credits) is never a gift row at all;
//   · a refund is a negative row and comes off the total (it is money that
//     went back out), but it is never a gift: GIFT() is money above zero;
//   · a row she marked Not a gift (Review, INSIGHTS-1) leaves `gifts` for
//     Finance (insight_reviews keeps it), so it is in no total by construction.
// A deleted person's gifts count toward nothing (LIVE), and nor do their ledger
// rows (LEDGER_LIVE, TRASH-1).
"use strict";
const { lazy } = require("../../server/shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const giftCheck = lazy(() => require("./giftCheck"));
const { NOT_CREDIT, isCredit } = require("../../server/money/creditTypes");
const M = require("../../server/money/cents");

// SQL: gift row `g` is money in a total.
// TRUTH-6: a scheduled gift (dated after today, scheduled.js) is money on its
// date, not before: it is in no total until then.
// FIX-66 item 1: MONEY is countsInTotals' row rule: a hard credit, confirmed (giftCheck.js), received by today.
const { SCHEDULED } = require("./scheduled");
const CT = require("./countsInTotals");
const MONEY = (g = "g") => CT.COUNTS_ROW(g);
// SQL: gift row `g` is a gift: money above zero (a refund is not a gift).
// MONEY-4: a gift refunded in full (Record a refund) stays on file, netted to
// $0 by its refund row, and is no longer a gift: the count drops only then.
const GIFT = (g = "g", asOf = null) => `(${CT.COUNTS_ROW(g, asOf)} AND ${g}.amount > 0 AND ${g}.refunded_in_full IS NOT TRUE)`;
// HOUSE-2 item 2 · SQL: gift row `g` was not refunded in full, and is above $0 and not refunded in full: GIFT's
// parts, for a read that leaves out credit rows its own way. They live here because they decide which gift rows
// count; arch-check's `money-predicates` fails a copy written anywhere else.
const NOT_REFUNDED = (g = "g") => `${g}.refunded_in_full IS NOT TRUE`;
// FIX-70 item 5: and somebody confirmed its amount. KEPT alone decided a first gift, a last gift, a rhythm, a lapse, a
// donor count and which gift waits for a thank-you, so a $9,999,999 gift nobody had confirmed was still "their latest gift".
const KEPT = (g = "g") => `(${g}.amount > 0 AND ${NOT_REFUNDED(g)} AND ${giftCheck().CONFIRMED(g)})`;
// FIX-261 · SQL: gift row `g` is a day somebody gave, for a rhythm: a hard credit above $0 that was not given back in full. A refund
// row and a credit row are nobody's gift. Unlike GIFT it keeps a gift whose amount nobody has confirmed: its day is real, and its
// amount is read at the person's usual (giftCheck.js atUsual, HONEST-16).
const GAVE = (g = "g") => `(${NOT_CREDIT(g)} AND ${g}.amount > 0 AND ${NOT_REFUNDED(g)})`;
// SQL: person `d` counts: not deleted, and (FIX-66) not erased. An erased person's gifts are on the named erased line only.
// ATLAS-29: a gift's person, found by id in a subquery of its own: `FROM gifts g JOIN ${GIVER("g")} d ON TRUE`. The same rows as a
// plain join on donors (id is the key). Joined plainly, these long filters made the planner take an organization's gifts for one
// row and read every donor again for each: with 30,000 donors, Finance > Funds and Post to the books timed out (503).
const GIVER = (g = "g") => `LATERAL (SELECT p.* FROM donors p WHERE p.id = ${g}.donor_id AND p.org_id = ${g}.org_id LIMIT 1)`;
const LIVE = (d = "d") => CT.PERSON_COUNTS(d);
// TRASH-1 · SQL: ledger row `t` (fin_transactions) is not the money of a person
// in the trash. The person is the row's gift's donor (a gift moves on merge),
// else the row's own donor_id; a row naming nobody always counts. Trashing is a
// flag, so nothing is deleted: bring the person back and the row counts again,
// to the cent. Every ledger read goes through this (LEDGER_FUND_ROWS has it inside).
const LEDGER_NOT_TRASHED = (t = "ft") => `NOT EXISTS (SELECT 1 FROM donors lv WHERE lv.org_id = ${t}.org_id AND lv.deleted_at IS NOT NULL
    AND lv.id = COALESCE((SELECT lg.donor_id FROM gifts lg WHERE lg.org_id = ${t}.org_id AND lg.id = ${t}.gift_id), ${t}.donor_id))`;
// HONEST-8 item 4 · SQL: ledger row `t` is not a scheduled gift's row before its day. Fleet: "Finance Unrestricted carries
// scheduled (future dated) gifts while Posted excludes them ... and the Monthly Breakdown month rises while Money in does
// not." Posted and Money in read MONEY (DUE); every ledger figure now reads the same rule, here, once: a gift dated after
// today is in no ledger figure (a fund balance, Unrestricted, a month, FY revenue, cash) until its day, as it is in no gift total.
const LEDGER_DUE = (t = "ft") => `NOT EXISTS (SELECT 1 FROM gifts sg WHERE sg.org_id = ${t}.org_id AND sg.id = ${t}.gift_id AND ${SCHEDULED("sg")})`;
// Every ledger FIGURE reads this: not a trashed person's money, and not a scheduled gift before its day. The org's data
// export reads LEDGER_NOT_TRASHED, so a scheduled gift's row is still exported.
// FIX-66 item 1: and not the line of a gift that does not count (nobody confirmed it, or its person was erased).
const LEDGER_LIVE = (t = "ft") => `(${LEDGER_NOT_TRASHED(t)} AND ${LEDGER_DUE(t)} AND ${CT.LEDGER_GIFT_COUNTS(t)})`;
// SQL: the money total of gift rows `g`, in dollars (0 when none), with an
// optional further condition on the row (NUMBERS-5: a report column, a per-person
// total, a window). The credit rule is inside the sum, so no caller can forget it.
const and = where => (where ? ` AND (${where})` : "");
const MONEY_SUM = (g = "g", where = "") => `COALESCE(SUM(${g}.amount) FILTER (WHERE ${MONEY(g)}${and(where)}), 0)`;
// The same total in whole cents (bigint).
const MONEY_CENTS = (g = "g", where = "") => `COALESCE(SUM(ROUND(${g}.amount * 100)) FILTER (WHERE ${MONEY(g)}${and(where)}), 0)::bigint`;

// The same rules for rows already read: { amount | cents, type }.
const centsOf = r => (r.cents != null ? Number(r.cents) : (M.toCents(String(r.amount ?? "0")) ?? 0));
// A row read with `scheduled: true` (its day has not come, scheduled.js) is not money yet.
const isMoney = r => !isCredit(r && (r.type ?? r.gift_type)) && !(r && r.scheduled === true) && !(r && (r.unconfirmed === true || (r.amount_asked_at && !r.amount_confirmed_at) || r.erased_at || r.donor_erased_at));
const isGift = r => isMoney(r) && centsOf(r) > 0 && !(r.refunded_in_full === true || r.refundedInFull === true);
const sumCents = rows => (rows || []).filter(isMoney).reduce((n, r) => n + centsOf(r), 0);

// TRUTH-2 · A DONOR COUNT. The people who gave in a set of rows: a gift above
// zero (a $0 row or a refund makes nobody a donor), from a person who is not
// erased (an erased person counts nowhere; their gifts stay in the money).
// Fundraising said 363 and the Giving summary 362 when one person's only row
// was a $0 gift. Needs person alias `d` joined.
// FLOWS-9: a person whose only gift was refunded in full gave nothing (GIFT's own refund rule).
// NUMBERS-11 item 3: the rule lives in donorCount.js, which Year over year reads too.
const GIVERS = require("./donorCount").GIVERS;

// SQL: dated before a day (bind it). FIX-151: the gifts from before the day sending to the books starts.
const DATED_BEFORE = (g = "g") => `${g}.date < ?`;

// FIX-313: of these gift ids, the ones that still count as a gift (not deleted, not refunded in full).
const countingGiftIds = async (query, orgId, ids) => (ids.length ? await query(`SELECT g.id FROM gifts g WHERE g.org_id=? AND g.id = ANY(?) AND ${GIFT("g")}`, [orgId, ids]) : []).map(r => r.id);

module.exports = { countingGiftIds, GAVE, DATED_BEFORE, GIVERS, GIVER, MONEY, GIFT, KEPT, NOT_REFUNDED, LIVE, LEDGER_LIVE, LEDGER_NOT_TRASHED, LEDGER_DUE, MONEY_SUM, MONEY_CENTS, isMoney, isGift, sumCents, centsOf };
