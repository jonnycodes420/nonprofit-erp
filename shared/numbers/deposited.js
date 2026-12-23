// shared/numbers/deposited.js · NUMBERS-3. WHAT "DEPOSITED" MEANS, ONCE.
//
// A gift is deposited when a deposit run holds it (an `imports` row with
// shape 'deposit' that was not undone, BUILD-88b) or a day it reached the bank
// is recorded (`gifts.deposited_on`: a payout's arrival, or FIX-59's "They
// were already deposited"). That is TRUTH-1's definition 1, and Finance, month
// close, the bookkeeper's file, the deposits file and QuickBooks' deposit mode
// all read it from here.
//
// `deposit_ref` NAMES a deposit when the bank line is known (a payout id, or
// `sheet:<date>`). It is not what makes a gift deposited. DEPOSIT_NAME() is the
// name the files and QuickBooks group by: the ref when there is one, else the
// run that holds it, else the day it reached the bank. A deposited gift always
// has a name, so it is never "not matched to a deposit".
//
// Banked money is a cheque, cash, a bank transfer or ACH. One list: month
// close used to leave out bank transfer and ACH and add blank and unknown;
// it now reads this, the list Finance and the truth key use.
"use strict";

// GIFTS-3: "Bank transfer (ACH)" is the one name the gift form now offers (shared/giftMethods.js).
const BANKED_METHODS = ["check", "cheque", "cash", "bank transfer", "ach", "bank transfer (ach)"];
const UNDEPOSITED_DAYS = 90;

const RUNS = "FROM imports im WHERE";
const ON_RUN = (g = "g") => `EXISTS (SELECT 1 ${RUNS} im.id = ${g}.import_id AND im.org_id = ${g}.org_id
                              AND im.shape = 'deposit' AND im.reversed_at IS NULL)`;
// SQL: gift `g` is deposited / on no deposit.
const DEPOSITED = (g = "g") => `(${ON_RUN(g)} OR COALESCE(${g}.deposited_on, '') <> '')`;
const NOT_DEPOSITED = (g = "g") => `(NOT ${ON_RUN(g)} AND COALESCE(${g}.deposited_on, '') = '')`;
// SQL: gift `g` came in as money somebody banks.
const BANKED = (g = "g") => `lower(trim(COALESCE(${g}.payment_method, ''))) IN (${BANKED_METHODS.map(m => `'${m}'`).join(", ")})`;
// SQL: the deposit's name, or '' when it is on none.
const DEPOSIT_NAME = (g = "g") => `COALESCE(NULLIF(${g}.deposit_ref, ''),
    CASE WHEN ${ON_RUN(g)} THEN 'deposit run ' || ${g}.import_id END,
    CASE WHEN COALESCE(${g}.deposited_on, '') <> '' THEN 'deposited ' || LEFT(${g}.deposited_on, 10) END, '')`;

// SQL: the words a person reads in a Deposit column: the payout or sheet, or
// the deposit run's own name; '' when the only fact is the day it reached the
// bank (that day is its own column, so it is not repeated as a name).
// FIX-86: a gift on file that a slip put on its deposit carries the run's own name (server/core/deposits.js runRef),
// so it reads as the run's name here too, never its id.
const DEPOSIT_LABEL = (g = "g") => `COALESCE((SELECT 'Deposit run: ' || im.name ${RUNS} ${g}.deposit_ref LIKE 'deposit run %' AND im.id = substr(${g}.deposit_ref, 13) AND im.org_id = ${g}.org_id),
    NULLIF(${g}.deposit_ref, ''),
    (SELECT 'Deposit run: ' || im.name ${RUNS} im.id = ${g}.import_id AND im.org_id = ${g}.org_id
        AND im.shape = 'deposit' AND im.reversed_at IS NULL), '')`;

// The same rules over a row already read: { deposit_ref, deposited_on, on_run, payment_method }.
const isDeposited = r => !!(r && (r.on_run || String(r.deposited_on || r.depositedOn || "").trim()));
const isBanked = r => BANKED_METHODS.includes(String((r && (r.payment_method ?? r.method)) || "").trim().toLowerCase());
function depositName(r) {
  const ref = String((r && (r.deposit_ref || r.depositRef)) || "").trim();
  if (ref) return ref;
  if (r && r.on_run && r.import_id) return `deposit run ${r.import_id}`;
  const on = String((r && (r.deposited_on || r.depositedOn)) || "").trim();
  return on ? `deposited ${on.slice(0, 10)}` : "";
}

// SQL: gift `g` can still go on a bank deposit. A gift paid through Stripe arrives in Stripe's own payout, never on a slip.
const CAN_GO_ON = (g = "g") => `(${require("./money").MONEY(g)} AND ${NOT_DEPOSITED(g)} AND ${g}.stripe_payment_id IS NULL)`;

// ── FIX-86 item 5 · WHAT A DEPOSIT HOLDS, added up from its gift rows as they are now, never from what was typed. ──
const HOLDS = (g = "g") => `COUNT(*)::int AS gifts, COALESCE(SUM(ROUND(${g}.amount * 100)), 0)::bigint AS cents`;
const held = r => ({ gifts: Number(r.gifts) || 0, cents: Number(r.cents) || 0 });
// Each slip's: the gifts it wrote and the ones on file it put on. Map: the slip's run -> { gifts, cents }.
async function heldBySlips(query, orgId, runIds) {
  if (!runIds.length) return new Map();
  const rows = await query(
    `SELECT x.run_id, ${HOLDS("g")} FROM gifts g
       JOIN (SELECT id AS gift_id, import_id AS run_id FROM gifts WHERE org_id = ? AND import_id = ANY(?::text[])
             UNION SELECT gift_id, batch_id FROM deposit_marks WHERE org_id = ? AND batch_id = ANY(?::text[]) AND undone_at IS NULL) x ON x.gift_id = g.id
      WHERE g.org_id = ? AND ${require("./money").MONEY("g")} AND g.refund_of IS NULL GROUP BY x.run_id`, [orgId, runIds, orgId, runIds, orgId]);
  return new Map(rows.map(r => [r.run_id, held(r)]));
}
// Each deposit made from gifts on file, newest first. FIX-59's "already deposited" marks and a slip's carry an import, and
// are no deposit of their own.
async function madeFromGifts(query, orgId, limit) {
  const rows = await query(
    `SELECT m.batch_id AS id, MAX(m.created_at) AS at, MAX(m.created_by_name) AS by, MAX(g.deposited_on) AS day, ${HOLDS("g")}
       FROM deposit_marks m JOIN gifts g ON g.id = m.gift_id AND g.org_id = m.org_id
      WHERE m.org_id = ? AND m.undone_at IS NULL AND m.import_id IS NULL AND ${require("./money").MONEY("g")}
      GROUP BY m.batch_id ORDER BY MAX(m.created_at) DESC LIMIT ${Number(limit) | 0}`, [orgId]);
  return rows.map(r => ({ id: r.id, at: r.at, by: r.by || null, day: r.day ? String(r.day).slice(0, 10) : null, ...held(r) }));
}
// The gifts to tick, newest first. `rule` is the SQL a gift must meet.
async function openGifts(query, orgId, rule) {
  const rows = await query(
    `SELECT g.id, g.donor_id, ${require("./giftPerson").PERSON_NAME("d")} AS name, LEFT(g.date, 10) AS date, ROUND(g.amount * 100)::bigint AS cents,
            g.payment_method AS method, g.check_number, f.name AS fund
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
      WHERE g.org_id = ? AND d.deleted_at IS NULL AND ${rule}
      ORDER BY g.date DESC, g.created_at DESC NULLS LAST, g.id LIMIT 500`, [orgId]);
  return rows.map(r => ({ id: r.id, donorId: r.donor_id, name: r.name, date: r.date, cents: Number(r.cents), method: r.method || null, checkNumber: r.check_number || null, fund: r.fund || null }));
}

module.exports = { CAN_GO_ON, heldBySlips, madeFromGifts, openGifts, BANKED_METHODS, UNDEPOSITED_DAYS, ON_RUN, DEPOSITED, NOT_DEPOSITED, BANKED, DEPOSIT_NAME, DEPOSIT_LABEL, isDeposited, isBanked, depositName };
