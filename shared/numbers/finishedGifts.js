// shared/numbers/finishedGifts.js · FIX-108. WHICH OF THE LAST 30 DAYS' GIFTS ARE FINISHED, AND WHAT THE REST STILL NEED.
//
// The gifts are thankLine.js's: every gift owed a thank-you, dated in the last 30 days, never before the day the org started
// with Steward. A gift is FINISHED when every part that applies to it is done:
//   thanked        always: thanks.js THANKED
//   receipted      while tax receipts are on, for a gift of $250 or more after refunds from anybody but a foundation or a
//                  donor-advised fund: a receipt that isn't voided, sent or not, or a year-end statement that went out and
//                  has the gift on it
//   on the books   while the org posts gifts in Steward: a ledger row carries it. A gift from an import dated before this
//                  fiscal year never posts (ledgerStatus.js HISTORY), so there is nothing to wait for
// A soft or matching credit is thanked for, and is never receipted or posted: only the first part applies to it.
//
// THE SAME DAY: the last of those parts was done on the day the gift came in, on the org's calendar (thankLine.js CAME_IN).
// A gift thanked in an old system is finished, and nobody knows the day, so it is never one of these.
//
// So finished + to finish = total, always; total is the total in Acknowledgments' line; and every gift waiting there is
// one of the gifts to finish here. "The books" are Steward's own, never the organization's accounting program.
"use strict";
const TB = require("./thankBacklog");
const TL = require("./thankLine");
const LS = require("./ledgerStatus");
const { THANKED, RECEIPTS, OF_GIFT } = require("./thanks");
const { PERSON_ID, PERSON_NAME } = require("./giftPerson");
const { GROUP_KEY, fyFromOf } = require("./waitingToPost");
const { dayWords } = require("./scheduled");
const { agoWords } = require("./ago");
const { NOT_CREDIT, IS_PROPERTY } = require("../../server/money/creditTypes");
const { orgDayTextSql, orgToday } = require("./orgTime");
const { ORG_WORD_BY_FUNDER_TYPE, ORG_WORD_BY_TOKEN } = require("../vocabulary.js");

// The IRS line: a single gift of $250 or more needs a written acknowledgment before its giver can deduct it.
const RECEIPT_FROM_CENTS = 25000;
const SHOWN = 5;

// ── WHO NEEDS NO RECEIPT ───────────────────────────────────────────────────
// SQL: person `d` is a foundation or a donor-advised fund, by vocabulary.js orgWordFor, its lists read here and not copied:
// the funder type, then the donor type's words, then the name's. Somebody marked as a person is never one.
const q = s => `'${String(s).replace(/'/g, "''")}'`;
const NO_RECEIPT_WORDS = ["foundation", "donor-advised fund"];
const wordIn = col => {
  const said = `(' ' || REGEXP_REPLACE(LOWER(COALESCE(${col}, '')), '[^a-z0-9]+', ' ', 'g') || ' ')`;
  return `CASE ${ORG_WORD_BY_TOKEN.map(([words, label]) => `WHEN ${said} ~ ${q(` (${words.join("|")}) `)} THEN ${q(label)}`).join(" ")} END`;
};
const ORG_WORD = (d = "d", name = `${d}.name`) => `COALESCE(CASE LOWER(COALESCE(${d}.funder_type, '')) ${Object.entries(ORG_WORD_BY_FUNDER_TYPE).map(([k, v]) => `WHEN ${q(k)} THEN ${q(v)}`).join(" ")} END,
  ${wordIn(`${d}.donor_type`)}, ${wordIn(name)}, 'organisation')`;
// "Trust" in the name alone is no proof of a foundation: a living trust is a person's, and its giver deducts the gift. So the
// name is read without that word, and a gift with no other sign is asked for its receipt.
const GRANTMAKER = (d = "d") => `(COALESCE(${d}.kind, '') IN ('', 'organisation', 'organization') AND ${ORG_WORD(d, `REGEXP_REPLACE(COALESCE(${d}.name, ''), '\\mtrust\\M', ' ', 'gi')`)} IN (${NO_RECEIPT_WORDS.map(q).join(", ")}))`;
// SQL: gift `g` came from a donor-advised fund whoever it is filed under: "DAF", "DAF check", "Donor Advised Fund".
const DAF = "\\m(daf|donor[ -]advised)\\M";
const BY_DAF = (g = "g") => `(COALESCE(${g}.payment_method, '') ~* '${DAF}' OR COALESCE(${g}.type, '') ~* '${DAF}')`;

// ── ITS RECEIPT ────────────────────────────────────────────────────────────
// SQL: gift `g` (a row of the read below) is a line of year-end statement `s`, its giver's own or their household's, which
// went out. A statement keeps no gift ids, so the line is found by the giver, the day and the amount, and only on a statement
// made after the gift was on file. A line of property carries no
// amount, so it answers for a gift of property and never for money given the same day.
const ON_STATEMENT = (s, g) => `(${s}.org_id = ${g}.org_id AND ${s}.voided_at IS NULL AND (${s}.sent_at IS NOT NULL OR ${s}.mailed_at IS NOT NULL)
  AND ${s}.tax_year = LEFT(${g}.date, 4)::int AND ${s}.created_at >= ${g}.created_at
  AND ((${s}.type = 'year_end' AND ${s}.donor_id = ${g}.donor_id)
    OR (${s}.type = 'household_year_end' AND CASE WHEN jsonb_typeof(${s}.snapshot -> 'memberIds') = 'array' THEN jsonb_exists(${s}.snapshot -> 'memberIds', ${g}.donor_id) ELSE ${s}.household_id = ${g}.household_id END))
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${s}.snapshot -> 'lineItems') = 'array' THEN ${s}.snapshot -> 'lineItems' ELSE '[]'::jsonb END) l
               WHERE l ->> 'date' = TO_CHAR(LEFT(${g}.date, 10)::date, 'FMMonth FMDD, YYYY')
                 AND ((${g}.property AND l ->> 'kind' = 'property') OR (NOT ${g}.property AND COALESCE(l ->> 'kind', 'gift') = 'gift' AND ROUND((l ->> 'amount')::numeric * 100) = ROUND(${g}.gross * 100)))))`;

// ── THE ONE READ ───────────────────────────────────────────────────────────
// What the org asks of a gift: { receipts, books, fyFrom }.
async function asksOf(query, orgId) {
  const [[o], fyFrom] = await Promise.all([query("SELECT receipts_enabled, ledger_posting_enabled FROM orgs WHERE id = ?", [orgId]), fyFromOf(query, orgId)]);
  return { receipts: !!(o && o.receipts_enabled), books: !(o && o.ledger_posting_enabled === false), fyFrom };
}

// Every gift in the window with each of its parts: { sql, args }. `finished` and `same_day` are decided here and nowhere else.
function giftsSql(orgId, w, asks) {
  const day = col => orgDayTextSql(col, "g.org_id");
  const needsReceipt = asks.receipts ? `(${NOT_CREDIT("g")} AND ROUND(${TB.AMOUNT("g")} * 100) >= ${RECEIPT_FROM_CENTS} AND NOT ${BY_DAF("g")} AND NOT ${GRANTMAKER("d")})` : "FALSE";
  const needsBooks = asks.books ? `(${NOT_CREDIT("g")} AND NOT ${LS.HISTORY("g", "?")})` : "FALSE";
  return {
    sql: `SELECT y.*, y.finished AND COALESCE(y.thanked_day <= y.came_in, FALSE)
                 AND (NOT y.needs_receipt OR COALESCE(y.receipt_day <= y.came_in, FALSE)) AND (NOT y.needs_books OR COALESCE(y.books_day <= y.came_in, FALSE)) AS same_day
            FROM (SELECT x.*, r.day AS receipt_day, b.day AS books_day, COALESCE(r.has, FALSE) AS receipted, COALESCE(b.has, FALSE) AS posted,
                         x.thanked AND (NOT x.needs_receipt OR COALESCE(r.has, FALSE)) AND (NOT x.needs_books OR COALESCE(b.has, FALSE)) AS finished
                    FROM (SELECT g.id, g.org_id, ${PERSON_ID("d")} AS donor_id, ${PERSON_NAME("d")} AS name, d.household_id, LEFT(g.date, 10) AS date, g.created_at, g.amount AS gross, ${IS_PROPERTY("g")} AS property, ROUND((${TB.AMOUNT("g")})::numeric, 2) AS amount,
                                 ${TL.CAME_IN} AS came_in, ${THANKED("g")} AS thanked, ${TL.THANKED_DAY} AS thanked_day,
                                 ${needsReceipt} AS needs_receipt, ${needsBooks} AS needs_books, ${GROUP_KEY("g")} AS deposit,
                                 d.deceased IS TRUE AS deceased, d.do_not_contact IS TRUE AS dnc
                            ${TL.FROM_OWED} ${TB.OWED("g", "d")} AND g.date <= ?) x
                    LEFT JOIN LATERAL (SELECT TRUE AS has, MIN(p.day) AS day FROM (
                           ${RECEIPTS(`${orgDayTextSql("rc.created_at", "rc.org_id")} AS day`, "rc", `${OF_GIFT("rc", "x")} AND rc.voided_at IS NULL`)}
                           UNION ALL
                           ${RECEIPTS(orgDayTextSql("LEAST(s.sent_at, s.mailed_at)", "s.org_id"), "s", ON_STATEMENT("s", "x"))}) p
                          WHERE x.needs_receipt HAVING COUNT(*) > 0) r ON TRUE
                    LEFT JOIN LATERAL (${LS.LEDGER_ROW("x", `TRUE AS has, ${orgDayTextSql("ftp.created_at", "ftp.org_id")} AS day`)} AND x.needs_books LIMIT 1) b ON TRUE) y`,
    args: [...(asks.books ? [asks.fyFrom] : []), orgId, w.from, w.to],
  };
}
// The four parts a number can open.
const PARTS = { all: "TRUE", finished: "z.finished", "same-day": "z.same_day", "to-finish": "NOT z.finished" };

// { total, finished, sameDay, toFinish, older } from one query. `older` is thankLine.js's: the gifts from before the window
// still waiting for a thank-you.
async function counts(query, orgId, w, asks) {
  const g = giftsSql(orgId, w, asks);
  const [n] = await query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE z.finished)::int AS finished, COUNT(*) FILTER (WHERE z.same_day)::int AS same_day,
      (SELECT COUNT(*)::int ${TL.FROM_OWED} ${TB.WAITING("g", "d")} AND g.date < ?) AS older FROM (${g.sql}) z`, [orgId, w.start, w.from, ...g.args]);
  const total = Number(n.total), finished = Number(n.finished);
  return { total, finished, sameDay: Number(n.same_day), toFinish: total - finished, older: Number(n.older) };
}

// The gifts of one part, the largest first, then the newest; `limit` of them, or all.
async function gifts(query, orgId, w, asks, part, limit = null) {
  const g = giftsSql(orgId, w, asks);
  return query(`SELECT z.* FROM (${g.sql}) z WHERE ${PARTS[part]} ORDER BY z.amount DESC, z.date DESC, z.created_at DESC, z.id${limit ? ` LIMIT ${Number(limit) | 0}` : ""}`, g.args);
}

// ── THE WORDS ──────────────────────────────────────────────────────────────
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const at = d => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const daysSince = (d, today) => Math.round((at(today) - at(d)) / 86400000);
// "today", "yesterday", "on Wednesday" within the last week, then "on Dec 12".
function onDay(d, today) {
  const n = daysSince(d, today);
  return n < 2 ? agoWords(n) : `on ${n < 7 ? WEEKDAY[new Date(at(d)).getUTCDay()] : dayWords(d).replace(/, \d{4}$/, "")}`;
}

// Why this gift isn't finished: everything missing, and nothing that isn't. `letter` is draftStates' answer for it, with
// `mine` when the reader set the draft aside herself.
function reasonOf(g, letter, today) {
  const receipt = g.needs_receipt && !g.receipted, books = g.needs_books && !g.posted;
  const rest = receipt && books ? "No receipt yet, and not on the books." : receipt ? "No receipt yet, and it is $250 or more." : books ? "Not on the books yet." : "";
  const join = (...xs) => xs.filter(Boolean).join(" ");
  if (g.thanked) return join(g.thanked_day ? `Thanked ${onDay(g.thanked_day, today)}.` : "Thanked.", rest);
  const came = `Came in ${agoWords(daysSince(g.came_in, today))}.`, state = (letter && letter.state) || "none";
  if (g.deceased) return join(came, "Marked deceased, so no thank-you was written.", rest);
  if (g.dnc) return join(came, "Marked do not contact, so no thank-you was written.", rest);
  if (state === "writing") return join(came, "Its thank-you is being written.", rest);
  if (state === "skipped") return join(came, letter.mine ? "You set its thank-you aside." : "Its thank-you was set aside.", rest);
  if (state === "aside") return join(came, "Not thanked yet. It looks like a second copy of a gift on another record.", rest);
  if (state === "ready" && !rest) return join(came, "Its thank-you is ready to read.");
  return join(came, receipt && books ? "Not thanked yet, no receipt, and not on the books." : receipt ? "Not thanked yet, and no receipt." : books ? "Not thanked yet, and not on the books." : "Not thanked yet.");
}
// The first step it is missing: the thank-you, then the receipt, then the books.
const STEP_LABEL = Object.freeze({ letter: "Read the thank-you", receipt: "Make the receipt", books: "Post to the books", gift: "Open the gift" });
function stepOf(g, letter) {
  const kind = !g.thanked ? (letter && letter.state === "ready" && !g.deceased && !g.dnc ? "letter" : "gift") : g.needs_receipt && !g.receipted ? "receipt" : "books";
  return { kind, label: STEP_LABEL[kind], ...(kind === "letter" ? { draftId: letter.draftId } : {}), ...(kind === "books" ? { deposit: g.deposit } : {}) };
}
// Where each unthanked gift's letter is (thankBacklog.js draftStates), for the rows shown and never for a whole import.
async function lettersOf(query, orgId, rows, userId = null) {
  const ids = rows.filter(r => !r.thanked).map(r => r.id);
  if (!ids.length) return new Map();
  const states = await TB.draftStates(query, orgId, ids);
  for (const [id, st] of states) if (userId && st.skippedBy === userId) states.set(id, { ...st, mine: true });
  return states;
}

// The "?", naming only the parts this org asks for.
function definition(w, asks) {
  const parts = asks.receipts && asks.books ? "thanked, on your books in Steward, and with a tax receipt made when it is $250 or more"
    : asks.receipts ? "thanked, and with a tax receipt made when it is $250 or more" : asks.books ? "thanked and on your books in Steward" : "thanked";
  return `Every gift dated ${w.sinceStart ? `since ${dayWords(w.from)}` : `in the last ${TL.DAYS} days`}. Finished means ${parts}.${asks.receipts ? " A receipt made but not sent still counts." : ""} Refunded gifts, sample gifts and gifts from before you started with Steward are left out.`;
}
const until = asks => (asks.receipts && asks.books ? "thanked, receipted and on the books" : asks.receipts ? "thanked and receipted" : asks.books ? "thanked and on the books" : "thanked");

// The headline and the line under it as pieces, like Acknowledgments' line: { text }, or a number that opens its gifts.
function lines(n, w, asks) {
  const src = part => ({ key: "finished-gifts", params: { part, from: w.from, to: w.to } });
  const fig = (name, value, label, part) => ({ name, value, label, source: src(part) }), t = text => ({ text });
  const span = w.sinceStart ? `Since ${dayWords(w.from)}.` : `From the last ${TL.DAYS} days.`;
  if (!n.total) return { headline: [t(w.sinceStart ? `No gifts since ${dayWords(w.from)}` : `No gifts in the last ${TL.DAYS} days`)], line: [t(`The next one shows here until it is ${until(asks)}.`)] };
  const all = fig("total", n.total, "Gifts, finished or not", "all"), done = fig("finished", n.finished, "Gifts finished", "finished");
  const headline = !n.finished ? [fig("to-finish", n.toFinish, "Gifts to finish", "to-finish"), t(n.toFinish === 1 ? " gift to finish" : " gifts to finish")]
    : !n.toFinish ? (n.total === 1 ? [done, t(" gift is finished")] : [t("All "), done, t(" gifts are finished")])
    : [done, t(" of "), all, t(n.finished === 1 ? " gifts is finished" : " gifts are finished")];
  const line = [t(span)];
  if (n.sameDay && n.sameDay === n.total) line.push(t(n.total === 1 ? " It was finished the day it came in." : " Every one was finished the day it came in."));
  else if (n.sameDay) line.push(t(" "), fig("same-day", n.sameDay, "Gifts finished the day they came in", "same-day"), t(n.sameDay === 1 ? " was finished the day it came in." : " were finished the day they came in."));
  return { headline, line };
}

// What Home's card shows (GET /home/cards `finished`). `start` is the day the org started with Steward.
async function card(query, orgId, start, userId) {
  const [w, asks] = await Promise.all([TL.windowOf(query, orgId, start), asksOf(query, orgId)]);
  const [n, rows] = await Promise.all([counts(query, orgId, w, asks), gifts(query, orgId, w, asks, "to-finish", SHOWN)]);
  const letters = await lettersOf(query, orgId, rows, userId);
  return { ...n, ...lines(n, w, asks), definition: definition(w, asks), toFinishSource: { key: "finished-gifts", params: { part: "to-finish", from: w.from, to: w.to } },
    olderSource: TL.olderSource(w),
    rows: rows.map(g => { const letter = letters.get(g.id); return { id: g.id, donorId: g.donor_id, name: g.name, amount: Number(g.amount), reason: reasonOf(g, letter, w.to), step: stepOf(g, letter) }; }) };
}

// The rows behind each number (figure source `finished-gifts`). A gift to finish says why, in the card's own words; past
// this many the letters are not looked up one by one, and each says "Not thanked yet".
const LETTERS_FOR = 300;
async function rowsFor(query, orgId, { part, from, to }) {
  const asks = await asksOf(query, orgId), w = { from, to };
  const rows = await gifts(query, orgId, w, asks, Object.hasOwn(PARTS, part) ? part : "all");
  const open = rows.filter(g => !g.finished), letters = open.length <= LETTERS_FOR ? await lettersOf(query, orgId, open) : new Map();
  const today = orgToday({ timezone: ((await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]))[0] || {}).timezone });
  return rows.map(g => ({ id: g.id, type: "gift", donor_id: g.donor_id, name: g.name, date: g.date, amount: Number(g.amount),
    detail: !g.finished ? reasonOf(g, letters.get(g.id), today) : g.same_day ? "Finished the day it came in" : "Finished" }));
}

module.exports = { RECEIPT_FROM_CENTS, SHOWN, PARTS, GRANTMAKER, ORG_WORD, asksOf, giftsSql, counts, gifts, reasonOf, stepOf, definition, lines, card, rowsFor };
