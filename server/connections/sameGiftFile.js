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

// A row's lasting name: its own gift ID, or who, when, how much, and which of several equal ones.
function keysOf(rows) {
  const seen = new Map();
  return rows.map(r => {
    const base = r.externalId ? `${PREFIX}${String(r.externalId).slice(0, 120)}`
      : `${PREFIX}${String(r.donorId || r.donorEmail || r.donorName || "").trim().toLowerCase()}|${r.occurredAt}|${r.amountCents}`;
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    return n === 1 ? base : `${base}|${n}`;
  });
}

// rows: [{ donorId, donorEmail, donorName, amountCents, occurredAt, externalId }]
// -> Map of index -> { key, gift, sentence } to ask about, or { key, settled: "open" | "same_gift" } answered or asked before.
async function matchFileRows(query, orgId, rows, { day }) {
  const out = new Map();
  if (!rows.length) return out;
  const keys = keysOf(rows);
  const before = new Map((await query("SELECT external_key, status FROM gift_duplicate_questions WHERE org_id=? AND external_key = ANY(?::text[])", [orgId, keys])).map(q => [q.external_key, q.status]));
  const ask = [];
  rows.forEach((r, i) => {
    const st = before.get(keys[i]);
    if (st === "open" || st === "same_gift") out.set(i, { key: keys[i], settled: st, reason: ALREADY[st] });
    else if (st !== "kept_both") ask.push(i);   // she said two gifts: it comes in
  });
  const found = await findSameGifts(query, orgId, ask.map(i => rows[i]), { keyPrefix: PREFIX, arrived: "notFile" });
  for (const [n, gift] of found) { const i = ask[n]; out.set(i, { key: keys[i], gift, sentence: sameGiftSentence(rows[i].amountCents, gift, day) }); }
  return out;
}

// The questions, written with the import they came from. Each: { key, gift, sentence, amountCents, occurredAt, candidate }.
async function writeFileQuestions(run, orgId, importId, who, list) {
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
async function askInPlan({ query }, { orgId, u, idOf, day }) {
  const people = new Map(u.people.map(p => [p.key, p]));
  const gifts = u.gifts.filter(g => g.kind === "gift" && !g.alreadyHere && g.date && g.cents > 0);
  const rows = gifts.map(g => ({ donorId: idOf(g.personKey), donorEmail: (people.get(g.personKey) || {}).email || null, donorName: g.who,
    amountCents: g.cents, occurredAt: String(g.date).slice(0, 10), externalId: g.externalId || null }));
  const found = await matchFileRows(query, orgId, rows, { day });
  u.sameGift = [];
  if (!found.size) return;
  const why = new Map();
  for (const [i, m] of found) {
    why.set(gifts[i], m);
    if (!m.settled) u.sameGift.push({ ...m, row: gifts[i], amountCents: gifts[i].cents, occurredAt: rows[i].occurredAt, donorEmail: rows[i].donorEmail });
  }
  require("../imports/knownGifts").moveAside(u, [...why.keys()], g => { const m = why.get(g); return m.settled ? { reason: m.reason }
    : { reason: `${m.sentence.replace(/\.$/, "")}. Steward asks before adding it`, sameGift: { giftId: m.gift.id, sentence: m.sentence } }; });
  const asked = new Map([...why.keys()].map(g => [g.rowId, g]));
  const going = (u.refunds || []).filter(r => asked.has(r.refundOf));
  if (!going.length) return;
  u.refunds = u.refunds.filter(r => !asked.has(r.refundOf));
  for (const r of going) {
    const q = u.sameGift.find(x => x.row.rowId === r.refundOf);
    if (q) (q.refunds || (q.refunds = [])).push(r);
    const a = { sheet: r.sheet, line: r.line, who: r.who, cents: r.cents, reason: "a refund of a gift that looks like the same gift already here" };
    u.aside.push(a); if (u.rowLedger && u.rowLedger.setAside) u.rowLedger.setAside.push(a);
    if (u.counts) u.counts.aside = (u.counts.aside || 0) + 1;
  }
}

// The write: `argsOf(row)` is what recordGift would have been handed, kept on the question for "Two gifts".
async function writePlan({ run }, { orgId, u, importId, who, argsOf }) {
  const list = [];
  for (const x of u.sameGift || []) {
    const refund = { refunds: Object.fromEntries((x.refunds || []).map(r => [r.rowId, { cents: Math.abs(r.cents), on: r.date || null }])) };
    const ex = x.row.extras || {};
    list.push({ key: x.key, gift: x.gift, sentence: x.sentence, amountCents: x.amountCents, occurredAt: x.occurredAt,
      candidate: { donorName: x.row.who, donorEmail: x.donorEmail, args: await argsOf(x.row), ...(x.refunds ? { refund } : {}),
        ...(ex.tribute ? { tribute: ex.tribute } : {}), ...(ex.anonymous ? { anonymous: true } : {}) } });
  }
  return writeFileQuestions(run, orgId, importId, who, list);
}

// Undoing an import takes away the questions it asked that nobody has answered.
const undoQuestions = async (query, orgId, importId) =>
  (await query("DELETE FROM gift_duplicate_questions WHERE org_id=? AND import_id=? AND status='open' RETURNING id", [orgId, importId])).length;

module.exports = { matchFileRows, writeFileQuestions, askInPlan, writePlan, undoQuestions, PREFIX };
