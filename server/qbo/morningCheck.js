// server/qbo/morningCheck.js · BOOKS-1. WHERE STEWARD AND QUICKBOOKS AGREE THIS MORNING, TO THE CENT, AND WHERE NOT.
//
// Each morning at 5 in the org's own time (processBooksMorning), or when an admin presses Check now. It READS QuickBooks:
// every call is the query endpoint's GET (qboRead.fetchCompany). It writes Steward's own two tables and nothing else: no
// gift, no sync row, and nothing in QuickBooks, ever.
//
// ── WHAT IS COMPARED ──────────────────────────────────────────────────────
// From QuickBooks: the sales receipts, payments, deposits and refund receipts dated since the last check (yesterday's, on
// an ordinary morning), whatever was changed there since then, and whatever was still open on the last check. Only lines
// on a donation account: the income accounts ticked for reading, and the ones the mapping sends to.
// From Steward: gifts on a deposit (shared/numbers/deposited.js) that no check of this company has agreed yet.
//
// ── HOW THEY ARE MATCHED ──────────────────────────────────────────────────
// 1. What Steward sent, by its QuickBooks id (gift_bookkeeping_syncs), and what it read, by its line (qbo_read_gifts).
//    Matched AND the same amount today, or it is a difference: somebody changed one side.
//    QBO-2: what was sent is what is compared: a gift sent at what was left after a refund, a refund receipt and a register
//    sale by their own ids (bookkeeping_entries), and the fees and refunds inside a deposit Steward sent, so a deposit agrees
//    only when it still adds up to what reached the bank.
// 2. Amount, date and payer: qboRead.matchLines, the matcher the QuickBooks read uses. There is no second one.
// 3. What is left, as whole sets that add up exactly (shared/numbers/depositMatch.js): one gift entered as two deposits,
//    and one Steward deposit entered as one or more lump deposits, before or after its processing fees.
//
// ── THE THREE BUCKETS FOOT ────────────────────────────────────────────────
// Every QuickBooks line looked at is in exactly one of agree and qbo_only, and their cents add up to what QuickBooks
// said. If they ever did not, the check is recorded as failed and shows no figure.
//
// Everything is keyed by the QuickBooks company (realm). Another company's sent list, lines and open rows are never read.
"use strict";

const { query, run, withTransaction } = require("../../db");
const { newId } = require("../shared/newId");
const QS = require("./qboSync");
const QR = require("./qboRead");
const T = require("../../shared/numbers/orgTime");
const BG = require("../../shared/numbers/booksGifts");
const { exact } = require("../../shared/numbers/depositMatch");
const { NON_CASH_TYPES } = require("../finance/depositsFile");
const { formatCents } = require("../money/cents");

const VENDOR = QS.VENDOR;
const LOOKBACK_DAYS = 45;   // a gift marked deposited late is still found; an open difference is carried however old
const KEEP_DAYS = 90;       // older checks' rows are let go; an open row is copied onto each new check, so none is lost
const CANT_SEE = "Checks deposited gifts only; QuickBooks journal entries aren't read. In-kind gifts and stock aren't sent, so they aren't compared.";
const NEEDS_ACCOUNTS = "Steward doesn't know which QuickBooks income accounts hold donations yet, so there is nothing to check. Map your funds in Settings, Connections, QuickBooks.";
const { SIGN_IN_AGAIN } = require("../../shared/connectionWords.js");
// FIX-93 item 6: ONE ANSWER to "does QuickBooks need signing in again?", for Finance, Connections and Home. The newest check
// of the company connected now was refused at the sign-in, and nobody has signed in since.
const refusedAtSignIn = last => !!last && last.status !== "ok" && last.error === "auth";
const signedInSince = (last, conn) => refusedAtSignIn(last) && !!conn.signed_in_at && new Date(conn.signed_in_at) > new Date(last.started_at);
async function needsSignIn(q, orgId, conn) {
  if (!conn || !conn.realm_id) return false;
  const [last] = await q("SELECT status, error, started_at FROM books_checks WHERE org_id=? AND realm_id=? ORDER BY started_at DESC LIMIT 1", [orgId, String(conn.realm_id)]);
  return refusedAtSignIn(last) && !signedInSince(last, conn);
}
const ENTITIES = ["SalesReceipt", "Payment", "Deposit", "RefundReceipt"];
const ENTITY_WORDS = { SalesReceipt: "sales receipt", Payment: "payment", Deposit: "deposit", RefundReceipt: "refund receipt" };
const day = d => (d ? T.civilLocale(d, { month: "short", day: "numeric" }) : "an unknown day");
const within = (a, b) => { const n = T.daysBetween(a, b); return n != null && Math.abs(n) <= QR.DAY_WINDOW; };
const sum = BG.total;

// The income accounts a donation lands on: ticked for reading, or mapped for sending. Empty for a mapping made in another
// company (both readers refuse those), so another company's account numbers are never used here.
function accountsOf(conn, today) {
  const read = QR.readSettings(conn, today), map = QS.readMapping(conn);
  const accounts = { ...read.accounts };
  // QBO-2: the accounts kinds of gifts go to, too. A sale's own account holds sales nobody gave, so it isn't one of these.
  for (const v of [...Object.values(map.funds), ...Object.values(map.campaigns), ...require("./kinds").GIFT_KINDS.map(k => (map.types || {})[k.key] || {})])
    if (v.accountId && !accounts[v.accountId]) accounts[v.accountId] = { name: v.accountName || v.accountId, fundId: null };
  return { accounts, map, read };
}

// ── STEWARD'S SIDE ────────────────────────────────────────────────────────
// Deposited gifts to account for: deposited inside the window and not already agreed at this amount, or still open on the
// last check (shared/numbers/booksGifts.js).
// QBO-2: what Stripe took back off a gift since it was sent (a refund taken off before that is already out of what was sent).
const FACTS = require("../../shared/numbers/refundFacts").BACK_SINCE_SQL("b");
const SETTLED = `EXISTS (SELECT 1 FROM books_check_rows r WHERE r.org_id = ? AND r.realm_id = ? AND r.gift_id = s.id AND r.bucket = 'agree' AND (r.cents = s.cents
     OR EXISTS (SELECT 1 FROM gift_bookkeeping_syncs b WHERE b.org_id = r.org_id AND b.realm_id = r.realm_id AND b.gift_id = s.id AND b.status = 'synced'
                   AND b.amount_cents = r.cents AND COALESCE(b.gift_cents, b.amount_cents) = s.cents + ${FACTS})))`;
const scopeGifts = async (orgId, realmId, { floor, through, openIds }) =>
  (await query(BG.scopeSql(SETTLED), [orgId, [...NON_CASH_TYPES], openIds, floor, through, orgId, realmId])).map(BG.asGift);
async function giftsById(orgId, ids) {
  const list = [...new Set(ids.filter(Boolean))];
  return new Map((list.length ? await query(BG.BY_ID, [orgId, list]) : []).map(r => [r.id, BG.asGift(r)]));
}

// ── ONE CHECK ─────────────────────────────────────────────────────────────
// `automatic` looks through yesterday; a person's Check now looks through today, and the next morning reads that day again.
async function checkOrg({ orgId, conn, today, tz, who, tokenFor, automatic = false }) {
  const realmId = String((conn && conn.realm_id) || "");
  if (!realmId) return { ok: false, status: 409, error: "no_company", sentence: "Steward does not know which QuickBooks company this is. Connect it again." };
  const { accounts, map, read } = accountsOf(conn, today);
  if (!Object.keys(accounts).length) return { ok: false, status: 409, error: "needs_accounts", sentence: NEEDS_ACCOUNTS };

  const startedAt = new Date();
  const yesterday = T.addDays(today, -1), through = automatic ? yesterday : today;
  const [last] = await query(`SELECT * FROM books_checks WHERE org_id=? AND realm_id=? AND status='ok' ORDER BY started_at DESC LIMIT 1`, [orgId, realmId]);
  const [first] = await query(`SELECT MIN(window_from) AS day FROM books_checks WHERE org_id=? AND realm_id=? AND status='ok'`, [orgId, realmId]);
  const least = (...xs) => xs.filter(Boolean).sort()[0];
  const from = last ? least(yesterday, T.addDays(last.window_to, 1)) : yesterday;
  const back = T.addDays(today, -LOOKBACK_DAYS);
  const floor = least(from, first && first.day ? (first.day > back ? first.day : back) : from);
  const changedSince = last ? new Date(last.started_at).toISOString() : null;
  const save = (status, rows, extra = {}) => saveCheck({ id: newId("bkck"), orgId, realmId, today, from, through, status, rows, startedAt, automatic, who, ...extra });

  const open = last ? await query(`SELECT * FROM (${liveRowsSql()}) o WHERE o.bucket <> 'agree'`, [orgId, last.id]) : [];
  const openIds = open.filter(r => r.bucket === "steward_only").map(r => r.gift_id).filter(Boolean);
  let scope = await scopeGifts(orgId, realmId, { floor, through, openIds });
  let inScope = new Set(scope.map(g => g.id));

  // The entries to ask for by id: where a gift in scope was sent or read, and what was open in QuickBooks last time.
  const ids = Object.fromEntries(ENTITIES.map(e => [e, []]));
  const want = (type, id) => { if (ids[type] && id) ids[type].push(String(id)); };
  const known = inScope.size ? await query(
    `SELECT gift_id, txn_type, qbo_id AS txn_id FROM gift_bookkeeping_syncs WHERE org_id=? AND vendor=? AND realm_id=? AND status='synced' AND qbo_id IS NOT NULL AND gift_id = ANY(?)
     UNION ALL SELECT gift_id, txn_type, txn_id FROM qbo_read_gifts WHERE org_id=? AND realm_id=? AND status IN ('recorded','part_refunded') AND gift_id = ANY(?)`,
    [orgId, VENDOR, realmId, [...inScope], orgId, realmId, [...inScope]]) : [];
  known.forEach(k => want(k.txn_type, k.txn_id));
  // QBO-2: the refund receipts and register sales Steward sent that no check has agreed yet.
  const entries = await query(
    `SELECT e.kind, e.source_key, e.gift_id, e.txn_type, e.qbo_id, e.amount_cents, e.synced_at, bc.customer_name AS name,
            EXISTS (SELECT 1 FROM books_check_rows r WHERE r.org_id=e.org_id AND r.realm_id=e.realm_id AND r.bucket='agree' AND r.txns @> ARRAY[e.txn_type || ':' || e.qbo_id]) AS agreed
       FROM bookkeeping_entries e LEFT JOIN LATERAL (SELECT customer_name FROM bookkeeping_customers b WHERE b.org_id=e.org_id AND b.vendor=e.vendor AND b.realm_id=e.realm_id AND b.customer_id=e.customer_id LIMIT 1) bc ON true
      WHERE e.org_id=? AND e.vendor=? AND e.realm_id=? AND e.status='synced' AND e.qbo_id IS NOT NULL AND e.txn_type <> 'Deposit'`, [orgId, VENDOR, realmId]);
  const entryKey = e => `${e.txn_type}:${e.qbo_id}`, due = e => !e.agreed && T.orgDayOf(e.synced_at, tz) >= back;
  entries.filter(due).forEach(e => want(e.txn_type, e.qbo_id));
  open.filter(r => r.txn_id).forEach(r => want(r.txn_type, r.txn_id));
  const carried = new Set(open.filter(r => r.txn_id).map(r => `${r.txn_type}:${r.txn_id}`).concat(known.map(k => `${k.txn_type}:${k.txn_id}`)));

  const ctx = { orgId, realmId, token: conn.credentials_sealed && tokenFor ? force => tokenFor(conn, force) : null };
  const earliest = least(from, ...scope.flatMap(g => [g.date, g.depositDay]));
  const oldest = T.addDays(today, -400);
  let got = await QR.fetchCompany(ctx, T.addDays(earliest > oldest ? earliest : oldest, -QR.DAY_WINDOW), { changedSince, ids });
  const refused = () => save("failed", [], { error: got.kind === "auth" || /sign/i.test(got.sentence || "") ? "auth" : "unreachable",
    sentence: got.kind === "auth" || /sign/i.test(got.sentence || "") ? SIGN_IN_AGAIN : "Steward couldn't reach QuickBooks, so nothing was checked." });
  if (!got.ok) return refused();

  const changed = new Set(), seen = new Set(), days = new Map();
  for (const e of ENTITIES) for (const t of got.data[e]) {
    const at = t.MetaData && t.MetaData.LastUpdatedTime;
    seen.add(`${e}:${t.Id}`); days.set(`${e}:${t.Id}`, t.TxnDate);
    if (changedSince && at && new Date(at) >= new Date(changedSince)) changed.add(`${e}:${t.Id}`);
  }
  // AGREED ON AN EARLIER CHECK, AND AN ENTRY BEHIND IT IS BEING READ AGAIN (the same day checked twice, or the entry edited
  // since): the agreement is judged again whole, with every gift and every entry that was in it. Otherwise an entry comes
  // back with nothing left to match it, and the card would offer to record money Steward already has.
  const again = [...seen].filter(k => changed.has(k) || carried.has(k) || (days.get(k) >= from && days.get(k) <= through));
  const before = last ? await query(`SELECT gift_id, txns FROM books_check_rows WHERE org_id=? AND realm_id=? AND bucket='agree' AND gift_id IS NOT NULL AND kind <> 'refund' AND txns && ?::text[]`, [orgId, realmId, again]) : [];
  if (before.length) {
    scope = await scopeGifts(orgId, realmId, { floor, through, openIds: [...openIds, ...before.map(r => r.gift_id)] });
    inScope = new Set(scope.map(g => g.id));
    const all = [...new Set(before.flatMap(r => r.txns))], missing = all.filter(k => !seen.has(k));
    all.forEach(k => carried.add(k));
    if (missing.length) {
      missing.forEach(k => want(...k.split(":")));
      got = await QR.fetchCompany(ctx, T.addDays(earliest > oldest ? earliest : oldest, -QR.DAY_WINDOW), { changedSince, ids });
      if (!got.ok) return refused();
    }
  }
  const parsed = QR.linesFrom(got.data, { realmId, ticked: new Set(Object.keys(accounts)) });
  const customers = new Map((got.data.Customer || []).map(c => [String(c.Id), c]));
  const txnOf = l => `${l.txnType}:${l.txnId}`;
  // Looked at for itself, or only because a gift in scope might be this one (a receipt dated before its deposit).
  const looked = l => carried.has(txnOf(l)) || changed.has(txnOf(l)) || (l.date >= from && l.date <= through);
  const near = l => scope.some(g => within(l.date, g.date) || within(l.date, g.depositDay));

  const rows = [], claimed = new Set(), used = new Set(), inSum = [];   // inSum: the QuickBooks lines the rows account for
  const lineRow = (l, bucket, reason, extra = {}) => ({ bucket, kind: l.txnType === "RefundReceipt" ? "refund" : "gift", cents: l.txnType === "RefundReceipt" ? -l.cents : l.cents,
    day: l.date, lineKey: l.key, txnType: l.txnType, txnId: l.txnId, customerId: l.customerId, name: l.customerName, reason, line: l, ...extra });
  // Lines that are these gifts, at exactly their money. Processing fees taken out of a payout are their own row.
  const agree = (lines, gifts, reason) => {
    lines.forEach(l => used.add(l.key)); gifts.forEach(g => claimed.add(g.id));
    if (!lines.some(looked) && !gifts.some(g => inScope.has(g.id))) return;   // agreed on an earlier morning
    const l = lines[0], at = { day: l.date, txnType: l.txnType, txnId: l.txnId, lineKey: lines.length === 1 && gifts.length === 1 ? l.key : null, txns: [...new Set(lines.map(txnOf))] };
    for (const g of gifts) rows.push({ bucket: "agree", kind: "gift", cents: g.cents, giftId: g.gone ? null : g.id, name: l.customerName, reason, ...at });
    const fees = sum(gifts, g => g.cents) - sum(lines, x => x.cents);
    if (fees) rows.push({ bucket: "agree", kind: "fee", cents: -fees, name: "Processing fees", reason: "Taken out before the money reached the bank.", ...at });
    inSum.push(...lines);
  };
  const only = (l, reason, recordable = false, extra = {}) => { used.add(l.key); if (looked(l)) { rows.push(lineRow(l, "qbo_only", reason, { recordable, ...extra })); inSum.push(l); } };
  const lacking = (g, reason) => { claimed.add(g.id); rows.push({ bucket: "steward_only", kind: "gift", cents: g.cents, day: g.depositDay || g.date, giftId: g.id, reason }); };

  // ── 1a · WHAT STEWARD SENT ─────────────────────────────────────────────
  const byTxn = new Map();
  for (const l of parsed.lines) (byTxn.get(txnOf(l)) || byTxn.set(txnOf(l), []).get(txnOf(l))).push(l);
  const sent = await query(`SELECT b.gift_id, b.txn_type, b.qbo_id, b.amount_cents, b.gift_cents, b.fee_cents, b.bank_cents, ${FACTS}::bigint AS back FROM gift_bookkeeping_syncs b WHERE org_id=? AND vendor=? AND realm_id=? AND status='synced' AND qbo_id IS NOT NULL`, [orgId, VENDOR, realmId]);
  const sentIn = new Map();
  for (const s of sent) { const k = `${s.txn_type}:${s.qbo_id}`; (sentIn.get(k) || sentIn.set(k, []).get(k)).push(s); }
  const sentGifts = await giftsById(orgId, [...sentIn].filter(([k]) => byTxn.has(k)).flatMap(([, g]) => g.map(s => s.gift_id)).concat([...inScope]));
  // The gift as it should read in QuickBooks: what was sent, and any change to the gift since then that isn't a refund. A
  // gift Stripe refunded whole is gone from Steward, and its entry still stands beside its refund.
  const asSent = s => {
    const g = sentGifts.get(s.gift_id), whole = BG.whole(s.gift_cents == null ? s.amount_cents : s.gift_cents), back_ = BG.whole(s.back);
    if (g) return { ...g, cents: BG.whole(s.amount_cents) + g.cents + back_ - whole };
    return back_ && back_ >= whole ? { id: s.gift_id, cents: BG.whole(s.amount_cents), gone: true } : null;
  };
  // What came out of a deposit Steward sent: its own row on the check, agreed or not.
  const takenOut = (k, lines, list) => {
    if (!k.startsWith("Deposit:") || list.some(s => s.fee_cents == null) || !(lines.some(looked) || list.some(s => inScope.has(s.gift_id)))) return;
    const there = parsed.minus.get(k) || 0, bank = list[0].bank_cents;
    const went = list.map(s => BG.whole(s.amount_cents)), here = bank == null ? sum(list, s => s.fee_cents) : sum(went, c => c) - BG.whole(bank), same = there === here;
    if (!there && !here) return;
    const l = lines[0], pseudo = { ...l, key: `${k}:out`, cents: -there };
    inSum.push(pseudo);
    rows.push({ bucket: same ? "agree" : "qbo_only", kind: "fee", cents: -there, day: l.date, txnType: l.txnType, txnId: l.txnId, name: "Fees and refunds in this deposit", line: pseudo, lineKey: null,
      reason: same ? "Taken out before the money reached the bank." : `QuickBooks takes ${formatCents(there)} out of this deposit; Steward sent ${formatCents(here)}, so it no longer adds up to what reached the bank.` });
  };
  for (const [k, list] of sentIn) {
    const lines = byTxn.get(k), gifts = list.map(asSent).filter(Boolean);
    if (lines) takenOut(k, lines, list);
    if (!lines) {
      // Asked for by id and not there, or voided: Steward sent it and the books no longer have it.
      const gone = parsed.voided.has(k) ? "voided" : "deleted";
      for (const g of gifts) if (inScope.has(g.id)) lacking(g, `Steward sent this and it was ${gone} in QuickBooks.`);
      continue;
    }
    if (sum(lines, l => l.cents) === sum(gifts, g => g.cents)) { agree(lines, gifts, "Steward sent this to QuickBooks."); continue; }
    // The entry was changed on one side. The lines that still match, match; the rest is a difference on both sides.
    const left = [...gifts];
    if (!gifts.length) { for (const l of lines) only(l, "Steward sent this, and the gift is no longer in Steward."); continue; }
    for (const l of lines) {
      const i = left.findIndex(g => g.cents === l.cents);
      if (i >= 0) agree([l], left.splice(i, 1), "Steward sent this to QuickBooks.");
      else only(l, `Steward sent this ${ENTITY_WORDS[l.txnType]}, and the amount is no longer the same: ${formatCents(sum(lines, x => x.cents))} in QuickBooks, ${formatCents(sum(gifts, g => g.cents))} in Steward.`);
    }
    if (lines.some(looked) || left.some(g => inScope.has(g.id)))
      for (const g of left) lacking(g, `QuickBooks has ${formatCents(sum(lines, x => x.cents))} on the entry Steward sent for this.`);
    left.forEach(g => claimed.add(g.id));
  }

  // QBO-2: a refund receipt or a register sale Steward sent, by its id and its whole amount.
  for (const e of entries) {
    const k = entryKey(e), there = parsed.totals.get(k), here = BG.whole(e.amount_cents), refund = e.kind === "refund", sign = refund ? -1 : 1;
    const what = refund ? "refund" : "sale", name = e.name || (refund ? "A refund" : "Register sale");
    if (there == null) {
      if (due(e)) rows.push({ bucket: "steward_only", kind: refund ? "refund" : "gift", cents: sign * here, day: T.orgDayOf(e.synced_at, tz), name, reason: `Steward sent this ${what} and it was ${parsed.voided.has(k) ? "voided" : "deleted"} in QuickBooks.` });
      continue;
    }
    for (const l of [...parsed.lines, ...parsed.refunds]) if (txnOf(l) === k) used.add(l.key);
    const l = { key: `${k}:sent`, txnType: e.txn_type, txnId: String(e.qbo_id), date: days.get(k), cents: there };
    if (!due(e) && !looked(l)) continue;
    inSum.push(l);
    rows.push({ bucket: there === here ? "agree" : "qbo_only", kind: refund ? "refund" : "gift", cents: sign * there, day: l.date, txnType: l.txnType, txnId: l.txnId, name, line: l,
      reason: there === here ? `Steward sent this ${what} to QuickBooks.` : `Steward sent this ${what} at ${formatCents(here)}, and QuickBooks now has ${formatCents(there)}.` });
  }

  // ── 1b · WHAT STEWARD READ, OR RECORDED FROM THIS CARD ─────────────────
  const prior = new Map((await query(`SELECT line_key, gift_id, status, cents FROM qbo_read_gifts WHERE org_id=? AND realm_id=?`, [orgId, realmId])).map(r => [r.line_key, r]));
  const readGifts = await giftsById(orgId, [...prior.values()].map(p => p.gift_id));
  const givenBack = new Map();   // a refund already applied took its amount off the gift
  for (const p of prior.values()) if (p.status === "refund_applied") givenBack.set(p.gift_id, (givenBack.get(p.gift_id) || 0) + BG.whole(p.cents));
  for (const l of [...parsed.lines, ...parsed.refunds]) {
    const p = prior.get(l.key);
    if (!p || used.has(l.key)) continue;
    const g = readGifts.get(p.gift_id);
    if (l.txnType === "RefundReceipt" || (!g && /^refunded$/.test(p.status))) {
      used.add(l.key);
      if (looked(l)) { rows.push(lineRow(l, "agree", "Refunded in QuickBooks, and taken off in Steward.")); inSum.push(l); }
    } else if (!g) only(l, "Steward recorded this once and the gift has been deleted since. If that was a mistake, bring the gift back from its person's page.");
    else if (g.cents + (givenBack.get(g.id) || 0) === l.cents) {
      used.add(l.key); claimed.add(g.id);
      if (looked(l) || inScope.has(g.id)) { rows.push(lineRow(l, "agree", "Steward read this from QuickBooks.", { giftId: g.id, name: null })); inSum.push(l); }
    } else {
      only(l, `The amounts differ: ${formatCents(l.cents)} in QuickBooks, ${formatCents(g.cents)} in Steward.`);
      if (looked(l) || inScope.has(g.id)) lacking(g, `QuickBooks has ${formatCents(l.cents)} on the entry this came from.`);
    }
  }

  // ── 2 · AMOUNT, DATE AND PAYER: THE ONE MATCHER ─────────────────────────
  const rest = parsed.lines.filter(l => !used.has(l.key) && (looked(l) || near(l)));
  const refunds = parsed.refunds.filter(l => !used.has(l.key) && looked(l));
  const matched = await QR.matchLines({ orgId, realmId, settings: { ...read, accounts }, sendMap: map, lines: rest, refunds, customers,
    claimed: [...claimed, ...sent.map(s => s.gift_id)] });
  const theirs = await giftsById(orgId, matched.map(m => m.matchedGiftId));
  const left = [];
  let otherAccounts = 0;
  for (const m of matched) {
    const g = m.matchedGiftId ? theirs.get(m.matchedGiftId) : null;
    if (m.bucket === "other_account") { if (looked(m)) otherAccounts++; used.add(m.key); }
    else if (m.bucket === "refund" || m.bucket === "refund_unmatched") {
      const facts = QR.customerFacts(m.customerId ? customers.get(m.customerId) : null, m.customerName);
      const who = facts.name || facts.email ? await require("../shared/personMatch").matchPerson(orgId, facts) : { status: "none" };
      const given = who.status === "matched" ? (await giftsById(orgId, (await QR.sameGift(orgId, who.id, -m.cents, m.date)).map(x => x.id))) : new Map();
      const r = [...given.values()].find(x => !claimed.has(x.id));
      if (r) { claimed.add(r.id); used.add(m.key); inSum.push(m); rows.push(lineRow(m, "agree", "Refunded in both.", { giftId: r.id })); }
      else only(m, "A refund in QuickBooks that Steward doesn't have. If it's right, record the refund on the gift in Steward.");
    } else if (g && !claimed.has(g.id) && g.cents === m.cents) agree([m], [g], m.reason);
    else if (g && m.bucket !== "steward_sent" && !claimed.has(g.id)) {
      only(m, `The amounts differ: ${formatCents(m.cents)} in QuickBooks, ${formatCents(g.cents)} in Steward.`);
      lacking(g, `QuickBooks has ${formatCents(m.cents)} for this payment.`);
    } else if (m.bucket === "steward_sent") only(m, g ? "QuickBooks has this gift twice: another entry already stands for it."
      : "Steward sent this, and the gift is no longer in Steward.");
    else if (m.matchedGiftId) only(m, "The same payment is already matched to another QuickBooks entry.");
    else left.push(m);
  }

  // ── 3 · SETS THAT ADD UP EXACTLY ────────────────────────────────────────
  const free = () => left.filter(l => !used.has(l.key));
  // One gift entered as two or more deposits from the same person.
  for (const donorId of new Set(left.map(l => l.donorId).filter(Boolean))) {
    const mine = free().filter(l => l.donorId === donorId);
    if (mine.length < 2) continue;
    const days = mine.map(l => l.date).sort();
    const near = (await query(BG.NEARBY, [orgId, donorId, T.addDays(days[0], -QR.DAY_WINDOW), T.addDays(days[days.length - 1], QR.DAY_WINDOW)])).map(BG.asGift);
    for (const g of [...near, ...scope.filter(x => x.donorId === donorId)]) {
      if (claimed.has(g.id)) continue;
      const set = exact(free().filter(l => l.donorId === donorId && (within(l.date, g.date) || within(l.date, g.depositDay))), g.cents);
      if (set && set.length > 1) agree(set, [g], `Entered in QuickBooks as ${set.length} entries that add up to this gift.`);
    }
  }
  // One Steward deposit entered as one or more lumps that name nobody, or name the processor.
  const deposits = new Map();
  for (const g of scope) if (!claimed.has(g.id) && g.deposit) (deposits.get(g.deposit) || deposits.set(g.deposit, []).get(g.deposit)).push(g);
  for (const gifts of deposits.values()) {
    const lumps = free().filter(l => (l.bucket === "payout" || !l.customerName) && gifts.some(g => within(l.date, g.depositDay)));
    const gross = sum(gifts, g => g.cents), net = gross - sum(gifts, g => g.feeCents);
    const hit = cents => { const one = lumps.find(l => l.cents === cents); return one ? [one] : exact(lumps, cents); };
    const set = hit(net) || (net !== gross ? hit(gross) : null);
    if (set) agree(set, gifts, set.length > 1 ? `One deposit here, entered in QuickBooks as ${set.length} that add up to it.` : "The same deposit in both.");
  }
  const stood = new Set(before.flatMap(r => r.txns));
  for (const l of free()) {
    if (stood.has(txnOf(l))) only(l, "This matched a gift in Steward on an earlier check, and one of them has changed since. Compare the two before changing either.");
    else if (l.bucket === "payout") only(l, `${l.reason.split(".")[0]}. No deposit in Steward adds up to it.`);
    else if (l.donorId && (await QR.sameGift(orgId, l.donorId, l.cents, l.date)).length)
      only(l, "Steward has this gift, and another QuickBooks entry already stands for it. QuickBooks may have it twice. If it is a second gift, add it from the person's page.");
    else only(l, l.bucket === "gift" ? "Nothing in Steward from this person matches the amount and the day."
      : l.bucket === "ambiguous" ? `${l.candidates.length} people in Steward could be ${l.customerName}.`
      : l.customerName ? `Nobody in Steward matches ${l.customerName}.` : "QuickBooks doesn't name who gave this.", true, { name: l.customerName, fundId: l.fundId });
  }

  // ── STEWARD'S GIFTS QUICKBOOKS DOES NOT HAVE ────────────────────────────
  // QBO-2: a refund of a gift that went, not in QuickBooks yet (server/qbo/entries.js: exactly what Sync has waiting).
  for (const r of await require("./entries").refundsWaiting(orgId, realmId, QS.startDateOf(conn, map))) {
    if (r.day > through || (r.rowId && claimed.has(r.rowId))) continue;
    rows.push({ bucket: "steward_only", kind: "refund", cents: -r.cents, day: r.day, name: r.name, lineKey: r.id, reason: r.waits ? `Refunded in Steward. ${r.waits}` : "Refunded in Steward, and the refund hasn't gone to QuickBooks yet. Sync sends it." });
  }
  const skip = new Set((await query(`SELECT gift_id FROM gift_bookkeeping_syncs WHERE org_id=? AND vendor=? AND realm_id=? AND status='skipped'`, [orgId, VENDOR, realmId])).map(r => r.gift_id));
  let skipped = 0;
  for (const g of scope) {
    if (claimed.has(g.id)) continue;
    if (skip.has(g.id)) { skipped++; continue; }
    lacking(g, `Deposited ${day(g.depositDay)}. No QuickBooks entry matches it.`);
  }

  // The proof: every QuickBooks cent looked at is on one side or the other, once.
  const signed = l => (l.txnType === "RefundReceipt" ? -l.cents : l.cents);
  const qboCents = sum([...new Map(inSum.map(l => [l.key, l])).values()], signed);
  if (qboCents !== sum(rows.filter(r => r.bucket !== "steward_only"), r => r.cents) || new Set(inSum.map(l => l.key)).size !== inSum.length) {
    console.error("[books-morning] a check did not foot", orgId);
    return save("failed", [], { error: "does_not_foot", sentence: "This check didn't add up to the cent, so Steward isn't showing it. Press Check now to try again." });
  }
  return save("ok", rows, { otherAccounts, skipped });
}

// ── KEEPING IT ────────────────────────────────────────────────────────────
async function saveCheck(c) {
  await withTransaction(async client => {
    await client.query(
      `INSERT INTO books_checks (id,org_id,realm_id,org_day,window_from,window_to,status,error,sentence,automatic,other_accounts,skipped,started_at,finished_at,created_by,created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [c.id, c.orgId, c.realmId, c.today, c.from, c.through, c.status, c.error || null, c.sentence || null, c.automatic, c.otherAccounts || 0, c.skipped || 0,
       c.startedAt, new Date(), c.who.id, c.who.name]);
    const list = c.rows.map(r => ({ id: newId("bkcr"), bucket: r.bucket, kind: r.kind, cents: r.cents, day: r.day || null, gift_id: r.giftId || null, line_key: r.lineKey || null,
      txn_type: r.txnType || null, txn_id: r.txnId || null, customer_id: r.customerId || null, name: r.bucket === "qbo_only" || r.kind === "fee" || !r.giftId ? (r.name || null) : null,
      reason: r.reason || null, txns: r.txns || (r.txnType ? [`${r.txnType}:${r.txnId}`] : []), recordable: r.recordable === true, fund_id: r.recordable ? r.fundId || null : null, method: r.recordable ? r.line.method || null : null,
      check_number: r.recordable ? r.line.checkNumber || null : null, memo: r.recordable && r.line.memo ? String(r.line.memo).slice(0, 2000) : null }));
    if (list.length) await client.query(
      `INSERT INTO books_check_rows (id,org_id,check_id,realm_id,bucket,kind,cents,day,gift_id,line_key,txn_type,txn_id,customer_id,name,reason,recordable,fund_id,method,check_number,memo,txns)
       SELECT x.id,$1,$2,$3,x.bucket,x.kind,x.cents,x.day,x.gift_id,x.line_key,x.txn_type,x.txn_id,x.customer_id,x.name,x.reason,x.recordable,x.fund_id,x.method,x.check_number,x.memo,x.txns
         FROM jsonb_to_recordset($4::jsonb) AS x(id text,bucket text,kind text,cents bigint,day text,gift_id text,line_key text,txn_type text,txn_id text,customer_id text,
              name text,reason text,recordable boolean,fund_id text,method text,check_number text,memo text,txns text[])`, [c.orgId, c.id, c.realmId, JSON.stringify(list)]);
  });
  if (c.status === "ok") await run(
    `DELETE FROM books_check_rows WHERE org_id=? AND realm_id=? AND check_id IN (SELECT id FROM books_checks WHERE org_id=? AND realm_id=? AND org_day < ? AND id <> ?)`,
    [c.orgId, c.realmId, c.orgId, c.realmId, T.addDays(c.today, -KEEP_DAYS), c.id]);
  return { ok: c.status === "ok", checkId: c.id, status: 502, error: c.error || null, sentence: c.sentence || null };
}

// ── THE ROWS AS THEY STAND NOW ────────────────────────────────────────────
// The card and its figures read this one query. A row somebody has answered since the check (recorded here, or sent to
// this company) is in both now, so it has moved to Agree; nothing is asked of QuickBooks to say so. Args: org, check.
function liveRowsSql() {
  return `SELECT r.id, r.org_id, r.check_id, r.realm_id, r.kind, r.cents, r.day, r.line_key, r.txn_type, r.txn_id, r.customer_id, r.recordable, r.fund_id, r.method, r.check_number, r.memo,
      CASE WHEN r.bucket = 'qbo_only' AND rg.id IS NOT NULL AND ${BG.STILL("rg", "r.cents")} THEN 'agree'
           WHEN r.bucket = 'steward_only' AND (s.id IS NOT NULL OR e.id IS NOT NULL) THEN 'agree' ELSE r.bucket END AS bucket,
      COALESCE(r.gift_id, rg.id) AS gift_id, d.id AS donor_id,
      ${BG.nameOr("d", "r.name")} AS name,
      CASE WHEN r.bucket = 'qbo_only' AND rg.id IS NOT NULL THEN 'Recorded in Steward since the check.'
           WHEN r.bucket = 'steward_only' AND (s.id IS NOT NULL OR e.id IS NOT NULL) THEN 'Sent to QuickBooks since the check.' ELSE r.reason END AS reason
    FROM books_check_rows r JOIN books_checks c ON c.id = r.check_id AND c.org_id = r.org_id
    LEFT JOIN qbo_read_gifts q ON q.org_id = r.org_id AND q.realm_id = r.realm_id AND q.line_key = r.line_key AND r.bucket = 'qbo_only' AND q.status = 'recorded'
    ${BG.toGift("rg", "q.gift_id", "r.org_id")}
    LEFT JOIN gift_bookkeeping_syncs s ON s.org_id = r.org_id AND s.realm_id = r.realm_id AND s.vendor = '${VENDOR}' AND s.gift_id = r.gift_id AND r.bucket = 'steward_only'
         AND s.status = 'synced' AND s.synced_at > c.started_at AND s.amount_cents = r.cents
    LEFT JOIN bookkeeping_entries e ON e.org_id = r.org_id AND e.realm_id = r.realm_id AND e.vendor = '${VENDOR}' AND r.bucket = 'steward_only' AND r.kind = 'refund'
         AND r.line_key = e.kind || ':' || e.source_key AND e.status = 'synced' AND e.synced_at > c.started_at
    ${BG.toGift("gg", "COALESCE(r.gift_id, rg.id)", "r.org_id")}
    ${BG.toPerson("d", "gg", "r.org_id")}
   WHERE r.org_id = ? AND r.check_id = ?`;
}

module.exports = { needsSignIn, signedInSince, checkOrg, accountsOf, liveRowsSql, CANT_SEE, NEEDS_ACCOUNTS, LOOKBACK_DAYS, ENTITY_WORDS };
