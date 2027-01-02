// server/connections/sameGiftFile.js · CONNECT-5 item 4. A FILE ROW THAT LOOKS LIKE A GIFT ALREADY HERE IS ASKED ABOUT.
//
// A file import compared its rows with gifts other files brought in, and with nothing else: a spreadsheet of gifts that
// had come in from PayPal, or that somebody had typed, wrote every one of them a second time. Now each row is put to the
// one rule the giving sources use (sameGift.js findSameGifts), in the preview and again in the write, so the preview of
// a file, the preview of a source and a source's check decide alike. A match is a "Same gift?" question, not a gift.
//
// A gift another FILE brought in is not looked at here: an import's own rules (gift IDs, twins) decide those.
// The three file doors (routes/sheetImport.js, server/imports/combined.js, server/imports/gifts.js) all call
// matchFileRows and writeFileQuestions; nothing else writes a question with door = 'file'.
"use strict";
const { findSameGifts, sameGiftSentence } = require("./sameGift");
const { newId } = require("../shared/newId");

const PREFIX = "file:";
const ALREADY = { open: "already asked about: answer it under Connections, Statement imports", same_gift: "already here: you said it is the same gift" };

const twinOf = g => (g.twin ? { twin: g.twin.saved, place: g.twin.place, goods: g.twin.goods } : {});
// A row's lasting name: its own gift ID, or who, when, how much, and which of several equal ones.
// `mine`: the keys this same import asked about already (a big file arrives in parts), so a twin in a later part is its own row.
function keysOf(rows, mine = []) {
  const seen = new Map();
  return rows.map(r => {
    const base = r.externalId ? `${PREFIX}${String(r.externalId).slice(0, 120)}`
      : `${PREFIX}${String(r.donorId || r.donorEmail || r.donorName || "").trim().toLowerCase()}|${r.fileDay || r.occurredAt}|${r.amountCents}${r.twin ? `~${r.goods ? "goods" : r.place.toLowerCase().slice(0, 80)}` : ""}`;
    const n = (seen.has(base) ? seen.get(base) : mine.filter(k => k === base || k.startsWith(`${base}|`)).length) + 1; seen.set(base, n);
    return n === 1 ? base : `${base}|${n}`;
  });
}

// rows: [{ donorId, donorEmail, donorName, amountCents, occurredAt, externalId }]
// twin: the gift an earlier file brought in that is the same but for its fund or campaign (server/imports/giftTwins.js); place: this row's own
// -> Map of index -> { key, gift, sentence } to ask about, or { key, settled: "open" | "same_gift" } answered or asked before.
async function matchFileRows(query, orgId, rows, { day, importId = null }) {
  const out = new Map();
  if (!rows.length) return out;
  const mine = importId ? (await query("SELECT external_key FROM gift_duplicate_questions WHERE org_id=? AND import_id=?", [orgId, importId])).map(q => q.external_key) : [];
  const keys = keysOf(rows, mine);
  const before = new Map((await query("SELECT external_key, status FROM gift_duplicate_questions WHERE org_id=? AND external_key = ANY(?::text[])", [orgId, keys])).map(q => [q.external_key, q.status]));
  const ask = [];
  rows.forEach((r, i) => {
    const st = before.get(keys[i]);
    if (st === "open" || st === "same_gift") out.set(i, { key: keys[i], settled: st, reason: ALREADY[st] });
    else if (st !== "kept_both") ask.push(i);   // she said two gifts: it comes in
  });
  for (const i of ask) if (rows[i].twin) out.set(i, { key: keys[i], gift: rows[i].twin, sentence: `${sameGiftSentence(rows[i].amountCents, rows[i].twin, day).replace(/\.$/, "")}, but ${rows[i].goods ? `${rows[i].goods === "row" ? "this row" : "that one"} was given in goods or stock, not money` : `this row says ${rows[i].place || "another fund"}`}.` });
  const rest = ask.filter(i => !rows[i].twin), found = await findSameGifts(query, orgId, rest.map(i => rows[i]), { keyPrefix: PREFIX, arrived: "notFile" });
  for (const [n, gift] of found) { const i = rest[n]; out.set(i, { key: keys[i], gift, sentence: sameGiftSentence(rows[i].amountCents, gift, day) }); }
  return out;
}

// The questions, written with the import they came from. Each: { key, gift, sentence, amountCents, occurredAt, candidate }.
// FIX-124: the campaign the row names is found now and kept beside its words. Answered later, it is that campaign, whatever it is called
// by then, and when it is gone the words are looked up again (sameGiftAnswers.js).
async function writeFileQuestions(run, orgId, importId, who, list) {
  const says = x => (x.candidate.args || {}).campaign && !x.candidate.args.campaignId;
  const named = list.some(says) ? await require("../money/campaignByName").resolver(require("../../db").query, orgId) : null;
  if (named) for (const x of list) if (says(x)) x.candidate.args.campaignId = named(x.candidate.args.campaign);
  for (const x of list)
    await run(
      `INSERT INTO gift_duplicate_questions (id, org_id, source_id, door, import_id, external_key, donor_id, amount_cents, occurred_at,
                                             existing_gift_id, existing_source_id, sentence, candidate, created_by, created_by_name)
       VALUES (?,?,NULL,'file',?,?,?,?,?,?,?,?,?::jsonb,?,?) ON CONFLICT (org_id, external_key) DO NOTHING`,
      [newId("gdq"), orgId, importId, x.key, x.gift.donor_id, x.amountCents, x.occurredAt, x.gift.id, x.gift.src_id || null, x.sentence,
        JSON.stringify(x.candidate), who.id, who.name]);
  return list.length;
}

// ── THE SPREADSHEET READER'S PLAN (routes/sheetImport.js) ────────────────────────────────────────────────────────
// Called after knownGifts.js: every gift row still to be written is matched. A match leaves the plan's gifts for its
// set-aside list, with the sentence, and is kept on u.sameGift for the write. A refund of it in the file goes with it.
async function askInPlan({ query, moveAside }, { orgId, u, idOf, day }) {
  const people = new Map(u.people.map(p => [p.key, p]));
  const gifts = u.gifts.filter(g => g.kind === "gift" && !g.alreadyHere && g.date && g.cents > 0);
  const rows = gifts.map(g => ({ donorId: idOf(g.personKey), donorEmail: (people.get(g.personKey) || {}).email || null, donorName: g.who,
    amountCents: g.cents, occurredAt: String(g.date).slice(0, 10), fileDay: g.fileDay || null, externalId: g.externalId || null, ...twinOf(g) }));
  const found = await matchFileRows(query, orgId, rows, { day });
  u.sameGift = [];
  if (!found.size) return;
  const why = new Map();
  for (const [i, m] of found) {
    why.set(gifts[i], m);
    if (!m.settled) u.sameGift.push({ ...m, row: gifts[i], amountCents: gifts[i].cents, occurredAt: rows[i].occurredAt, donorEmail: rows[i].donorEmail });
  }
  moveAside(u, [...why.keys()], g => { const m = why.get(g); return m.settled ? { reason: m.reason, ...(m.settled === "open" ? { waits: true } : { here: true }) }
    : { waits: true, reason: `${m.sentence.replace(/\.$/, "")}. Steward asks before adding it`, sameGift: { giftId: m.gift.id, sentence: m.sentence } }; });
  const asked = new Map([...why.keys()].map(g => [g.rowId, g]));
  const going = (u.refunds || []).filter(r => asked.has(r.refundOf));
  if (!going.length) return;
  u.refunds = u.refunds.filter(r => !asked.has(r.refundOf));
  for (const r of going) {
    const q = u.sameGift.find(x => x.row.rowId === r.refundOf);
    if (q) (q.refunds || (q.refunds = [])).push(r);
    if (r.amountBack) continue;   // FIX-112: said on the gift's own row, which is set aside already
    const a = { sheet: r.sheet, line: r.line, who: r.who, cents: r.cents, reason: "a refund of a gift that looks like the same gift already here" };
    u.aside.push(a); if (u.rowLedger && u.rowLedger.setAside) u.rowLedger.setAside.push(a);
    if (u.counts) u.counts.aside = (u.counts.aside || 0) + 1;
  }
}

// The write: `argsOf(row)` is what recordGift would have been handed, kept on the question for "Two gifts", with the rest of what
// the row said (FIX-163, server/imports/rowFacts.js): who else to credit, the pledge it pays, a company's match, and so on.
async function writePlan({ run }, { orgId, u, importId, who, argsOf, personId, pledgeIdByRow, deposited }) {
  const list = [], credits = new Map();
  for (const c of u.softCredits || []) if (c.giftRowId && personId.get(c.personKey) && c.cents > 0) credits.set(c.giftRowId, [...(credits.get(c.giftRowId) || []), { donorId: personId.get(c.personKey), cents: c.cents, role: c.role || "other" }]);
  for (const x of u.sameGift || []) {
    const refund = { refunds: Object.fromEntries((x.refunds || []).map(r => [r.rowId, { cents: Math.abs(r.cents), on: r.date || null }])) };
    const ex = x.row.extras || {}, pledgeId = x.row.pledgeOf && pledgeIdByRow.get(x.row.pledgeOf), bought = x.row.auction && x.row.auction.fmvCents != null ? x.row.auction : null;
    const facts = { ...(credits.has(x.row.rowId) ? { softCredits: credits.get(x.row.rowId) } : {}), ...(pledgeId ? { pledgeId } : {}), ...(x.row.match ? { match: true } : {}),
      ...(deposited ? { deposited: true } : {}), ...(bought ? { auction: { item: bought.item, fmvCents: bought.fmvCents } } : {}) };
    list.push({ key: x.key, gift: x.gift, sentence: x.sentence, amountCents: x.amountCents, occurredAt: x.occurredAt,
      candidate: { donorName: x.row.who, donorEmail: x.donorEmail, args: await argsOf(x.row), ...(x.refunds ? { refund } : {}), facts,
        ...(ex.tribute ? { tribute: ex.tribute } : {}), ...(ex.anonymous ? { anonymous: true } : {}) } });
  }
  return writeFileQuestions(run, orgId, importId, who, list);
}

// ── THE COLUMN-MAPPED DOORS (server/imports/combined.js, server/imports/gifts.js) ────────────────────────────────
// `gifts` is the door's own list, changed in place: a row that looks like a gift already here leaves it, counted on the
// import's ledger as "same_gift_asked" (or "same_gift_answered" when she has said so before). -> what to ask, for writeRows.
// `look`: the preview, which has no import yet and writes no question.
async function takeOut(query, { orgId, importId, gifts, day, ledger, look = false }) {
  if (!(importId || look) || !gifts.length) return [];
  const rows = gifts.map(g => ({ donorId: g.donorId, donorEmail: null, donorName: null, amountCents: Math.round(g.amount * 100), occurredAt: g.date, externalId: g.externalId || null, ...twinOf(g) }));
  const found = await matchFileRows(query, orgId, rows, { day, importId }), asked = [], keep = [];
  gifts.forEach((g, i) => {
    const m = found.get(i);
    delete g.twin;
    if (!m) return keep.push(g);
    ledger.skipped(m.settled === "same_gift" ? "same_gift_answered" : "same_gift_asked", g.amount);
    if (!m.settled) asked.push({ ...m, row: g, amountCents: rows[i].amountCents, occurredAt: g.date });
  });
  gifts.splice(0, gifts.length, ...keep);
  if (!asked.length) return asked;
  const names = new Map((await query("SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, asked.map(x => x.row.donorId)])).map(d => [d.id, d.name]));
  return asked.map(x => ({ ...x, who: names.get(x.row.donorId) || null }));
}
const writeRows = (run, { orgId, importId, who, asked, fundOf }) => writeFileQuestions(run, orgId, importId, who, asked.map(x => ({ ...x,
  candidate: { donorName: x.who, ...(x.row._workId ? { workId: x.row._workId } : {}), ...(x.row.credit ? { credit: x.row.credit } : {}), ...(x.row.customFields ? { customFields: x.row.customFields } : {}), args: { donorId: x.row.donorId, amount: x.row.amount, campaign: x.row.campaign || "",date: x.row.date, type: x.row.type || "cash", campaign: x.row.campaign || "", notes: x.row.notes || "",
    ...(x.row.campaignId ? { campaignId: x.row.campaignId } : {}), ...(x.row.eventId ? { eventId: x.row.eventId } : {}),
    fundId: fundOf(x.row), paymentMethod: x.row.paymentMethod || undefined, importId, externalId: x.row.externalId || null, conflict: x.row.externalId ? "external" : undefined,
    history: true, post: false, source: "file_import", applyInstallment: x.row.mayPay } } })));   // mayPay: what her two boxes let it pay (pledgePays.js)

// FIX-139 · A RECENT GIFT OF A FILE IS WRITTEN AFTER THE FILE IS SAVED (server/imports/recentGifts.js), and a source or a
// donation can bring the same gift in meanwhile. Asked again as it is written, about gifts that came since the file asked
// (`since`) and nothing else: what was here then has been asked about, or answered. A question it becomes -> its sentence.
async function askAgain({ query, run }, { orgId, importId, gift, since, day, who }) {
  // The question is written, then the work row goes. A stop between the two brings the same work back: it has been asked.
  const [had] = gift._workId ? await query("SELECT sentence FROM gift_duplicate_questions WHERE org_id=? AND import_id=? AND candidate->>'workId' = ?", [orgId, importId, gift._workId]) : [];
  if (had) return had.sentence;
  const row = { donorId: gift.donorId, amountCents: Math.round(gift.amount * 100), occurredAt: String(gift.date).slice(0, 10), externalId: gift.externalId || null };
  const same = (await findSameGifts(query, orgId, [row], { keyPrefix: PREFIX, arrived: "notFile", after: since })).get(0);
  if (!same) return null;
  // Its lasting name, and the next one free: a twin in this file or another may have been asked about.
  const [base] = keysOf([row]);
  const taken = new Set((await query("SELECT external_key AS k FROM gift_duplicate_questions WHERE org_id=? AND starts_with(external_key, ?)", [orgId, base])).map(q => q.k));
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}|${n}`;
  const [p] = await query("SELECT name FROM donors WHERE id=? AND org_id=?", [gift.donorId, orgId]);
  const x = { key, gift: same, sentence: sameGiftSentence(row.amountCents, same, day), row: gift, who: p ? p.name : null, amountCents: row.amountCents, occurredAt: row.occurredAt };
  await writeRows(run, { orgId, importId, who, asked: [x], fundOf: g => g.fundId || null });
  return x.sentence;
}

// Undoing an import takes away the questions it asked that nobody has answered.
const undoQuestions = async (query, orgId, importId) =>
  (await query("DELETE FROM gift_duplicate_questions WHERE org_id=? AND import_id=? AND status='open' RETURNING id", [orgId, importId])).length;

module.exports = { matchFileRows, writeFileQuestions, askInPlan, writePlan, takeOut, writeRows, askAgain, undoQuestions, PREFIX };
