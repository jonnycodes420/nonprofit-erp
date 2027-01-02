// shared/numbers/booksGifts.js · BOOKS-1. STEWARD'S SIDE OF THE QUICKBOOKS CHECK: WHICH GIFTS, AND THEIR CENTS.
//
// server/qbo/morningCheck.js compares these with what QuickBooks holds. Real money from a live person, on a deposit
// (deposited.js): never a sample, stock or in-kind, a credit row, or a gift refunded in full.
"use strict";
const T = require("./orgTime");
const { DEPOSITED, DEPOSIT_NAME, ON_RUN } = require("./deposited");
const { MONEY, GIFT, LIVE } = require("./money");
const { PERSON_NAME } = require("./giftPerson");

// The day it reached the bank: the recorded day, else the day its deposit run was saved (deposited.js's own run).
const RUN_DAY = g => ON_RUN(g).replace("EXISTS (SELECT 1", `(SELECT to_char(${T.orgDateOfSql("COALESCE(im.committed_at, im.started_at)", T.orgTzSql(`${g}.org_id`))}, 'YYYY-MM-DD')`);
// The day the bank shows a gift's money: the recorded day, else the day its slip says it was deposited (QuickBooks is sent that one
// too), else the day the slip was saved. Empty on no deposit. The deposits file goes by it (FIX-314).
const SLIP_DAY = g => ON_RUN(g).replace("EXISTS (SELECT 1", () => "(SELECT SUBSTRING(im.summary_json->>'depositDate' FROM '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')");
const BANK_DAY = g => `COALESCE(NULLIF(LEFT(${g}.deposited_on, 10), ''), ${SLIP_DAY(g)}, ${RUN_DAY(g)})`;
const COLS = `g.id, g.donor_id, LEFT(g.date, 10) AS date, ROUND(g.amount::numeric * 100)::bigint AS cents,
    ROUND(COALESCE(g.processor_fee_amount, 0)::numeric * 100)::bigint AS fee_cents, ${DEPOSIT_NAME("g")} AS deposit,
    COALESCE(NULLIF(LEFT(g.deposited_on, 10), ''), ${RUN_DAY("g")}) AS deposit_day`;
const FROM = "FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id";

// Deposited gifts to account for: on a deposit between two days and not in `settled`, or named. Args: org, non-cash types,
// ids, from, through, then `settled`'s own. `settled` is a condition on s.id and s.cents.
const scopeSql = settled => `SELECT * FROM (SELECT ${COLS} ${FROM}
       WHERE g.org_id = ? AND ${LIVE("d")} AND ${GIFT("g")} AND ${DEPOSITED("g")} AND COALESCE(g.is_sample, false) = false
         AND NOT (LOWER(TRIM(COALESCE(g.type, ''))) = ANY(?))) s
      WHERE s.id = ANY(?) OR (s.deposit_day BETWEEN ? AND ? AND NOT (${settled}))
      ORDER BY s.deposit_day, s.id`;
// Args: org, ids.
const BY_ID = `SELECT ${COLS} ${FROM} WHERE g.org_id = ? AND g.id = ANY(?) AND ${LIVE("d")} AND ${MONEY("g")}`;
// One person's gifts between two days that didn't come from QuickBooks. Args: org, person, from, to.
const NEARBY = `SELECT ${COLS} ${FROM} WHERE g.org_id = ? AND g.donor_id = ? AND ${LIVE("d")} AND ${GIFT("g")} AND g.read_from_vendor IS NULL
    AND LEFT(g.date, 10) BETWEEN ? AND ? ORDER BY g.date, g.id LIMIT 50`;
// A check's row to its gift and that gift's person, by name. `id` is the SQL for the gift's id, `org` for the org's.
const toGift = (alias, id, org) => `LEFT JOIN gifts ${alias} ON ${alias}.id = ${id} AND ${alias}.org_id = ${org}`;
const toPerson = (alias, gift, org) => `LEFT JOIN donors ${alias} ON ${alias}.id = ${gift}.donor_id AND ${alias}.org_id = ${org}`;
// The living, unerased person behind an id, for a row that only may name one.
const toLivePerson = (alias, id, org) => `LEFT JOIN donors ${alias} ON ${alias}.id = ${id} AND ${alias}.org_id = ${org} AND ${alias}.deleted_at IS NULL AND ${alias}.erased_at IS NULL`;
const nameOr = (alias, other) => `CASE WHEN ${alias}.id IS NOT NULL THEN ${PERSON_NAME(alias)} ELSE ${other} END`;
// Another gift whose id starts the same: QuickBooks keeps 21 characters of one (FIX-296). Args: org, the start as a LIKE, id.
const LIKE_ID = "SELECT 1 FROM gifts WHERE org_id=? AND id LIKE ? AND id <> ?";
// Still the same money: the gift's cents today are `cents`.
const STILL = (alias, cents) => `ROUND(${alias}.amount::numeric * 100) = ${cents}`;

// A person who can be given a gift. Args: id, org.
const PERSON = "SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL AND erased_at IS NULL";

const whole = v => Number(v || 0);   // a BIGINT of cents, which the driver hands over as text
const asGift = r => ({ id: r.id, donorId: r.donor_id, date: r.date, cents: whole(r.cents), feeCents: whole(r.fee_cents), deposit: r.deposit || null, depositDay: r.deposit_day || null });
const total = (rows, f = r => r.cents) => rows.reduce((n, r) => n + whole(f(r)), 0);

// The people behind these Stripe payments, for the lines of a payout. Args: org, payment ids.
const BY_PAYMENT = `SELECT g.stripe_payment_id AS pi, ${require("./giftPerson").PERSON_ID("d")} AS donor_id, ${PERSON_NAME("d")} AS name ${FROM} WHERE g.org_id = ? AND g.stripe_payment_id = ANY(?)`;

module.exports = { BANK_DAY, FROM, BY_PAYMENT, scopeSql, BY_ID, NEARBY, LIKE_ID, PERSON, toGift, toPerson, toLivePerson, nameOr, STILL, whole, asGift, total };
