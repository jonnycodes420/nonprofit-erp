// server/qbo/entries.js · QBO-2 item 3. WHAT GOES TO QUICKBOOKS THAT ISN'T A GIFT: A REFUND, AND A SALE AT THE REGISTER.
//
// ── A REFUND FOLLOWS ITS GIFT ─────────────────────────────────────────────
// Steward learns of a refund two ways: a linked negative gift row (Record a refund, and PayPal's and Square's), or Stripe
// saying so, which takes the money off the gift or deletes it and leaves only a row in gift_refund_facts. Both are read
// here as one list, each with a key. A refund is sent only when its gift went, for what was refunded, once:
//   · a gift that hasn't gone takes its refunds off itself and goes at what is left (pendingWhere), and the keys taken
//     off are kept on its row (netted_refunds), so they are never sent later;
//   · a gift that went is mirrored: each line is put back on the account and class it was sent to (sent_lines), in
//     proportion to what is still on it, so the last refund of a gift leaves every line at exactly nothing.
// FIX-296: while nobody knows whether an update of that gift reached QuickBooks, its refund waits (UPDATE_OPEN). Sent then, it
// could go back on the account and the person the update took it off.
// The row in bookkeeping_entries is claimed before the call and kept whatever happened, as a gift's is.
//
// ── A VOID IS A PERSON'S TO DO ────────────────────────────────────────────
// A gift deleted in Steward after it was sent sends nothing. Steward doesn't delete entries from anybody's books. It says
// so in Pending, with the link, until somebody says it is done. One whose refund waits for an update's answer says that first. The same when a refund that was sent is taken back.
"use strict";
const { query, run } = require("../../db");
const { newId } = require("../shared/newId");
const BG = require("../../shared/numbers/booksGifts"), RF = require("../../shared/numbers/refundFacts");
const { REFUND_KEYS_SQL, REFUNDS_SQL } = RF, whole = BG.whole;
const { cutInProportion } = require("../reports/splitGiftRows");
const { formatCents } = require("../money/cents");
const crypto = require("crypto");
const FIG = require("./entryFigure");
const QS = () => require("./qboSync");
const TRY = () => require("./tries"), OUT = require("./outage");   // FIX-296
const VENDOR = "quickbooks";

const OPEN = e => `(${e}.id IS NULL OR ${TRY().IDLE_SQL(e)})`;
const json = v => (typeof v === "string" ? JSON.parse(v) : v);

// The refunds of these gifts, whatever became of them: gift id → [{ key, cents, day }].
async function refundsOf(orgId, giftIds) {
  const out = new Map();
  if (!giftIds.length) return out;
  for (const r of await query(`SELECT * FROM (${REFUNDS_SQL}) x WHERE x.gift_id = ANY(?) ORDER BY x.day, x.key`, [orgId, orgId, giftIds]))
    (out.get(r.gift_id) || out.set(r.gift_id, []).get(r.gift_id)).push({ ...r, cents: whole(r.cents) });
  return out;
}

const UPDATE_OPEN = "Steward can't tell whether a change to this gift reached QuickBooks. Press Update QuickBooks first. This refund goes after that.";
// ── REFUNDS WAITING TO GO ─────────────────────────────────────────────────
async function refundsWaiting(orgId, realmId, since) {
  const rows = await query(
    `SELECT x.*, s.sent_lines, s.account_id, s.class_id, s.amount_cents, s.customer_id, s.change_try IS NOT NULL AS update_open, s.txn_type AS gift_txn, s.qbo_id AS gift_qbo_id, s.deposit_account_id,
            x.stripe_payment_id AS pi, bc.customer_name AS name,
            e.status AS sync_status, e.error AS sync_error, e.ask_customer, e.trouble_since, e.updated_at AS sync_updated_at
       FROM (${REFUNDS_SQL}) x
       JOIN gift_bookkeeping_syncs s ON s.org_id = ? AND s.gift_id = x.gift_id AND s.vendor = '${VENDOR}' AND s.realm_id = ? AND s.status = 'synced'
       LEFT JOIN LATERAL (SELECT customer_name FROM bookkeeping_customers b WHERE b.org_id = s.org_id AND b.vendor = s.vendor AND b.realm_id = s.realm_id AND b.customer_id = s.customer_id LIMIT 1) bc ON true
       LEFT JOIN bookkeeping_entries e ON e.org_id = s.org_id AND e.vendor = s.vendor AND e.realm_id = s.realm_id AND e.kind = 'refund' AND e.source_key = x.key
      WHERE ${OPEN("e")} AND x.day >= ? AND NOT COALESCE(s.netted_refunds, '[]'::jsonb) @> to_jsonb(x.key)
      ORDER BY x.day, x.key`, [orgId, orgId, orgId, realmId, since]);
  if (!rows.length) return [];
  const gone = new Map();   // gift id → cents already put back on each of its lines
  for (const e of await query(`SELECT gift_id, sent_lines FROM bookkeeping_entries WHERE org_id=? AND vendor=? AND realm_id=? AND kind='refund' AND status='synced' AND gift_id = ANY(?)`,
    [orgId, VENDOR, realmId, rows.map(r => r.gift_id)])) addTo(gone, e.gift_id, json(e.sent_lines) || []);
  return rows.map(r => {
    const base = { id: `refund:${r.key}`, key: r.key, giftId: r.gift_id, rowId: r.row_id, cents: whole(r.cents), day: r.day, pi: r.pi || null, name: r.name || "a donor",
      customerId: r.customer_id, giftTxn: r.gift_txn, depositAccountId: r.deposit_account_id || null, syncStatus: r.sync_status, syncError: r.sync_error, ask: r.ask_customer, known: !!r.trouble_since, syncUpdatedAt: r.sync_updated_at };
    if (r.update_open) return { ...base, lines: [], waits: UPDATE_OPEN, updateOpen: true };
    const lines = mirror(sentLinesOf(r), gone.get(r.gift_id) || [], base.cents);
    if (!lines) return { ...base, lines: [], problem: `Steward sent ${formatCents(whole(r.amount_cents))} for this gift, and this refund is more than what is left of it there. Enter it in QuickBooks by hand, then press Skip.` };
    addTo(gone, r.gift_id, lines);   // a second refund of the same gift in this list starts from what this one leaves
    return { ...base, lines };
  });
}
const addTo = (m, id, lines) => { const had = m.get(id) || []; m.set(id, lines.map((l, i) => whole(l.cents) + (had[i] || 0))); };
// What these refunds already put back on each line of their gift.
const putBack = refunds => { const m = new Map(); refunds.forEach(r => addTo(m, 0, r.lines)); return m.get(0) || []; };
// A gift sent before this build kept only its first account: the refund goes back there.
const sentLinesOf = s => { const l = json(s.sent_lines); return l && l.length ? l : [{ accountId: s.account_id, accountName: null, classId: s.class_id || null, locationId: null, cents: whole(s.amount_cents) }]; };
// `cents` of a sent gift, cut over what is still on each of its lines. Null when that is less than the refund.
function mirror(sent, back, cents) {
  const left = sent.map((l, i) => whole(l.cents) - (back[i] || 0)), total = BG.total(left, c => c);
  if (cents > total || sent.some(l => !l.accountId)) return null;
  const on = left.map((c, i) => i).filter(i => left[i] > 0), cut = cutInProportion(cents, on.map(i => left[i]));
  return sent.map((l, i) => ({ ...l, cents: on.includes(i) ? cut[on.indexOf(i)] : 0 }));
}

// ── SALES AT THE REGISTER ─────────────────────────────────────────────────
// A register sale's donation lines are a gift and go as one. What is left of it is a sale (pos_sales), and goes to the
// account chosen for sales. Until one is chosen nothing is listed sale by sale; Pending says how many there are and why.
const SALE_CENTS = "(p.total_cents - p.gift_cents)";
async function salesWaiting(orgId, realmId, since, map) {
  const rows = await query(
    `SELECT p.id, p.occurred_on, p.person_id, p.event_id, COALESCE(p.buyer_name, d.name) AS name, d.email, ${SALE_CENTS} AS cents, e.status AS sync_status, e.error AS sync_error, e.ask_customer, e.trouble_since, e.updated_at AS sync_updated_at
       FROM pos_sales p ${BG.toLivePerson("d", "p.person_id", "p.org_id")}
       LEFT JOIN bookkeeping_entries e ON e.org_id = p.org_id AND e.vendor = '${VENDOR}' AND e.realm_id = ? AND e.kind = 'sale' AND e.source_key = p.id
      WHERE p.org_id = ? AND ${SALE_CENTS} > 0 AND LEFT(p.occurred_on, 10) >= ? AND ${OPEN("e")} ORDER BY p.occurred_on, p.id`, [realmId, orgId, since]);
  const cents = BG.total(rows), acct = map.types && map.types.sale && map.types.sale.accountId ? map.types.sale : null;
  const many = `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "sale" : "sales"} at the register (${formatCents(cents)}) ${rows.length === 1 ? "isn't" : "aren't"} sent`;
  if (rows.length && (!acct || map.mode === "deposit")) return { rows: [], count: rows.length, cents, sentence: !acct
    ? `${many}: they are sales, not gifts, and "Auction and store sales" has no QuickBooks account yet. Choose one in the mapping to send them.`
    : `${many}: each payout goes as one deposit, and Steward can't see which payout a register sale arrived in. Enter those in QuickBooks by hand, or send sales receipts instead.` };
  return { count: rows.length, cents, sentence: null, rows: rows.map(r => ({ id: `sale:${r.id}`, key: r.id, cents: whole(r.cents), day: String(r.occurred_on).slice(0, 10), name: r.name || "Register sale",
    person: r.name && r.person_id ? { donor_id: r.person_id, donor_name: r.name, donor_email: r.email } : { donor_id: "register", donor_name: "Register sales", donor_email: null },
    lines: [{ accountId: acct.accountId, accountName: acct.accountName, classId: acct.classId, className: acct.className, locationId: acct.locationId, cents: whole(r.cents), revenue: true }],
    syncStatus: r.sync_status, syncError: r.sync_error, ask: r.ask_customer, known: !!r.trouble_since, syncUpdatedAt: r.sync_updated_at })) };
}

// ── GONE IN STEWARD, STILL IN QUICKBOOKS ──────────────────────────────────
async function voids(orgId, realmId) {
  const name = `(SELECT customer_name FROM bookkeeping_customers b WHERE b.org_id = s.org_id AND b.vendor = s.vendor AND b.realm_id = s.realm_id AND b.customer_id = s.customer_id LIMIT 1) AS name`;
  const rows = await query(
    `SELECT 'gift' AS what, s.gift_id AS id, s.amount_cents AS cents, s.txn_type, s.qbo_id, s.synced_at, ${name}
       FROM gift_bookkeeping_syncs s
      WHERE s.org_id = ? AND s.vendor = '${VENDOR}' AND s.realm_id = ? AND s.status = 'synced' AND s.void_done_at IS NULL
        AND ${RF.VOIDED_SQL("s")} AND NOT (s.change_try IS NOT NULL AND ${RF.BACK_SINCE_SQL("s")} > 0)
     UNION ALL
     SELECT 'refund', 'refund:' || s.source_key, s.amount_cents, s.txn_type, s.qbo_id, s.synced_at, ${name}
       FROM bookkeeping_entries s
      WHERE s.org_id = ? AND s.vendor = '${VENDOR}' AND s.realm_id = ? AND s.kind = 'refund' AND s.status = 'synced' AND s.void_done_at IS NULL
        AND ${RF.TAKEN_BACK_SQL("s")}
     ORDER BY 6 DESC`, [orgId, realmId, orgId, realmId]);
  return rows.map(r => ({ id: r.id, what: r.what, source: r.what === "gift" ? FIG.of("gift", r.id) : FIG.ofRefund(r.id.slice(7), true), name: r.name || "A donor", cents: whole(r.cents), amount: whole(r.cents) / 100, link: QS().txnLink(r.txn_type, r.qbo_id),
    sentence: r.txn_type === "Deposit" ? `${r.what === "gift" ? "Voided" : "This refund was taken back"} in Steward after it was sent. It went inside a deposit, so take its line off that deposit in QuickBooks too.`
      : r.what === "gift" ? "Voided in Steward after it was sent. Void it in QuickBooks too." : "This refund was taken back in Steward after it was sent. Void it in QuickBooks too." }));
}
// Somebody dealt with it in QuickBooks. Returns how many notices that cleared.
async function voidDone(orgId, realmId, ids, who) {
  const set = "SET void_done_at = NOW(), void_done_by = ?, void_done_by_name = ?, updated_at = NOW()";
  const open = new Set((await voids(orgId, realmId)).map(v => v.id)), mine = ids.filter(id => open.has(id));
  const gifts = mine.filter(id => !id.startsWith("refund:")), refunds = mine.filter(id => id.startsWith("refund:")).map(id => id.slice(7));
  if (gifts.length) await run(`UPDATE gift_bookkeeping_syncs ${set} WHERE org_id=? AND vendor='${VENDOR}' AND realm_id=? AND status='synced' AND gift_id = ANY(?)`, [who.id, who.name, orgId, realmId, gifts]);
  if (refunds.length) await run(`UPDATE bookkeeping_entries ${set} WHERE org_id=? AND vendor='${VENDOR}' AND realm_id=? AND kind='refund' AND status='synced' AND source_key = ANY(?)`, [who.id, who.name, orgId, realmId, refunds]);
  return mine.length;
}

// ── SENDING ONE ───────────────────────────────────────────────────────────
const kindOf = x => (x.id.startsWith("refund:") ? "refund" : "sale");
async function claimEntry(ctx, x, txnType) {
  const [prior] = await query(`SELECT status, request_id, error, error_code, updated_at FROM bookkeeping_entries WHERE org_id=? AND vendor=? AND realm_id=? AND kind=? AND source_key=?`, [ctx.orgId, VENDOR, ctx.realmId, kindOf(x), x.key]);
  const got = await query(
    `INSERT INTO bookkeeping_entries AS e (id,org_id,vendor,realm_id,kind,source_key,gift_id,status,send_step,txn_type,amount_cents,sent_lines,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,?,'sending','claimed',?,?,?::jsonb,?,?)
     ON CONFLICT (org_id, vendor, realm_id, kind, source_key) DO UPDATE SET status='sending', send_step='claimed', sent_body=NULL, tried_at=NULL, attempts=e.attempts + 1, txn_type=EXCLUDED.txn_type,
            amount_cents=EXCLUDED.amount_cents, sent_lines=EXCLUDED.sent_lines, updated_at=NOW()
      WHERE ${TRY().FREE_SQL("e")} RETURNING id, attempts, (xmax = 0) AS fresh`,
    [newId("bke"), ctx.orgId, VENDOR, ctx.realmId, kindOf(x), x.key, x.giftId || null, txnType, x.cents, JSON.stringify(x.lines), ctx.who.id, ctx.who.name]);
  return got.length ? { table: "entry", id: got[0].id, attempts: got[0].attempts, prior: got[0].fresh ? null : prior || { status: "sending" }, customerId: null } : null;
}
function buildEntry(x, { customerId, itemIds, depositAccountId }) {
  const dollars = c => Math.round(whole(c)) / 100, refund = kindOf(x) === "refund", loc = require("./giftParts").locationOf(x.lines);
  return { TxnDate: x.day, CustomerRef: { value: String(customerId) }, DepositToAccountRef: { value: String(depositAccountId) }, ...(loc ? { DepartmentRef: { value: String(loc) } } : {}),
    PrivateNote: refund ? `Refund to ${QS().safeName(x.name, 200)} via Steward` : "Sale at the register via Steward",
    DocNumber: QS().docNumber(x.key),
    Line: x.lines.map((l, i) => ({ l, item: itemIds[i] })).filter(y => y.l.cents > 0).map(({ l, item }) => ({ Amount: dollars(l.cents), DetailType: "SalesItemLineDetail",
      Description: refund ? "Refund" : "Sale at the register", SalesItemLineDetail: { ItemRef: { value: String(item) }, Qty: 1, UnitPrice: dollars(l.cents), ...(l.classId ? { ClassRef: { value: String(l.classId) } } : {}) } })) };
}
// One RefundReceipt or one SalesReceipt, once. `h` is what qboSync lends: itemFor, codeOf, markAsk. Null when it never left
// because QuickBooks stopped the run (FIX-296, outage.js).
async function sendEntry(ctx, x, h) {
  const refund = kindOf(x) === "refund", txn = refund ? "RefundReceipt" : "SalesReceipt", bad = (sentence, status = "failed") => ({ giftId: x.id, status, sentence, cents: 0 });
  if (x.problem) return bad(x.problem, "needs_mapping");
  if (x.waits) return bad(x.waits, "waiting");
  const claimed = await claimEntry(ctx, x, txn);
  if (!claimed) return bad("Already sent to QuickBooks, or being sent right now. Steward did not send it again.", "already");
  const words = { date: x.day, accountName: x.lines[0].accountName }, tryKey = `${x.key}:${claimed.attempts}`;
  const before = async res => {
    if (OUT.stopOf(res)) return await TRY().before(ctx, [claimed], res, x.known) ? null : { ...bad(TRY().SET_ASIDE), trouble: true };
    ctx.trouble = null;
    if (res.ask) { await h.markAsk([claimed], res); return bad(res.sentence, "asks"); }
    const s = QS().plainError(res, words); await TRY().refused([claimed], s, h.codeOf(res)); return bad(s);
  };
  const cust = refund && x.customerId ? { ok: true, id: x.customerId } : await require("./customers").customerFor(ctx, x.person || { donor_id: "register", donor_name: "Register sales" }, tryKey);
  if (!cust.ok) return before(cust);
  const itemIds = [];
  for (const l of x.lines) { const it = await h.itemFor(ctx, l, tryKey); if (!it.ok) return before(it); itemIds.push(it.id); }
  const body = buildEntry(x, { customerId: cust.id, itemIds, depositAccountId: x.depositAccountId || ctx.map.depositAccount.id });
  const out = await TRY().sendNew(ctx, { txn, rid: QS().requestId(ctx.orgId, ctx.realmId, refund ? "rr" : "ps", tryKey, body), body, claims: [{ ...claimed, customerId: cust.id }], words, known: x.known });
  if (out.state === "notsent") return null;
  if (out.state !== "synced") return { ...bad(out.sentence), trouble: out.trouble };
  return { giftId: x.id, status: "synced", qboId: out.id, link: QS().txnLink(txn, out.id), cents: refund ? -x.cents : x.cents,
    sentence: refund ? `Sent to QuickBooks as a refund receipt for ${formatCents(x.cents)}.` : "Sent to QuickBooks as a sales receipt for the sale." };
}

const sigOf = (x, map) => crypto.createHash("sha256").update(JSON.stringify([x.id, x.cents, x.day, x.depositAccountId || (map.depositAccount && map.depositAccount.id),
  x.lines.map(l => [l.accountId, l.classId || null, l.cents])])).digest("hex").slice(0, 24);

// Skip one, or put it back. Same rule as a gift: nothing already sent is touched.
async function skipEntries(orgId, realmId, ids, who, map, since, restore) {
  if (restore) return (await query(`DELETE FROM bookkeeping_entries WHERE org_id=? AND vendor=? AND realm_id=? AND status='skipped' AND kind || ':' || source_key = ANY(?) RETURNING id`, [orgId, VENDOR, realmId, ids])).length;
  let n = 0;
  for (const x of [...await refundsWaiting(orgId, realmId, since), ...(await salesWaiting(orgId, realmId, since, map)).rows].filter(y => ids.includes(y.id))) {
    n += (await query(`INSERT INTO bookkeeping_entries AS e (id,org_id,vendor,realm_id,kind,source_key,gift_id,status,amount_cents,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,'skipped',?,?,?)
        ON CONFLICT (org_id, vendor, realm_id, kind, source_key) DO UPDATE SET status='skipped', error=NULL, error_code=NULL, updated_at=NOW() WHERE e.status='failed' AND NOT ${TRY().OPEN_SQL("e")} RETURNING id`,
      [newId("bke"), orgId, VENDOR, realmId, kindOf(x), x.key, x.giftId || null, x.cents, who.id, who.name])).length;
  }
  return n;
}

module.exports = { REFUND_KEYS_SQL, refundsOf, refundsWaiting, salesWaiting, voids, voidDone, claimEntry, sendEntry, sigOf, skipEntries, mirror, putBack };
