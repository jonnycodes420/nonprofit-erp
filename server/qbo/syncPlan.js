// server/qbo/syncPlan.js · BOOKS-1 item 3. EVERY ROW SYNC WILL SEND, BEFORE IT SENDS ONE.
//
// The dialog before Sync lists these rows, footed to the cent: the account, the class and the amount of each line, and
// the processing fees a deposit takes off. They are built by the same functions the send uses (the Pending query,
// landingsOf, buildPayoutDeposit), from Steward's own rows: nothing is asked of QuickBooks and nothing is written.
//
// Each gift on the list carries a `sig`, a fingerprint of what would be written for it. Sync is pressed with the list the
// person saw, and qboSync.syncGifts checks it against the gifts as they are then (`verify`). If one was edited, re-mapped,
// sent by somebody else or joined by another gift in its deposit, nothing is sent and the person looks again.
"use strict";
const crypto = require("crypto");
const { query } = require("../../db");
const GP = require("./giftParts");
const T = require("../../shared/numbers/orgTime");
const BG = require("../../shared/numbers/booksGifts");
const { formatCents } = require("../money/cents");
const EN = require("./entries");
const PO = require("./payouts");
const TRY = require("./tries");
const QS = () => require("./qboSync");

const sigOf = (g, items, map, deposit = null) => crypto.createHash("sha256").update(JSON.stringify([
  g.id, BG.whole(g.cents), BG.whole(g.fee_cents), String(g.date || "").slice(0, 10), map.mode, map.mode === "deposit" ? g.deposit_ref : null,
  map.depositAccount && map.depositAccount.id, map.mode === "deposit" && map.feeAccount ? map.feeAccount.id : null,
  items.map(x => [x.landing.accountId, x.landing.classId || null, BG.whole(x.g.cents), BG.whole(x.g.fee_cents)]), ...(deposit ? [deposit] : [])])).digest("hex").slice(0, 24);

// The gifts Sync would look at: all that are pending, or the ones asked for, with the rest of their payout when each
// payout goes as one deposit.
async function pendingFor({ orgId, realmId, since, map, giftIds = null }) {
  const q = QS().pendingRowsSql(orgId, since);
  const all = await query(q.sql, q.args);
  const money = map.mode === "deposit" ? await PO.load({ orgId, realmId, since, pending: all }) : null;   // names each gift's payout
  all.money = money;
  if (!giftIds) return all;
  const want = new Set(giftIds.map(String));
  const refs = new Set(map.mode === "deposit" ? all.filter(g => want.has(g.id) && g.deposit_ref).map(g => g.deposit_ref) : []);
  return Object.assign(all.filter(g => want.has(g.id) || refs.has(g.deposit_ref)), { money });
}

// { rows, held, totalCents, sigs }. `rows` are the lines as QuickBooks will hold them; a gift that can't go is in `held`
// with its sentence and in no total. One gift that can't go holds its whole deposit, as it does on the send.
// `already` (gift id → sentence): gifts the morning check found in QuickBooks, so sending them would enter them twice.
// QBO-2: `refunds` (of gifts already sent) and `sales` (at the register) are rows here too, a refund as minus. In deposit mode
// `money` (payouts.js load) carries the refunds, since most of them go inside the deposit of the payout they came out of.
function planOf({ map, pending, lines, already = new Map(), money = null, refunds = null, sales = [], open = [] }) {
  const { rows, sigs } = TRY.planRows(open), held = [];   // FIX-296: a try with no answer goes first, exactly as it was
  const hold = (g, sentence) => held.push({ giftId: g.id, name: g.donor_name, cents: BG.whole(g.cents), sentence });
  const placedOf = g => GP.landingsOf(GP.partsOf(g, lines), map, QS().landingFor);
  const row = (g, x, deposit) => ({ giftId: g.id, name: g.donor_name, date: String(g.date || "").slice(0, 10), kind: x.g.revenue ? "sale" : "gift", cents: BG.whole(x.g.cents),
    account: x.landing.accountName || x.landing.accountId, class: x.landing.className || null, deposit });
  const back = (r, deposit) => r.lines.filter(l => l.cents > 0).forEach(l => rows.push({ giftId: r.giftId || null, name: r.name, date: r.day, kind: r.id.startsWith("sale:") ? "sale" : "refund",
    cents: r.id.startsWith("sale:") ? l.cents : -l.cents, account: l.accountName || l.accountId, class: l.className || null, deposit }));
  const alone = list => {
    for (const r of list) {
      const why = r.problem || r.waits || (r.rowId && already.get(r.rowId));
      if (why) held.push({ giftId: r.id, name: r.name, cents: r.id.startsWith("sale:") ? r.cents : -r.cents, sentence: why });
      else { back(r, null); sigs.set(r.id, EN.sigOf(r, map)); }
    }
  };
  if (map.mode !== "deposit") {
    for (const g of pending) {
      if (already.has(g.id)) { hold(g, already.get(g.id)); continue; }
      const placed = placedOf(g);
      if (!placed.ok) { hold(g, placed.landing.sentence); continue; }
      placed.items.forEach(x => rows.push(row(g, x, null)));
      sigs.set(g.id, sigOf(g, placed.items, map));
    }
  } else {
    for (const g of pending) if (!g.deposit_ref) hold(g, "Waiting for its payout: a deposit is made when the gift is matched to the payout it arrived in.");
    const { groups, alone: own } = PO.groupsOf(pending, money);
    for (const [ref, { gifts, refunds: waiting }] of groups) {
      const holdAll = (sentence, of = () => null) => { for (const g of gifts) hold(g, of(g) || sentence); for (const r of waiting) held.push({ giftId: r.id, name: r.name, cents: -r.cents, sentence }); };
      if (gifts.some(g => already.has(g.id))) { holdAll("Held with the rest of its payout: QuickBooks already has another gift in it.", g => already.get(g.id)); continue; }
      const placed = new Map(gifts.map(g => [g.id, placedOf(g)]));
      if ([...placed.values()].some(p => !p.ok)) {
        holdAll("Held with the rest of its payout: another gift in it needs a mapping first.", g => (placed.get(g.id).ok ? null : placed.get(g.id).landing.sentence));
        continue;
      }
      const a = PO.assemble({ ref, gifts, money, map, lines, landingFor: QS().landingFor });
      const built = a.ok ? QS().buildPayoutDeposit(ref, a.items.map(i => ({ ...i, customerId: "0" })), { depositAccountId: map.depositAccount.id, feeAccountId: map.feeAccount ? map.feeAccount.id : null,
        refunds: PO.refundLines(a.refunds, () => "0"), otherFeeCents: a.otherFeeCents, bankCents: a.bankCents, day: a.day }) : a;
      if (!built.ok) { holdAll(built.sentence); continue; }
      const extra = a.refunds.map(r => [r.key, r.cents]);
      for (const g of gifts) { const mine = a.sent.get(g.id); mine.forEach(i => rows.push(row(g, i, ref))); sigs.set(g.id, sigOf(g, mine, map, a.bankCents == null ? null : [a.bankCents, a.otherFeeCents, extra])); }
      a.refunds.forEach(r => back(r, ref));
      for (const l of built.body.Line.slice(a.items.length + PO.refundLines(a.refunds, () => "0").length))
        rows.push({ giftId: null, name: l.Description, date: built.body.TxnDate, kind: "fee", cents: Math.round(l.Amount * 100),
          account: map.feeAccount.name || map.feeAccount.id, class: null, deposit: ref });
    }
    alone(own);
  }
  alone([...(refunds || []), ...sales]);
  return { rows, held, sigs, totalCents: BG.total(rows) };
}

// Gifts a check of this company matched to an entry Steward didn't send. Pressing Sync on one gift by itself still lists it.
async function foundInBooks(orgId, realmId, ids) {
  const rows = ids.length ? await query(`SELECT DISTINCT ON (r.gift_id) r.gift_id, c.org_day FROM books_check_rows r JOIN books_checks c ON c.id = r.check_id AND c.org_id = r.org_id
    ${BG.toGift("g", "r.gift_id", "r.org_id")}
    WHERE ${BG.STILL("g", "r.cents")} AND r.org_id=? AND r.realm_id=? AND r.bucket='agree' AND r.gift_id = ANY(?) ORDER BY r.gift_id, c.started_at DESC`, [orgId, realmId, ids]) : [];
  return new Map(rows.map(r => [r.gift_id, `QuickBooks already has this one: the check on ${T.civilLocale(r.org_day, { month: "short", day: "numeric" })} matched it to an entry there. Skip it to clear it from Pending.`]));
}

async function previewSync({ orgId, all = false, giftIds = null }) {
  const ready = await QS().readyToSync({ orgId, all, giftIds });
  if (!ready.ok) return ready;
  const { conn, map } = ready, realmId = String(conn.realm_id), since = QS().startDateOf(conn, map), want = all ? null : giftIds.map(String);
  const read = map.mode === "deposit" ? await PO.refresh(orgId, since) : { ok: true };
  const pending = await pendingFor({ orgId, realmId, since, map, giftIds: want }), money = pending.money;
  const asked = list => list.filter(x => !want || want.includes(x.id) || (x.giftId && want.includes(x.giftId)));
  const refunds = money ? null : asked(await EN.refundsWaiting(orgId, realmId, since)), sales = asked((await EN.salesWaiting(orgId, realmId, since, map)).rows);
  if (money && want) money.waiting = asked(money.waiting).concat(money.waiting.filter(r => !asked([r]).length && pending.some(g => (money.payouts.get(g.deposit_ref) || { lines: [] }).lines.some(l => l.kind !== "charge" && l.pi === r.pi))));
  // FIX-296: a gift in a try nobody knows the outcome of is on the list as that try, and in no other way.
  const tries = await TRY.openTries({ orgId, realmId }), inOpen = new Set(tries.flatMap(t => t.rows.map(r => r.ref))), free = list => list && list.filter(x => !inOpen.has(x.id));
  const open = tries.filter(t => !want || t.rows.some(r => want.includes(r.ref)));
  if (money) money.waiting = free(money.waiting);
  const already = all || (giftIds || []).length !== 1 ? await foundInBooks(orgId, realmId, [...pending.map(g => g.id), ...(refunds || (money ? money.waiting : [])).map(r => r.rowId).filter(Boolean)]) : new Map();
  const p = planOf({ map, pending: free(pending), lines: await GP.loadLines(query, orgId, pending), already, money, refunds: free(refunds), sales: free(sales), open });
  const ids = [...p.sigs.keys()], nRefunds = ids.filter(id => id.startsWith("refund:")).length, nSales = ids.filter(id => id.startsWith("sale:")).length;
  const n = (k, one, many = one + "s") => `${k} ${k === 1 ? one : many}`;
  // FIX-296 item 7: what a sales receipt leaves out, and what a company with one class for a whole entry may drop.
  const fees = map.mode === "deposit" ? 0 : BG.total(pending.filter(g => p.sigs.has(g.id)), g => g.fee_cents), perEntry = new Map();
  if (map.classPer === "entry") for (const r of p.rows) if (r.class) { const k = r.deposit || r.giftId; (perEntry.get(k) || perEntry.set(k, new Set()).get(k)).add(r.class); }
  const twoClasses = [...perEntry.values()].filter(x => x.size > 1).length;
  const gifts = p.sigs.size - nRefunds - nSales, deposits = new Set(p.rows.map(r => r.deposit).filter(Boolean)).size;
  const what = map.mode === "deposit" ? `${deposits} ${deposits === 1 ? "deposit" : "deposits"} holding ${gifts} ${gifts === 1 ? "gift" : "gifts"}`
    : n(gifts + nSales, "sales receipt");
  const wrote = [gifts || (nSales && map.mode !== "deposit") ? what : null, nRefunds ? n(nRefunds, "refund receipt") : null].filter(Boolean).join(" and ");
  return { ok: true, mode: map.mode, rows: p.rows.map(r => ({ ...r, words: formatCents(r.cents) })), held: p.held.map(h => ({ ...h, words: formatCents(h.cents) })),
    totalCents: p.totalCents, total: formatCents(p.totalCents), shown: [...p.sigs].map(([id, sig]) => ({ id, sig })), gifts, refunds: nRefunds, sales: nSales,
    payoutsNote: read.ok ? null : read.sentence,
    feesNote: fees > 0 ? `${formatCents(fees)} in fees on these gifts isn't sent. Your bookkeeper enters it.` : null,
    classNote: twoClasses ? `Your QuickBooks keeps one class for a whole entry, and ${n(twoClasses, "entry", "entries")} here ${twoClasses === 1 ? "has" : "have"} more than one. QuickBooks may keep only one of them.` : null,
    landsIn: map.depositAccount ? map.depositAccount.name || map.depositAccount.id : null,
    sentence: p.sigs.size ? `Steward will write ${wrote} in QuickBooks, ${formatCents(p.totalCents)} in all.${gifts || nSales ? " A person QuickBooks doesn't have yet is added there as a customer." : ""}`
      : "Nothing here can go to QuickBooks yet." };
}

// Is the list the person saw still exactly what would be written? Null when it is, or why not.
const CHANGED = "Something on this list changed after you opened it, so nothing was sent. Look at the list again, then press Send.";
function verify({ plan, pending, shown, mode }) {
  const seen = new Map(shown.map(s => [String(s.id), String(s.sig)]));
  for (const [id, sig] of seen) if (plan.sigs.get(id) !== sig) return CHANGED;
  // Another gift joined one of the deposits since: that deposit would be bigger than the one shown.
  if (mode === "deposit") {
    const refs = new Set(pending.filter(g => seen.has(g.id)).map(g => g.deposit_ref));
    if (pending.some(g => refs.has(g.deposit_ref) && !seen.has(g.id))) return CHANGED;
  }
  return null;
}

module.exports = { foundInBooks, planOf, previewSync, pendingFor, verify, CHANGED };
