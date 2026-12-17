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
const QS = () => require("./qboSync");

const sigOf = (g, items, map) => crypto.createHash("sha256").update(JSON.stringify([
  g.id, BG.whole(g.cents), BG.whole(g.fee_cents), String(g.date || "").slice(0, 10), map.mode, map.mode === "deposit" ? g.deposit_ref : null,
  map.depositAccount && map.depositAccount.id, map.mode === "deposit" && map.feeAccount ? map.feeAccount.id : null,
  items.map(x => [x.landing.accountId, x.landing.classId || null, BG.whole(x.g.cents), BG.whole(x.g.fee_cents)])])).digest("hex").slice(0, 24);

// The gifts Sync would look at: all that are pending, or the ones asked for, with the rest of their payout when each
// payout goes as one deposit.
async function pendingFor({ orgId, since, map, giftIds = null }) {
  const q = QS().pendingRowsSql(orgId, since);
  const all = await query(q.sql, q.args);
  if (!giftIds) return all;
  const want = new Set(giftIds.map(String));
  const refs = new Set(map.mode === "deposit" ? all.filter(g => want.has(g.id) && g.deposit_ref).map(g => g.deposit_ref) : []);
  return all.filter(g => want.has(g.id) || refs.has(g.deposit_ref));
}

// { rows, held, totalCents, sigs }. `rows` are the lines as QuickBooks will hold them; a gift that can't go is in `held`
// with its sentence and in no total. One gift that can't go holds its whole deposit, as it does on the send.
// `already` (gift id → sentence): gifts the morning check found in QuickBooks, so sending them would enter them twice.
function planOf({ map, pending, lines, already = new Map() }) {
  const rows = [], held = [], sigs = new Map();
  const hold = (g, sentence) => held.push({ giftId: g.id, name: g.donor_name, cents: BG.whole(g.cents), sentence });
  const placedOf = g => GP.landingsOf(GP.partsOf(g, lines), map, QS().landingFor);
  const row = (g, x, deposit) => ({ giftId: g.id, name: g.donor_name, date: String(g.date || "").slice(0, 10), kind: "gift", cents: BG.whole(x.g.cents),
    account: x.landing.accountName || x.landing.accountId, class: x.landing.className || null, deposit });
  if (map.mode !== "deposit") {
    for (const g of pending) {
      if (already.has(g.id)) { hold(g, already.get(g.id)); continue; }
      const placed = placedOf(g);
      if (!placed.ok) { hold(g, placed.landing.sentence); continue; }
      placed.items.forEach(x => rows.push(row(g, x, null)));
      sigs.set(g.id, sigOf(g, placed.items, map));
    }
  } else {
    const byRef = new Map();
    for (const g of pending) {
      if (!g.deposit_ref) { hold(g, "Waiting for its payout: a deposit is made when the gift is matched to the payout it arrived in."); continue; }
      (byRef.get(g.deposit_ref) || byRef.set(g.deposit_ref, []).get(g.deposit_ref)).push(g);
    }
    for (const [ref, gifts] of byRef) {
      if (gifts.some(g => already.has(g.id))) {
        for (const g of gifts) hold(g, already.get(g.id) || "Held with the rest of its payout: QuickBooks already has another gift in it.");
        continue;
      }
      const placed = gifts.map(g => ({ g, p: placedOf(g) }));
      if (placed.some(x => !x.p.ok)) {
        for (const x of placed) hold(x.g, x.p.ok ? "Held with the rest of its payout: another gift in it needs a mapping first." : x.p.landing.sentence);
        continue;
      }
      const items = placed.flatMap(x => x.p.items.map(i => ({ ...i, customerId: "0" })));
      const built = QS().buildPayoutDeposit(ref, items, { depositAccountId: map.depositAccount.id, feeAccountId: map.feeAccount ? map.feeAccount.id : null });
      if (!built.ok) { gifts.forEach(g => hold(g, built.sentence)); continue; }
      for (const x of placed) { x.p.items.forEach(i => rows.push(row(x.g, i, ref))); sigs.set(x.g.id, sigOf(x.g, x.p.items, map)); }
      for (const l of built.body.Line.slice(items.length))
        rows.push({ giftId: null, name: l.Description, date: built.body.TxnDate, kind: "fee", cents: Math.round(l.Amount * 100),
          account: map.feeAccount.name || map.feeAccount.id, class: null, deposit: ref });
    }
  }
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
  const { conn, map } = ready;
  const pending = await pendingFor({ orgId, since: QS().startDateOf(conn, map), map, giftIds: all ? null : giftIds });
  const already = all || (giftIds || []).length !== 1 ? await foundInBooks(orgId, String(conn.realm_id), pending.map(g => g.id)) : new Map();
  const p = planOf({ map, pending, lines: await GP.loadLines(query, orgId, pending), already });
  const gifts = p.sigs.size, deposits = new Set(p.rows.map(r => r.deposit).filter(Boolean)).size;
  const what = map.mode === "deposit" ? `${deposits} ${deposits === 1 ? "deposit" : "deposits"} holding ${gifts} ${gifts === 1 ? "gift" : "gifts"}`
    : `${gifts} ${gifts === 1 ? "sales receipt" : "sales receipts"}`;
  return { ok: true, mode: map.mode, rows: p.rows.map(r => ({ ...r, words: formatCents(r.cents) })), held: p.held.map(h => ({ ...h, words: formatCents(h.cents) })),
    totalCents: p.totalCents, total: formatCents(p.totalCents), shown: [...p.sigs].map(([id, sig]) => ({ id, sig })), gifts,
    landsIn: map.depositAccount ? map.depositAccount.name || map.depositAccount.id : null,
    sentence: gifts ? `Steward will write ${what} in QuickBooks, ${formatCents(p.totalCents)} in all. A person QuickBooks doesn't have yet is added there as a customer.`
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

module.exports = { planOf, previewSync, pendingFor, verify, CHANGED };
