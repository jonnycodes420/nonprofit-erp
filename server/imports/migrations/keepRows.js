// server/imports/migrations/keepRows.js · MIGRATE-1. EVERY MONEY ROW OF THE FILE, KEPT AS THE FILE SAID IT.
//
// Called once by the spreadsheet import (routes/sheetImport.js writePlan), inside its transaction, with the reader's
// plan. One import_file_rows row per amount in the file: what it became, or why it did not become a gift. The
// verification sheet (sheet.js) reads only these for "your export file", so Steward never marks its own homework.
//
//   kind    gift | refund | installment   money the file gives someone (gift_id when Steward holds it)
//           aside                         money the importer set aside; `reason` is footing.js's key
//           pledge | soft                 in the file, and not money received
//   reason  "here" on a money row: Steward already had this gift, so this row wrote nothing
//
// FIX-83: was_* is the gift as Steward wrote it, read back from the gift here, in the import's transaction: what the signed
// sheet compares, whatever is edited afterwards.
//
// A name is kept only for a row with no person in Steward: otherwise the person's record is the name, so erasing or
// merging them reaches the sheet too.
"use strict";
const crypto = require("crypto");
const { reasonKey } = require("../footing");
const { lineKey } = require("../../../shared/importRowKind.js");
const { giftsForRows, GIFT_AS_WRITTEN } = require("../../../shared/numbers/migrationLedger");

const BATCH = 2000;
// A donor the old system gave no number: one key per person in the file, never their name or address in the clear.
const keyOf = (f, personKey) => (f && f.oldId ? `id:${String(f.oldId).toLowerCase()}` : personKey ? `p:${crypto.createHash("sha256").update(String(personKey)).digest("hex").slice(0, 16)}` : null);

// The plan's rows as ledger rows. Pure.
function fileRows({ u, personId, giftIdByRow, dupLines, hereIds = new Map() }) {
  const facts = u.rowFacts instanceof Map ? u.rowFacts : new Map();
  const out = [];
  const add = (x, o) => {
    const f = facts.get(`${x.sheet}:${x.line}`) || {};
    const pk = x.personKey || f.personKey || null, donorId = (pk && personId.get(pk)) || null;
    const oldKey = keyOf(f, pk);
    out.push({ sheet: x.sheet || null, line: x.line || null, kind: o.kind, reason: o.reason || null, words: o.words || null, giftId: o.giftId || null,
      donorId, who: donorId ? null : (x.who || null), oldKey, oldId: f.oldId || null, date: x.date || f.date || null,
      cents: o.cents, fund: x.fund || f.fund || null, campaign: x.campaign || f.campaign || null });
  };
  for (const g of u.gifts) {
    const here = !!g.alreadyHere || (dupLines.has(lineKey(g)) && !giftIdByRow.has(g.rowId));
    add(g, { kind: g.kind === "refund" || g.kind === "installment" ? g.kind : "gift", cents: g.cents, reason: here ? "here" : null,
      giftId: giftIdByRow.get(g.rowId) || hereIds.get(g) || null });
  }
  for (const x of u.giftUpdates || []) if (!x.day) add({ sheet: x.sheet, line: x.line, date: x.after.date }, { kind: "gift", cents: x.after.cents, reason: "here", giftId: x.giftId });
  for (const p of u.pledges) add(p, { kind: "pledge", cents: p.pledgeCents });
  for (const c of u.softCredits || []) if (c.cents) add({ ...c, personKey: c.personKey || c.toKey || null, who: c.who || c.name || null }, { kind: "soft", cents: c.cents });
  for (const a of u.aside) {
    if (!a.cents) continue;
    const reason = reasonKey(a.reason);
    if (a.splitTotal || reason === "total") continue;   // a total of rows already here, never money of its own
    add(a, { kind: a.softUnplaced ? "soft" : "aside", cents: a.cents, reason, words: a.reason });
  }
  return out;
}

// The gift each "already here" row is: by the file row's own key, else the old system's gift ID, else the person, day and amount.
async function heldGifts(query, orgId, { u, personId, giftIdByRow, dupLines }) {
  const mine = u.gifts.filter(g => !giftIdByRow.has(g.rowId) && (g.alreadyHere || dupLines.has(lineKey(g))));
  const out = new Map();
  if (!mine.length) return out;
  const donors = [...new Set(mine.map(g => personId.get(g.personKey)).filter(Boolean))];
  const rows = await giftsForRows(query, orgId, { keys: mine.map(g => "sheet:" + g.rowId), refs: mine.map(g => g.externalId).filter(Boolean).map(String), donors });
  const byKey = new Map(), byExt = new Map(), byFacts = new Map();
  for (const r of rows) {
    if (r.key) byKey.set(r.key, r.id);
    if (r.external_id) byExt.set(String(r.external_id), r.id);
    const k = `${r.donor_id}|${r.day || ""}|${r.cents}`; byFacts.set(k, [...(byFacts.get(k) || []), r.id]);
  }
  const used = new Set();
  for (const g of mine) {
    const same = (byFacts.get(`${personId.get(g.personKey)}|${g.date || ""}|${g.cents}`) || []).filter(id => !used.has(id));
    const id = g.savedId || byKey.get("sheet:" + g.rowId) || (g.externalId && byExt.get(String(g.externalId))) || same[0] || null;
    if (id) { used.add(id); out.set(g, id); }
  }
  return out;
}

async function keepFileRows({ query, run }, { orgId, importId, u, personId, giftIdByRow, dupLines }) {
  const hereIds = await heldGifts(query, orgId, { u, personId, giftIdByRow, dupLines });
  const rows = fileRows({ u, personId, giftIdByRow, dupLines, hereIds });
  await run("DELETE FROM import_file_rows WHERE import_id = ? AND org_id = ?", [importId, orgId]);
  for (let k = 0; k < rows.length; k += BATCH) {
    const b = rows.slice(k, k + BATCH), col = f => b.map(f);
    await run(`INSERT INTO import_file_rows (org_id, import_id, n, sheet, line, kind, reason, words, gift_id, donor_id, who, old_key, old_id, date, cents, fund, campaign, was_cents, was_day, was_fund, was_money)
      SELECT ?, ?, v.*, ${GIFT_AS_WRITTEN.cols} FROM unnest(?::int[], ?::text[], ?::int[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::bigint[], ?::text[], ?::text[])
        AS v(n, sheet, line, kind, reason, words, gift_id, donor_id, who, old_key, old_id, date, cents, fund, campaign) ${GIFT_AS_WRITTEN.join}`,
      [orgId, importId, b.map((_, i) => k + i + 1), col(r => r.sheet), col(r => r.line), col(r => r.kind), col(r => r.reason), col(r => r.words), col(r => r.giftId),
        col(r => r.donorId), col(r => r.who), col(r => r.oldKey), col(r => r.oldId), col(r => r.date), col(r => r.cents), col(r => r.fund), col(r => r.campaign), orgId]);
  }
  return rows.length;
}

// What the browser says about the file it opened: each file's name, size and SHA-256, worked out there because the server
// is sent the cells and never the file. Anything that is not a hash is dropped, and the sheet then says it was not kept.
function cleanFiles(v) {
  return (Array.isArray(v) ? v : []).slice(0, 20).map(f => ({ name: String((f && f.name) || "").slice(0, 200), bytes: Number.isSafeInteger(f && f.bytes) && f.bytes >= 0 ? f.bytes : null, sha256: String((f && f.sha256) || "").toLowerCase() }))
    .filter(f => f.name && /^[0-9a-f]{64}$/.test(f.sha256));
}

module.exports = { keepFileRows, fileRows, cleanFiles };
