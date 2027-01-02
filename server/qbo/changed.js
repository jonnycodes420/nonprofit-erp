// server/qbo/changed.js · FIX-296 item 5. A GIFT CHANGED AFTER IT WENT IS SHOWN, AND PUT RIGHT WITH ONE PRESS.
//
// ── WHAT COUNTS AS CHANGED (compare, pure) ────────────────────────────────
// The gift is cut into its parts as the send cuts it and set beside the lines that went. A part that was on a line then stays
// on that line's account, class and location, so choosing another account in the mapping changes nothing. A part that wasn't
// lands by today's mapping. What was given back since comes off neither side: a refund goes as its own receipt. Compared: the
// amount, the accounts with their classes and places, the date (a deposit has its own), and the person.
//
// ── UPDATE QUICKBOOKS (look, then update) ─────────────────────────────────
// An admin's press on one gift, never a run, a bulk action or Atlas. The first press reads the receipt and shows both sides;
// the second reads it again and sends the new words with Intuit's version number, so QuickBooks refuses if anybody else was
// there in between. Only an entry that still says what Steward sent is touched. The request is written on the row before it
// goes (change_try); with no answer, the next press looks first, and either finds it there or sends the very same one again.
//
// ── DONE IN QUICKBOOKS (done) ─────────────────────────────────────────────
// Somebody made the change there by hand. What was sent becomes the gift as it is today, with who said so.
"use strict";
const { query, run } = require("../../db");
const BG = require("../../shared/numbers/booksGifts"), whole = BG.whole;
const { SENT_TODAY } = require("./sentRows");
const REFUNDS = require("../../shared/numbers/refunds");
const { storedCents, formatCents } = require("../money/cents");
const { NON_CASH_TYPES } = require("../finance/depositsFile");
const T = require("../../shared/numbers/orgTime");
const GP = require("./giftParts"), KINDS = require("./kinds"), OUT = require("./outage"), CUST = require("./customers");
const QS = () => require("./qboSync");
const VENDOR = "quickbooks", PAGE = 1000, PAGES = 5, BATCH = 100;

const json = v => (typeof v === "string" ? JSON.parse(v) : v) || null;
const day = d => (d ? T.civilLocale(d, { month: "short", day: "numeric" }) : "no date");
const NON_CASH = new Set([...NON_CASH_TYPES].map(t => String(t).toLowerCase()));

async function load(orgId, realmId, ids) {
  if (!ids.length) return { gifts: [], lines: new Map() };
  const gifts = await query(SENT_TODAY({ kind: KINDS.KIND_SQL("g"), givenBack: KINDS.GIVEN_BACK_SQL("g"), places: QS().PLACES }), [orgId, VENDOR, String(realmId), ids]);
  // What was refunded before a gift went came off it then, so its entry never carried it.
  const took = new Set(gifts.flatMap(g => (json(g.netted_refunds) || []).map(k => `${g.id} ${k}`))), back = took.size ? await REFUNDS.rowsBack(query, orgId, gifts.map(g => g.id)) : [];
  for (const g of gifts) g.netted_cents = BG.total(back.filter(r => r.refund_of === g.id && took.has(`${g.id} row:${r.id}`)));
  return { gifts, lines: await GP.loadLines(query, orgId, gifts) };
}

// ── COMPARE ───────────────────────────────────────────────────────────────
const sentLinesOf = g => { const l = json(g.sent_lines); return (l && l.length ? l : [{ accountId: g.account_id, accountName: null, classId: g.class_id || null, locationId: null, cents: g.amount_cents }]).filter(x => whole(x.cents) !== 0); };
// Kept since part 2, or read back from QuickBooks: which part of the gift this line was.
const isNamed = l => l.fundId !== undefined || !!l.said;
const wasOn = (p, l) => (l.fundId !== undefined ? (p.fund_id || null) === l.fundId && (p.campaign_id || null) === (l.campaignId || null) : !!l.said && QS().describe(l.campaignId && l.campaignId === p.campaign_id ? { ...p, campaign_name: null } : p) === l.said) && !!p.revenue === !!l.revenue;
const placeKey = l => [l.accountId, l.classId || "", l.locationId || ""].join("|");
const byPlace = list => { const m = new Map(); for (const l of list) if (whole(l.cents)) m.set(placeKey(l), (m.get(placeKey(l)) || 0) + whole(l.cents)); return m; };
const names = list => [...new Set(list.map(l => l.fundName || "no fund"))];
const says = x => x.sentence.replace(/ yet\. Choose one in the mapping, then press Retry\.$/, ".").replace(/,? then press Retry\.$/, ".");
const listed = a => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

// { same, unread, reason, act: "update" | "choose" | "there", items, cents, person, off }
function compare(g, linesByGift, map) {
  const S = QS(), sent = sentLinesOf(g), sentCents = whole(g.amount_cents), back = whole(g.back_cents);
  const cents = whole(g.gift_cents) + back - whole(g.netted_cents), deposit = g.txn_type === "Deposit";
  const inKind = NON_CASH.has(String(g.type || "").trim().toLowerCase()), off = inKind ? "in_kind" : g.is_money === false ? "not_money" : !g.date ? "undated" : null;
  let bad = null;
  const items = cents > 0 ? GP.partsOf({ ...g, cents, gift_cents: whole(g.gift_cents) + back }, linesByGift).map(p => {
    const l = sent.find(x => wasOn(p, x));
    if (l) return { g: p, landing: { ok: true, accountId: l.accountId, accountName: l.accountName, classId: l.classId || null, className: l.className || null, locationId: l.locationId || null, revenue: !!l.revenue, sentence: l.accountName || l.accountId } };
    const landing = S.landingFor(p, map);
    if (!landing.ok) bad = bad || landing;
    return { g: p, landing };
  }) : [];
  const unnamed = !sent.every(isNamed), was = byPlace(sent), now = bad ? null : byPlace(items.map(x => ({ ...x.landing, cents: x.g.cents })));
  const placesDiffer = !now || was.size !== now.size || [...was.keys()].some(k => !now.has(k));
  const slack = back > 0 && cents === sentCents ? items.length : 0;   // a refund cuts the fund lines again, a cent either way
  const splitDiffers = !placesDiffer && [...was].some(([k, v]) => Math.abs(v - now.get(k)) > slack);
  const reasons = [];
  if (cents !== sentCents) reasons.push(`The amount was ${formatCents(sentCents)} when it went. QuickBooks still says ${formatCents(sentCents)}.`);
  const moved = placesDiffer && !unnamed;
  if (moved) {
    const from = names(sent), to = names(items.map(x => ({ fundName: x.g.fund_name })));
    reasons.push(sent.length === 1 && items.length === 1 && sent[0].fundId !== undefined && from[0] !== to[0] ? `It moved from ${from[0]} to ${to[0]}.`
      : items.length !== sent.length || items.length > 1 ? "How it's split between accounts changed."
      : `It went to ${listed([...new Set(sent.map(l => l.accountName || l.accountId))])}, and it belongs on ${bad ? "another account" : listed([...new Set(items.map(x => x.landing.accountName || x.landing.accountId))])} now.`);
  } else if (splitDiffers && cents === sentCents) reasons.push("How it's split between accounts changed.");
  const sentOn = g.sent_on == null ? null : String(g.sent_on).slice(0, 10);
  if (!deposit && sentOn !== null && sentOn !== g.date) reasons.push(g.date ? `The date moved from ${day(sentOn)} to ${day(g.date)}.${sentOn ? ` QuickBooks still says ${day(sentOn)}.` : ""}` : `It has no date now. QuickBooks still says ${day(sentOn)}.`);
  const person = !!g.customer_id && String(g.today_customer || "") !== String(g.customer_id) && (g.sent_donor_id ? g.sent_donor_id !== g.donor_id : !!g.today_customer || g.customer_is_anothers);   // kept no person: whose customer it is says
  if (person) reasons.push(`It's ${g.donor_name}'s now. QuickBooks has it under ${g.customer_name || "another customer"}.`);
  if (inKind) reasons.unshift("It's marked in-kind or stock now, so it doesn't belong in QuickBooks. Take it out there.");
  else if (off === "not_money") reasons.unshift("It doesn't count as a gift any more, and it's still in QuickBooks. Take it out there.");
  const base = { cents, items, person, off, bad, unread: !g.read_back_at && ((!deposit && sentOn === null) || !g.customer_id || (unnamed && placesDiffer)) };
  if (!reasons.length) return { ...base, same: true };
  const why = off && off !== "undated" ? null : deposit ? "It went inside a deposit, so change its line in QuickBooks." : g.refund_went ? "A refund of it went too, so change it in QuickBooks." : bad ? says(bad) : null;
  return { ...base, same: false, reason: [...reasons, why].filter(Boolean).join(" "), act: off || deposit || g.refund_went ? "there" : bad ? "choose" : "update" };
}

// ── READING AN ENTRY ──────────────────────────────────────────────────────
// What a receipt there says, in the words `compare` uses: { cents, date, customerId, customerName, lines, token, movedItem }.
async function read(ctx, g) {
  const S = QS(), r = await S.qboCall(ctx, "GET", `salesreceipt/${encodeURIComponent(g.qbo_id)}`);
  if (!r.ok) return { ok: false, res: r };
  const x = r.body.SalesReceipt || {}, lines = (x.Line || []).filter(l => l.DetailType === "SalesItemLineDetail");
  const ids = [...new Set(lines.map(l => String(((l.SalesItemLineDetail || {}).ItemRef || {}).value || "")).filter(Boolean))];
  const it = ids.length ? await S.qboQuery(ctx, `select * from Item where Id in (${ids.map(i => `'${S.qstr(i)}'`).join(", ")}) maxresults ${PAGE}`) : { ok: true, rows: {} };
  if (!it.ok) return { ok: false, res: it };
  const post = new Map((it.rows.Item || []).map(i => [String(i.Id), String((i.IncomeAccountRef || {}).value || "")]));
  const mine = new Map(Object.entries(ctx.map.items).filter(([k]) => k.startsWith(`${ctx.realmId}:`)).map(([k, v]) => [String(v), k.slice(ctx.realmId.length + 1)]));
  let movedItem = false;
  const out = lines.map(l => {
    const d = l.SalesItemLineDetail || {}, item = String((d.ItemRef || {}).value || ""), accountId = post.get(item) || null;
    if (accountId && mine.has(item) && mine.get(item) !== accountId) movedItem = true;
    return { lineId: l.Id, accountId, classId: String((d.ClassRef || x.ClassRef || {}).value || "") || null, className: (d.ClassRef || x.ClassRef || {}).name || null, cents: storedCents(l.Amount) };
  });
  return { ok: true, entry: x, says: { cents: storedCents(x.TotalAmt), date: x.TxnDate, customerId: String((x.CustomerRef || {}).value || ""), customerName: (x.CustomerRef || {}).name || null, locationId: String((x.DepartmentRef || {}).value || "") || null,
    lines: out, token: String(x.SyncToken), movedItem, changedAt: (x.MetaData || {}).LastUpdatedTime || null } };
}
// Does it say this? A company that keeps no classes drops them, and that is nobody's change.
function isStill(s, want) {
  const classed = s.lines.some(l => l.classId), key = l => `${l.accountId}|${classed ? l.classId || "" : ""}`;
  const sums = list => { const m = {}; for (const l of list) if (whole(l.cents)) m[key(l)] = (m[key(l)] || 0) + whole(l.cents); return JSON.stringify(Object.entries(m).sort()); };
  return s.cents === whole(want.cents) && sums(s.lines) === sums(want.lines) && (!want.date || s.date === want.date) && (!want.customerId || s.customerId === String(want.customerId))
    && (!s.locationId || !want.lines.some(l => l.locationId) || want.lines.some(l => String(l.locationId) === s.locationId));
}

const link = g => QS().txnLink(g.txn_type, g.qbo_id);
const no = (g, sentence, more = {}) => ({ ok: true, can: false, sentence, link: link(g), done: true, ...more });
const stopped = res => ({ ok: false, status: 503, sentence: ["gone", "lost"].includes(OUT.stopOf(res)) ? "QuickBooks was disconnected, or Steward began sending something else, so nothing was changed. Look at the list again." : (res.kind === "auth" && res.sentence) || (OUT.stopOf(res) === "slow" ? "QuickBooks asked Steward to slow down, so nothing was changed. Try again in a minute." : OUT.stopOf(res) === "signin" ? "QuickBooks needs signing in again. Connect it again from this card. Nothing was changed." : "QuickBooks isn't answering, so nothing was changed. Try again in a minute.") });
const SOMEBODY = at => `Somebody changed this in QuickBooks${at ? ` on ${at}` : ""}. Look at it there.`;

async function oneGift(ctx, giftId) {
  const { gifts, lines } = await load(ctx.orgId, ctx.realmId, [giftId]);
  if (gifts[0]) return { g: gifts[0], lines, c: compare(gifts[0], lines, ctx.map) };
  // Deleted here while an update of it has no answer (Stripe gave all of it back): what was kept is enough to finish that one.
  const [g] = await query(`SELECT s.id AS sync_id, s.gift_id AS id, s.qbo_id, s.txn_type, s.amount_cents, s.sent_lines, s.account_id, s.class_id, s.customer_id, s.change_try, s.synced_at, COALESCE(s.sent_customer, 'A donor') AS donor_name
      FROM gift_bookkeeping_syncs s WHERE s.org_id=? AND s.vendor=? AND s.realm_id=? AND s.gift_id=? AND s.status='synced' AND s.change_try IS NOT NULL`, [ctx.orgId, VENDOR, String(ctx.realmId), giftId]);
  return g ? { g, lines, c: { same: true }, gone: true } : null;
}
// Is this receipt on a bank deposit there? { yes } | { no } | { res }
async function onDeposit(ctx, g, entry) {
  if ((entry.LinkedTxn || []).some(t => /deposit/i.test(t.TxnType || ""))) return { yes: true };
  for (let p = 0; p < PAGES; p++) {
    const r = await QS().qboQuery(ctx, `select * from Deposit where TxnDate >= '${QS().qstr(entry.TxnDate)}' startposition ${p * PAGE + 1} maxresults ${PAGE}`);
    if (!r.ok) return { res: r };
    const list = r.rows.Deposit || [];
    if (list.some(d => (d.Line || []).some(l => (l.LinkedTxn || []).some(t => String(t.TxnId) === String(g.qbo_id) && /salesreceipt/i.test(t.TxnType || ""))))) return { yes: true };
    if (list.length < PAGE) return { no: true };
  }
  return { many: true };
}

// ── THE FIRST PRESS ───────────────────────────────────────────────────────
// Reads, and changes nothing there. `can` with both sides, or why not.
async function look(ctx, giftId) {
  const one = await oneGift(ctx, giftId);
  if (!one) return { ok: false, status: 409, sentence: "That gift isn't one Steward has in this QuickBooks company any more. Look at the list again." };
  const { g, c } = one, t = json(g.change_try);
  if (!t && c.same) return { ok: false, status: 409, sentence: "That gift says what QuickBooks says, so there is nothing to change." };
  if (!t && c.act !== "update") return no(g, c.reason, { done: c.act === "there" });
  const got = await read(ctx, g);
  if (!got.ok) return OUT.stopOf(got.res) ? stopped(got.res) : no(g, "QuickBooks doesn't have this receipt any more, or won't show it. Look for it there.");
  const s = got.says, tz = ctx.tz, at = s.changedAt ? new Date(s.changedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz }) : null;
  if (t) {
    if (isStill(s, t.after)) { await settle(ctx, g, t.keep, t.who); return { ok: true, finished: true, sentence: "QuickBooks has the change. Nothing more was sent." }; }
    if (!(isStill(s, t.before) && s.token === t.token)) return no(g, SOMEBODY(at));
    return { ok: true, can: true, again: true, token: s.token, key: t.keep.key, sides: t.sides, name: g.donor_name, link: link(g),
      sentence: `${g.donor_name}, sales receipt sent ${day(sentDay(g, tz))}. The last try didn't reach QuickBooks. Updating sends the very same change again.` };
  }
  const sent = { cents: g.amount_cents, lines: sentLinesOf(g), date: g.sent_on, customerId: g.customer_id };
  if (s.movedItem) return no(g, "The item on this receipt posts to another account in QuickBooks now. Look at it there.");
  if (!isStill(s, sent)) return no(g, SOMEBODY(at));
  if (s.locationId && !c.items.some(x => x.landing.locationId)) return no(g, "It has a location in QuickBooks that it shouldn't have now, and only QuickBooks can take that off. Change it there.");
  const books = await closed(ctx, [s.date, g.date]);
  if (books.res) return OUT.stopOf(books.res) ? stopped(books.res) : no(g, "Steward couldn't see whether the books are closed, so it won't change this. Change it in QuickBooks.");
  if (books.closed) return no(g, `The books are closed through ${day(books.closed)} in QuickBooks, so Steward won't change this. Ask your bookkeeper.`);
  const dep = await onDeposit(ctx, g, got.entry);
  if (dep.res && OUT.stopOf(dep.res)) return stopped(dep.res);
  if (!dep.no) return no(g, dep.yes ? "It's already part of a bank deposit in QuickBooks. Change it there." : "Steward couldn't tell whether it's part of a bank deposit in QuickBooks. Change it there.");
  const accounts = l => listed([...new Set(l.map(x => x.accountName || x.accountId))]), classes = l => listed([...new Set(l.map(x => x.className || x.classId).filter(Boolean))]) || "None", now = c.items.map(x => x.landing);
  const side = (label, was, will) => ({ label, was, will, changed: was !== will }), split = c.items.length > 1 || sent.lines.length > 1, on = l => l.map(x => `${x.accountName || x.accountId} ${formatCents(whole(x.cents))}`).join(", ");
  const sides = [side("Amount", formatCents(s.cents), formatCents(c.cents)),
    split ? side("Accounts", on(sent.lines), on(c.items.map(x => ({ ...x.landing, cents: x.g.cents })))) : side("Account", accounts(sent.lines), accounts(now)),
    ...([...sent.lines, ...now].some(l => l.classId) ? [side("Class", classes(sent.lines), classes(now))] : []),
    side("Date", day(s.date), day(g.date)), side("Customer", s.customerName || g.customer_name || g.donor_name, c.person ? g.donor_name : s.customerName || g.customer_name || g.donor_name)];
  return { ok: true, can: true, token: s.token, key: g.now_key, name: g.donor_name, sides, link: link(g), _: { g, c, s, entry: got.entry, sent },
    sentence: `${g.donor_name}, sales receipt sent ${day(sentDay(g, tz))}. Steward looked just now: nobody has changed it in QuickBooks.` };
}
const sentDay = (g, tz) => T.orgDayOf(g.synced_at, tz);
async function closed(ctx, days) {
  const r = await QS().qboCall(ctx, "GET", "preferences");
  if (!r.ok) return { res: r };
  const until = String((((r.body.Preferences || {}).AccountingInfoPrefs) || {}).BookCloseDate || "").slice(0, 10);
  return { closed: until && days.some(d => d <= until) ? until : null };
}

// ── THE SECOND PRESS ──────────────────────────────────────────────────────
// `ctx` holds the run's turn, so auto-sync can't be writing at the same time.
async function update(ctx, giftId, seen) {
  const S = QS(), l = await look(ctx, giftId);
  if (!l.ok || !l.can) return l;
  if (seen.token !== l.token || seen.key !== l.key) return { ok: false, status: 409, sentence: "Something changed after you opened this, so nothing was sent. Look at it again." };
  if (l.again) { const { g } = await oneGift(ctx, giftId); return send(ctx, g, json(g.change_try)); }
  const { g, c, s, entry, sent } = l._, tryKey = `${g.id}:u${l.token}`;
  let customerId = s.customerId, customerName = s.customerName;
  if (c.person) {
    const cust = await CUST.customerFor(ctx, g, tryKey);
    if (cust.ask) {
      await run("UPDATE gift_bookkeeping_syncs SET ask_customer=?::jsonb WHERE id=? AND status='synced'", [JSON.stringify({ ...cust.ask, sentence: cust.sentence }), g.sync_id]);
      return { ok: true, can: false, asks: true, sentence: cust.sentence, link: null, done: false };
    }
    if (!cust.ok) return OUT.stopOf(cust) ? stopped(cust) : { ok: false, status: 409, sentence: words(cust) };
    customerId = cust.id; customerName = g.donor_name;
  }
  const lines = [];
  for (const x of c.items) {
    const item = await S.itemFor(ctx, x.landing, tryKey);
    if (!item.ok) return OUT.stopOf(item) ? stopped(item) : { ok: false, status: 409, sentence: words(item) };
    lines.push({ ...x, itemId: item.id });
  }
  const full = S.buildSalesReceipt({ ...g, cents: c.cents }, lines[0].landing, { customerId, itemId: lines[0].itemId, depositAccountId: "0", lines });
  const body = { Id: String(g.qbo_id), SyncToken: l.token, sparse: true, TxnDate: full.TxnDate, CustomerRef: full.CustomerRef, ...(full.DepartmentRef ? { DepartmentRef: full.DepartmentRef } : {}),
    ...(/ via Steward$/.test(entry.PrivateNote || "") ? { PrivateNote: full.PrivateNote } : {}),   // somebody's own words in the memo stay
    Line: full.Line.map((x, i) => ({ ...(s.lines[i] && s.lines[i].lineId ? { Id: String(s.lines[i].lineId) } : {}), ...x })) };
  const keep = { key: g.now_key, donorId: g.donor_id, cents: c.cents, giftCents: whole(g.gift_cents) + whole(g.back_cents), lines: GP.sentLines(c.items), date: full.TxnDate, customerId, customerName };
  const t = { rid: S.requestId(ctx.orgId, ctx.realmId, "up", tryKey, body), body: JSON.stringify(body), token: l.token, keep, sides: l.sides, who: ctx.who, at: new Date().toISOString(),
    before: { cents: s.cents, lines: s.lines, date: s.date, customerId: s.customerId }, after: { cents: c.cents, lines: keep.lines, date: keep.date, customerId } };
  // Written down before it goes. One update at a time, and only of the row that was looked at.
  const [mine] = await query("UPDATE gift_bookkeeping_syncs SET change_try=?::jsonb, updated_at=NOW() WHERE id=? AND org_id=? AND status='synced' AND change_try IS NULL AND amount_cents=? AND sent_key IS NOT DISTINCT FROM ? RETURNING id", [JSON.stringify(t), g.sync_id, ctx.orgId, sent.cents, g.sent_key]);
  return mine ? send(ctx, g, t) : { ok: false, status: 409, sentence: "Somebody else is changing this one right now. Look at the list again." };
}
const words = res => QS().plainError(res).replace(/press Retry/g, "press Update QuickBooks again").replace(/ on Retry\b/g, " next time");
async function send(ctx, g, t) {
  const r = await QS().qboCall(ctx, "POST", "salesreceipt", { bodyText: t.body, params: { requestid: t.rid } });
  if (r.ok) {
    const x = r.body.SalesReceipt || {};
    if (String(x.Id) === String(g.qbo_id) && storedCents(x.TotalAmt) === t.after.cents) { await settle(ctx, g, t.keep, ctx.who); return { ok: true, updated: true, sentence: `QuickBooks has the change: ${g.donor_name}, ${formatCents(t.after.cents)}.`, link: link(g) }; }
    return { ok: true, can: false, done: true, link: link(g), sentence: "QuickBooks answered with another amount than Steward sent. Look at it there." };
  }
  if (r.unknown) return { ok: false, status: 503, sentence: CANT_TELL };
  await run("UPDATE gift_bookkeeping_syncs SET change_try=NULL, updated_at=NOW() WHERE id=? AND change_try->>'rid'=?", [g.sync_id, t.rid]);
  if (OUT.stopOf(r)) return stopped(r);
  if (QS().codeOf(r) === "5010") return no(g, SOMEBODY(null));
  return { ok: false, status: 409, sentence: words(r) };
}
const CANT_TELL = "Steward can't tell whether this change reached QuickBooks. Press Update QuickBooks, and Steward looks there first.";

// ── WHAT WENT IS NOW THIS ─────────────────────────────────────────────────
// `k`: { key, donorId, cents, giftCents, lines, date, customerId, customerName }. Refunds already put back count by line, so a
// line that was there keeps its place in the list, at nothing if it's gone.
async function settle(ctx, g, k, who) {
  const old = json(g.sent_lines) || [], rest = [...k.lines], same = (a, b) => placeKey(a) === placeKey(b) && !!a.revenue === !!b.revenue;
  const lines = g.refund_went ? [...old.map(o => { const i = rest.findIndex(n => same(n, o)); return i < 0 ? { ...o, cents: 0 } : rest.splice(i, 1)[0]; }), ...rest] : k.lines;
  const r = await run(`UPDATE gift_bookkeeping_syncs SET sent_key=?, sent_donor_id=?, amount_cents=?, gift_cents=?, sent_lines=?::jsonb, account_id=?, class_id=?, sent_on=COALESCE(?, sent_on), customer_id=COALESCE(?, customer_id), sent_customer=COALESCE(?, sent_customer),
      ask_customer=NULL, change_try=NULL, change_done_at=NOW(), change_done_by=?, change_done_by_name=?, updated_at=NOW() WHERE id=? AND org_id=? AND status='synced'`,
    [k.key, k.donorId, k.cents, k.giftCents, JSON.stringify(lines), (k.lines[0] || {}).accountId || g.account_id, (k.lines[0] || {}).classId || null, k.date, k.customerId || null, k.customerName || null, who.id, who.name, g.sync_id, ctx.orgId]);
  return (r && r.changes) || 0;
}
async function done(ctx, giftId) {
  const one = await oneGift(ctx, giftId);
  if (!one || (one.c.same && !json(one.g.change_try))) return { ok: false, status: 409, sentence: "That one isn't on the list any more." };
  const { g, c } = one;
  if (one.gone) { await settle(ctx, g, json(g.change_try).keep, ctx.who); return { ok: true, sentence: "Marked as done in QuickBooks." }; }
  if (c.off !== "in_kind" && c.off !== "not_money" && c.bad) return { ok: false, status: 409, sentence: `${says(c.bad)} Choose one first, so Steward knows where it is in QuickBooks.` };
  let customerId = null, customerName = null;
  if (c.person) {
    customerId = g.today_customer;
    if (!customerId && g.txn_type !== "Deposit") {   // a refund of it later goes to whoever has it there
      const got = await read(ctx, g);
      if (!got.ok) return OUT.stopOf(got.res) ? stopped(got.res) : { ok: false, status: 409, sentence: "QuickBooks doesn't have this receipt any more, or won't show it, so Steward can't tell whose it is there." };
      ({ customerId, customerName } = got.says);
    }
  }
  const taken = ["in_kind", "not_money"].includes(c.off);   // it was taken out there, so what went is only a memory
  await settle(ctx, g, { key: g.now_key, donorId: g.donor_id, cents: taken ? whole(g.amount_cents) : c.cents, giftCents: whole(g.gift_cents) + whole(g.back_cents), lines: taken ? sentLinesOf(g) : GP.sentLines(c.items),
    date: g.txn_type === "Deposit" ? null : g.date || "", customerId, customerName }, ctx.who);
  return { ok: true, sentence: "Marked as done in QuickBooks." };
}

// ── GIFTS SENT BEFORE STEWARD KEPT ENOUGH ─────────────────────────────────
// Their date and person are read from QuickBooks, up to `most` at a time, when somebody opens the list. Then every sent gift
// with nothing different gets its key, and isn't looked at again until it changes. Returns how many are left to read.
async function catchUp(ctx, ids, most = 500) {
  let { gifts, lines } = await load(ctx.orgId, ctx.realmId, ids);
  const need = gifts.filter(g => !json(g.change_try) && compare(g, lines, ctx.map).unread), now = need.slice(0, most), S = QS();
  for (const txn of ["SalesReceipt", "Deposit"]) {
    const mine = now.filter(g => (g.txn_type || "SalesReceipt") === txn && g.qbo_id), entries = [...new Set(mine.map(g => String(g.qbo_id)))], got = new Map();
    for (let i = 0; i < entries.length; i += BATCH) {
      const r = await S.qboQuery(ctx, `select * from ${txn} where Id in (${entries.slice(i, i + BATCH).map(x => `'${S.qstr(x)}'`).join(", ")}) maxresults ${PAGE}`);
      if (!r.ok) { if (OUT.stopOf(r)) return { ok: false, left: need.length }; break; }
      for (const x of r.rows[txn] || []) got.set(String(x.Id), x);
    }
    for (const g of mine) {
      const x = got.get(String(g.qbo_id)), sent = json(g.sent_lines) || [], used = new Set();
      const there = x ? (x.Line || []).filter(l => l.DetailType === (txn === "Deposit" ? "DepositLineDetail" : "SalesItemLineDetail")) : [];
      const named = sent.map((l, i) => {
        const like = there.filter(y => !used.has(y) && storedCents(y.Amount) === whole(l.cents) && (txn !== "Deposit" || String(((y.DepositLineDetail || {}).AccountRef || {}).value) === String(l.accountId)));
        const y = txn === "Deposit" ? (like.length === 1 ? like[0] : null) : like.includes(there[i]) ? there[i] : null;
        if (y) used.add(y);
        return y && l.fundId === undefined ? { ...l, said: y.Description || null } : l;
      });
      const who = txn === "Deposit" ? ([...used][0] ? ([...used][0].DepositLineDetail || {}).Entity : null) : x && x.CustomerRef;
      await run("UPDATE gift_bookkeeping_syncs SET sent_on=COALESCE(sent_on, ?), customer_id=COALESCE(customer_id, ?), sent_customer=COALESCE(sent_customer, ?), sent_lines=?::jsonb, read_back_at=NOW() WHERE id=? AND org_id=? AND status='synced'",
        [x ? x.TxnDate || null : null, who && who.value ? String(who.value) : null, (who && who.name) || null, JSON.stringify(named), g.sync_id, ctx.orgId]);
    }
  }
  ({ gifts, lines } = await load(ctx.orgId, ctx.realmId, ids));
  for (const g of gifts) { const c = compare(g, lines, ctx.map); if (c.same && !c.unread && !json(g.change_try))
    await run("UPDATE gift_bookkeeping_syncs SET sent_key=?, sent_donor_id=?, ask_customer=NULL WHERE id=? AND org_id=? AND status='synced' AND amount_cents=?", [g.now_key, g.donor_id, g.sync_id, ctx.orgId, g.amount_cents]); }
  return { ok: true, left: Math.max(0, need.length - now.length), read: now.length };
}

// ── ONLY ITS CAMPAIGN'S ID IS NEW (FIX-124) ───────────────────────────────
// A gift that said its campaign in words is given the ID when the campaign is renamed, merged or removed. Nobody changed the gift, so the
// line that went is told the same and stays on the account it went to: not listed as changed, never sent again. An Undo says it back.
async function campaignKnown(run, orgId, giftIds, from, to) {
  // One sent before the IDs were kept has only what the line said ("Gift to Meals"): the ID goes beside it, and comes off again.
  const was = (from && from.id) || null, id = (to && to.id) || null;
  await run(`UPDATE gift_bookkeeping_syncs s SET sent_lines = (SELECT jsonb_agg(CASE WHEN l->>'campaignId' IS DISTINCT FROM ?::text THEN l
        WHEN jsonb_exists(l, 'fundId') OR ?::text IS NOT NULL THEN l || jsonb_build_object('campaignId', ?::text) ELSE l - 'campaignId' END ORDER BY n)
      FROM jsonb_array_elements(s.sent_lines) WITH ORDINALITY AS x(l, n))
    WHERE s.org_id = ? AND s.gift_id = ANY(?::text[]) AND s.status = 'synced' AND jsonb_typeof(s.sent_lines) = 'array' AND jsonb_array_length(s.sent_lines) > 0`, [was, id, id, orgId, giftIds]);
}

require("../money/campaignByName").whenTied(campaignKnown);

module.exports = { load, compare, look, update, done, catchUp, CANT_TELL, says, campaignKnown };
