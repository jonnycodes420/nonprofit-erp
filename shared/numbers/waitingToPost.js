// shared/numbers/waitingToPost.js · LEDGER-3 item 3. THE WAITING GIFTS, BY DEPOSIT.
//
// What Finance's Post to the books lists (server/finance/ledgerPost.js writes):
// the gifts ledgerStatus.js calls `waiting`, that have a date (recordGift does
// not post an undated gift either), grouped by the deposit they came in with:
// `deposit_ref`, else the day it was deposited, else "no deposit on file". Each
// group says its gifts (giftCount.js: a refund row is money, never a gift), the
// rows that post, and their cents. The undated waiting gifts are counted apart.
"use strict";
const LS = require("./ledgerStatus");
const FY = require("./fiscalYear");
const { MONEY, LIVE, GIFT, GIVER } = require("./money");

// The deposit a gift posts with: its reference, else its deposited day, else none.
const GROUP_KEY = (g = "g") => `CASE WHEN COALESCE(${g}.deposit_ref, '') <> '' THEN 'ref:' || ${g}.deposit_ref
  WHEN COALESCE(${g}.deposited_on, '') <> '' THEN 'day:' || LEFT(${g}.deposited_on, 10) ELSE 'none' END`;

function day(d) {
  const s = String(d || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || "no date";
  return new Date(s + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
function groupLabel(key) {
  if (key === "none") return "No deposit on file";
  if (key.startsWith("day:")) return `Deposited ${day(key.slice(4))}`;
  const ref = key.slice(4);
  if (ref.startsWith("sheet:")) return `Deposit sheet, ${day(ref.slice(6))}`;
  if (/^po_/.test(ref)) return `Card payout ${ref}`;
  if (ref.startsWith("deposit run ")) return "Deposit from a slip";   // FIX-86
  if (/^Deposit of /.test(ref)) return ref;
  return `Deposit ${ref}`;
}

async function fyFromOf(query, orgId) {
  const [org] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]);
  return FY.fiscalYearToDate(org || {}).from;
}

// The waiting gifts that can post, by group. `keys` limits it to those groups.
async function waitingGifts(query, orgId, fyFrom, keys) {
  return query(
    `SELECT g.id, ${require("./refunds").LOSS("g")} AS lost, LEFT(g.date, 10) AS date, LEFT(COALESCE(NULLIF(g.deposited_on, ''), g.date), 10) AS dday, g.amount, g.fund_id, ${require("./giftPerson").PERSON_ID("d", "g.donor_id")} AS donor_id, ${require("./giftPerson").PERSON_NAME("d")} AS donor_name, ${GROUP_KEY("g")} AS gkey, ${GIFT("g")} AS counted
       FROM gifts g JOIN ${GIVER("g")} d ON TRUE
      WHERE ${LS.STATUS("g")} = 'waiting' AND g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")}
        AND COALESCE(LEFT(g.date, 10), '') ~ '^\\d{4}-\\d{2}-\\d{2}$'
        ${keys ? `AND ${GROUP_KEY("g")} = ANY(?::text[])` : ""}
      ORDER BY g.date, g.id`, keys ? [fyFrom, orgId, keys] : [fyFrom, orgId]);
}

// FIX-76 item 1: one deposit's gifts, the same read its row is counted from (waitingGifts, one group), with each gift's
// method and fund, so the rows foot to the row's total to the cent. `askedCents`: the total the row showed, or null.
async function depositGifts(query, orgId, key, askedCents = null) {
  const fyFrom = await fyFromOf(query, orgId);
  const gifts = await waitingGifts(query, orgId, fyFrom, [key]);
  const ids = gifts.map(g => g.id);
  const more = ids.length ? await query(
    `SELECT g.id, g.payment_method AS method, f.name AS fund FROM gifts g LEFT JOIN funds f ON f.id = g.fund_id AND f.org_id = g.org_id
      WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, ids]) : [];
  const by = new Map(more.map(r => [r.id, r]));
  const { methodLabel } = await import("../giftMethods.js");
  const rows = gifts.map(g => {
    const m = by.get(g.id) || {}, cents = Math.round(Number(g.amount) * 100);
    return { id: g.id, donorId: g.donor_id, donorName: g.donor_name, date: g.date, method: methodLabel(m.method),
      fund: m.fund || "No fund (posts to the default fund)", cents, amount: cents / 100, refund: !g.counted };
  });
  const cents = rows.reduce((a, r) => a + r.cents, 0), n = gifts.filter(g => g.counted).length;
  const matches = askedCents == null || askedCents === cents;
  const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return { key, label: groupLabel(key), rows, n, cents, amount: cents / 100, matches,
    sentence: rows.length
      ? `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"} in this deposit, ${usd(cents)}${matches ? "" : `. This deposit changed since the list was read: it now holds ${usd(cents)}`}.`
      : "Nothing in this deposit is waiting to post any more." };
}

// `oldest`: the day of the gift that has waited longest, or null (ATLAS-29).
async function groupsFor(query, orgId) {
  const fyFrom = await fyFromOf(query, orgId);
  const rows = await waitingGifts(query, orgId, fyFrom, null);
  const by = new Map();
  for (const g of rows) {
    if (!by.has(g.gkey)) by.set(g.gkey, { key: g.gkey, label: groupLabel(g.gkey), n: 0, rows: 0, cents: 0, from: g.date, to: g.date, day: g.dday });
    const x = by.get(g.gkey);
    // `n` is gifts by the one rule (giftCount.js: a refund row is money, not a gift); `rows` is what posts.
    x.rows++; if (g.counted) x.n++; x.cents += Math.round(Number(g.amount) * 100);
    if (g.date < x.from) x.from = g.date;
    if (g.date > x.to) x.to = g.date;
    if (g.dday > x.day) x.day = g.dday;
  }
  // Newest deposit day first; "no deposit on file" last.
  const groups = [...by.values()].sort((a, b) => (a.key === "none") - (b.key === "none") || (b.day < a.day ? -1 : b.day > a.day ? 1 : a.key.localeCompare(b.key)));
  const [undated] = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents
       FROM gifts g JOIN ${GIVER("g")} d ON TRUE
      WHERE ${LS.STATUS("g")} = 'waiting' AND g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")}
        AND COALESCE(LEFT(g.date, 10), '') !~ '^\\d{4}-\\d{2}-\\d{2}$'`, [fyFrom, orgId]);
  return { fyFrom, groups, oldest: rows.length ? rows[0].date : null, undated: { n: Number(undated && undated.n) || 0, cents: Number(undated && undated.cents) || 0 } };
}

// FIX-93 item 5: of these gifts, the ones whose person is deleted or erased. They don't come back under Waiting to post, which lists
// live people's gifts only (waitingGifts), so the undo says so and names who to bring back.
async function goneToTrash(query, orgId, giftIds) {
  const P = require("./giftPerson"), { IN_TRASH } = require("./trash");
  const rows = giftIds.length ? await query(`SELECT ${P.PERSON_ID("d", "d.id")} AS id, ${P.PERSON_NAME("d")} AS name, ${IN_TRASH("d")} AS back, COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND NOT ${LIVE("d")} GROUP BY d.id ORDER BY d.name`, [orgId, giftIds]) : [];
  return { gifts: rows.reduce((t, r) => t + r.n, 0), people: rows.filter(r => r.back).map(r => ({ id: r.id, name: r.name })) };
}

module.exports = { goneToTrash, GROUP_KEY, groupLabel, fyFromOf, waitingGifts, groupsFor, depositGifts };
