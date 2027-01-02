// server/imports/knownGifts.js · IMPORT-13. WHAT THE ORG ALREADY HOLDS DECIDES WHAT A FILE ADDS.
//
// The one reader (shared/sheetRead.js) knows one file; this knows the org. It
// runs on the preview and again on the commit (routes/sheetImport.js
// buildUnderstanding), after people are matched, so the preview and the write
// are one plan:
//   · A gift ID the org already holds is that gift (item 1). The same person,
//     amount and date is already here and is skipped at the write. A different
//     amount, date or person is "changed since your last import: ST-001 was
//     $250.00, the file now says $999.00", set aside by default; "Update to the
//     file's amount" (answers.changedGifts = "update") edits the one gift's
//     amount and date (server/donors/moveGift.js; summary_json.giftUpdates keeps
//     the before, Undo puts it back). A gift is never moved to another person by a file.
//   · Twins with no ID are counted, one rule everywhere (item 4): three
//     identical $125 rows when the org already holds two from an earlier import
//     is one more gift. The rows the org holds are skipped at the write.
//   · A refund the file cannot match finds its gift among the org's own (item
//     4): by source ID, otherwise the latest gift of that amount on or before
//     it, else the latest larger one with that much left. Still nothing is a
//     refund with no gift to match, listed by name and set aside.
"use strict";

const SD = require("./savedDays");
const toCents = v => Math.round(Number(v || 0) * 100);
const fmt$ = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = d => (d ? String(d).slice(0, 10) : null);
// FIX-210: is this the saved day of a gift already known by its ID? Its own day, or the one the file writes, as older imports saved
// it. Without an ID, server/imports/savedDays.js decides which of the two.
const onDay = (g, saved) => day(saved) === day(g.date) || (!!g.fileDay && day(saved) === g.fileDay);
// A row that is a gift saved on the written day says that day from here on, as Steward does: nothing saved moves, and the check
// page adds up. The day it was paid stays on it as `paidDay` (FIX-212 offers to put it right).
function asSaved(g, saved) { if (g.fileDay && day(saved) === g.fileDay && g.fileDay !== day(g.date)) { g.paidDay = day(g.date); g.date = g.fileDay; } }
const late = (u, giftId, g) => { if (g.paidDay) (u.late || (u.late = [])).push({ giftId, g }); };   // FIX-212: lateDays.js offers to put it right
const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// A plan row moved to the set-aside list, with the counts the button and the receipt read.
function moveAside(u, rows, why) {
  if (!rows.length) return;
  const out = new Set(rows);
  const c = u.counts || (u.counts = {});
  const sub = (k, n) => { if (typeof c[k] === "number") c[k] = Math.max(0, c[k] - n); };
  sub("gifts", rows.length); sub("giftCents", rows.reduce((n, g) => n + (g.cents || 0), 0)); sub("undatedGifts", rows.filter(g => !g.date).length);
  c.aside = (c.aside || 0) + rows.length;
  u.gifts = u.gifts.filter(g => !out.has(g));
  const L = u.rowLedger || (u.rowLedger = { setAside: [] });
  for (const g of rows) { const a = { sheet: g.sheet, line: g.line, ...(g.part ? { part: g.part } : {}), who: g.who, cents: g.cents, ...why(g) }; u.aside.push(a); (L.setAside || (L.setAside = [])).push(a); }
}

async function applyKnownGifts({ query }, { orgId, u, idOf, matches = null, answers = {}, timeZone = null, typeOf = () => null }) {
  const out = { changed: [], alreadyHere: 0, twinsHeld: 0, refundsMatched: 0 };
  const gifts = u.gifts.filter(g => g.kind === "gift");
  // ── 1. gift IDs the org already holds
  const ids = [...new Set(gifts.filter(g => g.externalId).flatMap(g => [g.externalId, g.fileGiftId].filter(Boolean).map(String)))];   // FIX-112: and the ID as an earlier import kept it, before it carried its provider's name
  // FIX-112: a live connection can hold the same payment by a second key (a typed gift answered "Same gift") or by its Stripe payment (Steward's own pages)
  const pays = [...new Set(gifts.map(g => g.paymentId).filter(Boolean))];
  const held = ids.length || pays.length ? await query(
    `SELECT id, donor_id, external_id, also_external_ids, stripe_payment_id, giving_source_id, amount::text AS amount, date::text AS date FROM gifts
      WHERE org_id=? AND refund_of IS NULL AND (external_id = ANY(?::text[]) OR also_external_ids @> ANY(?::jsonb[]) OR stripe_payment_id = ANY(?::text[]))`,
    [orgId, ids, ids.map(x => JSON.stringify([x])), pays]) : [];
  const byExt = new Map(), byPay = new Map(held.filter(h => h.stripe_payment_id).map(h => [String(h.stripe_payment_id), h]));
  for (const h of held) for (const k of [...(h.also_external_ids || []), h.external_id]) if (k) byExt.set(String(k), h);
  // the ID as the file wrote it is this gift only when it is long enough to be nobody else's, or everything about the gift agrees
  const rawHeld = g => { const h = g.fileGiftId && byExt.get(String(g.fileGiftId)); return h && (String(g.fileGiftId).length >= 12 || (idOf(g.personKey) === h.donor_id && toCents(h.amount) === g.cents && onDay(g, h.date))) ? h : null; };
  const { otherSponsor, sameSponsor } = require("../core/grantsHeld"), grantHeld = await otherSponsor(query, orgId, gifts);
  const changed = [], heldBy = new Map();
  for (const g of gifts) {
    const h = g.externalId && (byExt.get(String(g.externalId)) || rawHeld(g) || byPay.get(String(g.paymentId)) || grantHeld.get(g));
    if (!h) continue;
    heldBy.set(g.rowId, h); asSaved(g, h.date);
    // a payment Steward took itself is kept up to date by Stripe: a refund there lowers the gift, so its amount isn't compared
    if (h.stripe_payment_id) { g.alreadyHere = true; out.alreadyHere++; continue; }
    if (h.sponsor) {   // FIX-112: this very grant, from the sponsor's name as it was typed before
      if (sameSponsor(h.sponsor, g.who)) { g.alreadyHere = true; out.alreadyHere++; sameRecord(matches, g.personKey, h); } else changed.push({ g, h, was: g.cents, samePerson: false, sentence: `${g.fileGiftId} is already here from ${h.sponsor}, and the file now says ${g.who}` });
      continue;
    }
    const live = h.giving_source_id || String(h.external_id || "") !== String(g.externalId) && String(h.external_id || "") !== String(g.fileGiftId);   // one payment ID: the day can differ by the time zone
    const pid = idOf(g.personKey);
    const was = toCents(h.amount), samePerson = !pid || pid === h.donor_id;
    if (samePerson && was === g.cents && (live || day(h.date) === day(g.date))) { g.alreadyHere = true; late(u, h.id, g); out.alreadyHere++; continue; }
    const diffs = [];
    if (was !== g.cents) diffs.push(`was ${fmt$(was)}, the file now says ${fmt$(g.cents)}`);
    if (day(h.date) !== day(g.date)) diffs.push(`was dated ${day(h.date) || "no date"}, the file now says ${day(g.date) || "no date"}`);
    if (!samePerson) diffs.push("the file now gives it to someone else");
    changed.push({ g, h, was, samePerson, sentence: `${g.fileGiftId || g.externalId} ${diffs.join("; ")}` });
  }
  // HONOR-1: a gift ID no live gift holds, but an undone import wrote, is still known: another amount is asked about
  const LEDGER = require("./giftIdLedger");
  const gone = await LEDGER.undoneByExternalId(query, orgId, ids.filter(x => !byExt.has(x)), timeZone);
  for (const g of gifts) {
    const r = g.externalId && !byExt.has(String(g.externalId)) && gone.get(String(g.externalId));
    if (r && r.cents !== g.cents) changed.push({ g, h: null, was: r.cents, samePerson: false, undone: true, sentence: LEDGER.undoneSentence(g.externalId, r, g.cents) });
  }
  await refundsOfHeld(query, orgId, u, heldBy);
  const update = answers.changedGifts === "update", split = update ? await splitThatStays(orgId, changed.filter(x => x.samePerson && x.was !== x.g.cents)) : new Map();
  const takes = x => update && x.samePerson && !split.has(x);   // FIX-212: a gift split over funds is not given an amount its lines don't add up to
  u.giftUpdates = update ? changed.filter(takes).map(x => ({ giftId: x.h.id, donorId: x.h.donor_id, externalId: x.g.externalId, sheet: x.g.sheet, line: x.g.line,
    before: { cents: x.was, date: day(x.h.date) }, after: { cents: x.g.cents, date: day(x.g.date) || day(x.h.date) } })) : [];
  // an update is the one gift edited, never a new one; a gift for someone else is always set aside
  const updated = new Set(changed.filter(takes).map(x => x.g));
  if (updated.size) { u.gifts = u.gifts.filter(g => !updated.has(g)); const c = u.counts || {}; c.gifts = Math.max(0, (c.gifts || 0) - updated.size); c.giftCents = Math.max(0, (c.giftCents || 0) - [...updated].reduce((n, g) => n + g.cents, 0)); }
  // HONOR-1: "Update to the file's amount" on a gift whose import was undone brings it in at the file's amount (there is no gift to edit)
  const asideNow = changed.filter(x => !updated.has(x.g) && !(update && x.undone));
  const waits = new Set(asideNow.map(x => x.g.rowId));   // FIX-112: what went back on a gift that waits for her waits with it
  moveAside(u, asideNow.map(x => x.g), g => {
    const x = changed.find(y => y.g === g);
    return { reason: `changed since your last import: ${x.sentence}${split.has(x) ? `. ${split.get(x)}` : ""}`, changed: { giftId: x.h ? x.h.id : null, undone: !!x.undone, externalId: g.externalId, wasCents: x.was, fileCents: g.cents, wasDate: x.h ? day(x.h.date) : null, fileDate: day(g.date), samePerson: x.samePerson } };
  });
  out.changed = changed.map(x => ({ sheet: x.g.sheet, line: x.g.line, who: x.g.who, externalId: x.g.externalId, wasCents: x.was, fileCents: x.g.cents, sentence: `${x.sentence}`,
    updated: updated.has(x.g) || !!(update && x.undone), samePerson: x.samePerson, undone: !!x.undone }));
  if (changed.length) {
    const canUpdate = changed.some(x => x.samePerson || x.undone);
    u.questions.push({ id: "changedGifts", kind: "changedGifts", optional: true, default: "aside", answer: update ? "update" : "aside", chosen: answers.changedGifts === "update" || answers.changedGifts === "aside",
      count: changed.length, rows: out.changed,
      text: `${plural(changed.length, "gift has", "gifts have")} changed since your last import: ${changed.slice(0, 3).map(x => x.sentence).join(". ")}${changed.length > 3 ? " …" : ""}.`,
      hint: "Set aside, the gift in Steward stays as it is and nothing new is added. Updated, the one gift takes the file's amount and date; Undo puts it back.",
      options: [{ key: "aside", label: "Set them aside" }, ...(canUpdate ? [{ key: "update", label: "Update to the file's amount" }] : [])] });
  }
  // ── 1b. FIX-76 item 3: identical rows with no ID IN ONE FILE are asked about, never silently doubled or dropped.
  // "2 rows look identical: $30 from Rufus Bell on Dec 3, 2026. Two gifts, or one?" One answer for every group
  // (answers.identicalRows: "each" keeps every row as its own gift; "one" keeps one gift per group and sets the
  // others aside, each naming the row it repeats). The suggestion is "each" (IMPORT-13: twins are each a gift), shown
  // on the preview and standing unless she chooses, the way every file question here works.
  identicalRowsAsk(u, answers);
  refundsWithTheirGift(u, waits);
  // ── 2. twins with no ID, counted against what the org holds from earlier imports
  const noId = u.gifts.filter(g => g.kind === "gift" && !g.externalId && g.date && idOf(g.personKey));
  if (noId.length) {
    const donors = [...new Set(noId.map(g => idOf(g.personKey)))];
    const T = require("./giftTwins"), saved = (await query(`SELECT id, donor_id, amount::text AS amount, date::text AS date, type, payment_method, fund_id, campaign, campaign_id, import_id, idempotency_key FROM gifts
                               WHERE org_id=? AND donor_id = ANY(?::text[]) AND external_id IS NULL AND import_id IS NOT NULL AND amount > 0 AND date IS NOT NULL ORDER BY id`, [orgId, donors]))
      .map(r => ({ ...r, cents: toCents(r.amount), kind: T.kindOf(r.type, r.payment_method) }));
    // FIX-210: a saved gift is on the organization's day or on the one its file wrote, and its import says which (server/imports/savedDays.js)
    const rows = noId.map(g => ({ g, donorId: idOf(g.personKey), cents: g.cents, date: g.date, fileDay: g.fileDay, kind: T.kindOf(g.method, g.methodOriginal, typeOf([g.methodOriginal, g.note].filter(Boolean).join(" "))), fund: g.fund, campaign: g.campaign }));
    const { here: twins, ask } = await T.match(query, orgId, rows, saved, { said: answers.newFunds && typeof answers.newFunds === "object" ? answers.newFunds : {} });
    for (const [r, x] of ask) r.g.twin = x;   // IMPORT-15: the same but for its fund or campaign. askInPlan asks
    // A row's key says who, when and how much, not the fund. Where the gift with that key is another row's, or is the one she is
    // asked about, this row is a gift of its own and needs a key of its own, or the write takes it for that gift.
    const spoken = new Set([...twins.values(), ...[...ask.values()].map(x => x.saved)].map(s => s.id)), keyed = new Map(saved.filter(s => s.idempotency_key).map(s => [s.idempotency_key, s.id]));
    for (const r of rows) if (!twins.has(r) && spoken.has(keyed.get(`sheet:${r.g.rowId}`))) { let k = 2; while (keyed.has(`sheet:${r.g.rowId}~${k}`)) k++; r.g.ownKey = `${r.g.rowId}~${k}`; }
    const wrong = new Map();   // FIX-212: the rows on each saved day it was not paid on
    for (const [{ g, donorId }, s] of twins) { g.alreadyHere = true; g.savedId = s.id; asSaved(g, day(s.date)); out.twinsHeld++; if (g.paidDay) { const k = `${donorId}|${g.cents}|${day(s.date)}`; wrong.has(k) ? wrong.get(k).push(g) : wrong.set(k, [g]); } }
    if (wrong.size) {
      const marked = await SD.orgDayImports(query, orgId, saved), right = await SD.putRight(query, orgId, saved), onWrong = new Map();
      for (const s of saved) if (!marked.has(s.import_id) && !right.has(s.id)) { const k = `${s.donor_id}|${s.cents}|${day(s.date)}`; onWrong.has(k) ? onWrong.get(k).push(s.id) : onWrong.set(k, [s.id]); }
      // as many rows as saved gifts, every one of them late: a gift each, whichever is which. Otherwise nobody can tell them apart.
      for (const [k, gs] of wrong) { const ids = onWrong.get(k) || []; if (ids.length === gs.length) gs.forEach((g, i) => late(u, ids[i], g)); else (u.lateUnsure || (u.lateUnsure = [])).push(...gs.map(g => ({ g, donorId: idOf(g.personKey) }))); }
    }
  }
  // ── 3. refunds the file could not match, against the org's own gifts
  const lone = u.aside.filter(a => a.refundUnmatched && idOf(a.personKey));
  if (lone.length) {
    const donors = [...new Set(lone.map(a => idOf(a.personKey)))];
    const gs = await query(`SELECT g.id, g.donor_id, g.external_id, g.import_id, g.amount::text AS amount, g.date::text AS date
                              FROM gifts g WHERE g.org_id=? AND g.donor_id = ANY(?::text[]) AND g.amount > 0 AND g.refund_of IS NULL
                               AND COALESCE(g.refunded_in_full, false) = false`, [orgId, donors]);
    // what each gift has left: its amount less the refunds already against it (one row per refund, added here)
    const back = gs.length ? await query(`SELECT refund_of, amount::text AS amount FROM gifts WHERE org_id=? AND refund_of = ANY(?::text[])`, [orgId, gs.map(x => x.id)]) : [];
    for (const x of gs) x.left_amount = (toCents(x.amount) + back.filter(r => r.refund_of === x.id).reduce((n, r) => n + toCents(r.amount), 0)) / 100;
    const keys = lone.map(a => "sheet:" + a.rowId);
    const done = new Set((await query(`SELECT idempotency_key FROM gifts WHERE org_id=? AND idempotency_key = ANY(?::text[])`, [orgId, keys])).map(r => r.idempotency_key));
    const left = new Map(gs.map(x => [x.id, toCents(x.left_amount)]));
    for (const r of u.refunds || []) if (r.refundOfGiftId && !r.alreadyHere) left.set(r.refundOfGiftId, (left.get(r.refundOfGiftId) || 0) + r.cents);   // FIX-112: and what this file already takes back
    const later = (a, b) => String(b.date || "").localeCompare(String(a.date || ""));
    const matched = [], daysOf = await SD.savedDays(query, orgId, gs);
    for (const a of lone) {
      const want = -a.cents, pid = idOf(a.personKey);
      const ref = String(a.ref || "").trim().toLowerCase();
      const mine = gs.filter(x => x.donor_id === pid && (left.get(x.id) || 0) >= want && (!a.date || !x.date || daysOf(a, x).some(d => day(x.date) <= d)));
      const g = (ref && mine.find(x => x.external_id && String(x.external_id).toLowerCase() === ref)) || mine.filter(x => toCents(x.amount) === want).sort(later)[0] || mine.sort(later)[0];
      if (!g && !done.has("sheet:" + a.rowId)) continue;
      matched.push(a);
      const full = g ? left.get(g.id) === want : false;
      if (g) left.set(g.id, left.get(g.id) - want);
      (u.refunds || (u.refunds = [])).push({ rowId: a.rowId, sheet: a.sheet, line: a.line, personKey: a.personKey, who: a.who, cents: a.cents, date: a.date || day(g && g.date), ...(a.fileDay ? { fileDay: a.fileDay } : {}), undated: !(a.date || (g && g.date)),
        method: null, methodOriginal: null, fund: null, campaign: null, externalId: null, note: g ? `Refund of the ${fmt$(toCents(g.amount))} gift of ${day(g.date) || "no date"}` : "Refund",
        frequency: "unknown", frequencyOriginal: null, flags: [], kind: "refund", refundOfGiftId: g ? g.id : null, refundOf: null, full, alreadyHere: !g });
      out.refundsMatched++;
    }
    if (matched.length) {
      const m = new Set(matched);
      u.aside = u.aside.filter(a => !m.has(a));
      if (u.rowLedger && u.rowLedger.setAside) u.rowLedger.setAside = u.rowLedger.setAside.filter(a => !m.has(a) && !matched.some(x => x.sheet === a.sheet && x.line === a.line && (x.part || "") === (a.part || "")));
      if (u.counts) u.counts.aside = Math.max(0, (u.counts.aside || 0) - matched.length);
    }
  }
  // FIX-76 item 3: the preview says what the commit will do. A row already here (its ID, or a twin the org holds) is
  // not counted as a gift to add: the button and the counts say "1 gift already here" and the commit skips it.
  const here = u.gifts.filter(g => g.alreadyHere && g.kind !== "refund");
  if (u.counts) {
    const c = u.counts, n = here.length, cents = require("../../shared/numbers/money").sumCents(here);   // the one money sum
    c.gifts = Math.max(0, (c.gifts || 0) - n); c.giftCents = Math.max(0, (c.giftCents || 0) - cents);
    c.undatedGifts = Math.max(0, (c.undatedGifts || 0) - here.filter(g => !g.date).length);
    c.giftsAlreadyHere = n; c.giftsAlreadyHereCents = cents;
  }
  u.knownGifts = out;
  if (u.rowChecks && out.changed.length) u.rowChecks.changed = { count: out.changed.length, updated: out.changed.some(x => x.updated), rows: out.changed.slice(0, 50) };
  return out;
}

// FIX-112: refunds on a gift the org already holds, against what is already recorded back on it (by its live connection, by
// hand or by an earlier file). Each recorded refund is used once.
//   · A refund on a ROW OF ITS OWN is that amount and nothing else. A recorded refund of the same amount (the same day first)
//     is this one; otherwise it is new and comes in whole. The file may hold only what is new, so it says nothing of the
//     refunds it leaves out. One that doesn't fit what is left of the gift, or that can't be compared because money went back
//     with no refund row to show for it, is set aside with its money. It is never written in part.
//   · What the GIFT'S OWN ROW says went back ("Amount refunded", or marked refunded) is a running total: only what went back
//     since is written.
// The gift is refunded in full when all of it has gone back after the whole file. One already here keeps the file's own `full`:
// the check page (server/onboard/sheetVerify.js) reads which gift it took back.
async function refundsOfHeld(query, orgId, u, heldBy) {
  const byGift = new Map(), gifts = new Map(u.gifts.map(g => [g.rowId, g]));
  for (const r of u.refunds || []) {
    const h = heldBy.get(r.refundOf);
    if (!h) continue;
    if (h.stripe_payment_id) { r.alreadyHere = true; continue; }
    if (!byGift.has(h.id)) byGift.set(h.id, { h, g: gifts.get(r.refundOf), refunds: [] });
    byGift.get(h.id).refunds.push(r);
  }
  if (!byGift.size) return;
  const ids = [...byGift.keys()], RF = require("../../shared/numbers/refunds"), back = await RF.heldBack(query, orgId, ids), rows = await RF.rowsBack(query, orgId, ids);
  const aside = [], daysOf = await SD.savedDays(query, orgId, rows);
  for (const { h, g, refunds } of byGift.values()) {
    const before = back.get(h.id) || 0, whole = g ? g.cents : toCents(h.amount), here = rows.filter(x => x.refund_of === h.id);
    const loose = Math.max(0, before - require("../../shared/numbers/money").sumCents(here));   // went back, with no refund row
    if (loose) here.push({ cents: loose, loose: true });
    const running = refunds.filter(r => r.rowId === "rf:" + r.refundOf), own = refunds.filter(r => !running.includes(r)), known = new Set();
    let total = before, unused = before, last = null;
    const write = (r, cents) => { r.full = false; r.rowId += `:${-r.cents}:${before}`; r.cents = -cents; r.refundOfGiftId = h.id; total += cents; last = r; };   // its own key: an earlier file may have written another refund under the same line
    for (const sameDay of [true, false]) for (const r of own) {
      const i = known.has(r) ? -1 : here.findIndex(x => x.cents === -r.cents && (!sameDay || (!x.loose && daysOf(r, x).includes(x.date))));
      if (i >= 0) { asSaved(r, here[i].date); late(u, here[i].id, r); unused -= here[i].cents; here.splice(i, 1); known.add(r); r.alreadyHere = true; }
    }
    for (const r of running) {
      const used = Math.min(unused, -r.cents), more = -r.cents - used;
      unused -= used;
      if (more) { write(r, more); continue; }
      r.alreadyHere = true;
      const same = rows.filter(x => x.refund_of === h.id && x.cents === -r.cents);   // FIX-212: the one refund it is, when it is one
      if (same.length === 1 && !own.length && daysOf(r, same[0]).includes(same[0].date)) { asSaved(r, same[0].date); late(u, same[0].id, r); }
    }
    for (const r of own) {
      if (known.has(r)) continue;
      const left = whole - total;
      if (loose && here.some(x => x.loose)) aside.push([r, `a refund Steward can't tell from the ${fmt$(loose)} already taken back on this gift`]);
      else if (-r.cents > left) aside.push([r, `a refund of ${fmt$(-r.cents)}, and only ${fmt$(Math.max(0, left))} of the ${fmt$(whole)} gift is left`]);
      else write(r, -r.cents);
    }
    if (last) last.full = total === whole;
  }
  if (!aside.length) return;
  const out = new Set(aside.map(x => x[0]));
  u.refunds = u.refunds.filter(r => !out.has(r));
  for (const [r, reason] of aside) refundAside(u, r, reason);
}

function refundAside(u, r, reason) {
  const a = { sheet: r.sheet, line: r.line, ...(r.part ? { part: r.part } : {}), who: r.who, cents: r.cents, reason };
  u.aside.push(a); if (u.rowLedger && u.rowLedger.setAside) u.rowLedger.setAside.push(a);
  if (u.counts) u.counts.aside = (u.counts.aside || 0) + 1;
}

// FIX-112: the sponsor in the file is the one Steward has, typed another way: matched, never a second organization.
// What she chose herself stands, and a record in the Trash is not matched.
function sameRecord(matches, key, h) {
  const m = matches && matches.get(key);
  if (!m || m.members.length !== 1 || m.members[0].status !== "new" || m.members[0].by === "you" || h.sponsor_gone) return;
  m.members[0] = { ...m.members[0], status: "matched", id: h.donor_id, by: "the same grant" };
}

// FIX-112: a gift that isn't coming in (set aside, or its person is in the Trash) takes its refund with it. One said on the
// gift's own row goes quietly, as the gift's row is what is set aside; one on a row of its own is set aside with its money.
function refundsWithTheirGift(u, waits) {
  const here = new Set(u.gifts.map(g => g.rowId)), { lineKey } = require("../../shared/importRowKind.js");
  const lost = (u.refunds || []).filter(r => r.refundOf && !here.has(r.refundOf) && (waits.has(r.refundOf) || !(r.refundOfGiftId || r.alreadyHere)));
  if (!lost.length) return;
  const out = new Set(lost), rows = new Set(u.aside.map(lineKey));
  u.refunds = u.refunds.filter(r => !out.has(r));
  for (const r of lost) {
    if (r.amountBack || rows.has(lineKey(r))) continue;
    refundAside(u, r, "a refund of a gift that is set aside");
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : "no date"; };

// FIX-76 item 3: gift rows with no gift or person ID that say the same person, amount and day, in one file.
function identicalRowsAsk(u, answers = {}) {
  const groups = new Map();
  for (const g of u.gifts) {
    if (g.kind !== "gift" || g.externalId || !g.personKey || !(g.cents > 0)) continue;
    const k = `${g.personKey}|${g.cents}|${day(g.date) || ""}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(g);
  }
  const twins = [...groups.values()].filter(x => x.length > 1);
  if (!twins.length) return null;
  const answer = answers.identicalRows === "one" || answers.identicalRows === "each" ? answers.identicalRows : null;
  const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const say = x => `${x.length} rows look identical: ${usd(x[0].cents)} from ${x[0].who || "the same person"} on ${dayWords(x[0].date)}`;
  const rows = twins.map(x => ({ count: x.length, cents: x[0].cents, who: x[0].who || null, date: day(x[0].date), sheet: x[0].sheet, lines: x.map(g => g.line), sentence: say(x) }));
  const extra = twins.reduce((a, x) => a + x.length - 1, 0);
  const text = twins.length === 1
    ? `${say(twins[0])}. ${twins[0].length === 2 ? "Two gifts, or one?" : `${twins[0].length} gifts, or one?`}`
    : `${plural(twins.length, "set of rows looks", "sets of rows look")} identical, the same person, amount and day with no gift ID: ${rows.slice(0, 3).map(r => r.sentence.replace(/ rows look identical:/, " rows,")).join("; ")}${twins.length > 3 ? " …" : ""}. Each row its own gift, or one gift for each set?`;
  u.questions.push({ id: "identicalRows", kind: "identicalRows", optional: true, default: "each", answer: answer || "each", chosen: !!answer, count: twins.length, extra, rows,
    text, hint: "Steward can't tell two real gifts from a row copied twice, so it asks. \"One gift\" keeps one and sets the others aside, each named.",
    options: [{ key: "each", label: twins.length === 1 && twins[0].length === 2 ? "Two gifts" : "Each row is a gift" }, { key: "one", label: twins.length === 1 ? "One gift" : "One gift for each set" }] });
  if (u.rowChecks) u.rowChecks.identical = { count: twins.length, extra, answer, rows: rows.slice(0, 50) };
  if (answer !== "one") return answer;
  const drop = [], first = new Map();
  for (const x of twins) { for (const g of x.slice(1)) { drop.push(g); first.set(g, x[0]); } }
  moveAside(u, drop, g => ({ reason: `identical to line ${first.get(g).line} (${fmt$(g.cents)} from ${g.who || "the same person"} on ${dayWords(g.date)}), kept once as you said`, identical: true }));
  return answer;
}

// The gifts split over funds that can't take the file's amount -> Map(change -> the sentence a hand edit of it says)
async function splitThatStays(orgId, list) {
  const { linesOf, splitRefusal } = require("../donors/moveGift"), lines = await linesOf(orgId, list.map(x => x.h.id));
  return new Map(list.map(x => [x, splitRefusal(x.g.cents, lines.get(x.h.id))]).filter(([, no]) => no));
}

module.exports = { applyKnownGifts, moveAside, onDay };
