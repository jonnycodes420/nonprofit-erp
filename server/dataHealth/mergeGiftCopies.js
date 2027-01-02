// server/dataHealth/mergeGiftCopies.js · FIX-249. A GIFT THAT WASN'T ON FILE WHEN ITS MERGE WAS UNDONE.
//
// A gift deleted, or marked Not a gift, while two people were one is kept as a copy for its own Undo, and the copy names the person
// who was kept. The merge's Undo puts back the rows it moved, but this one is on no table then. Put back later it would land on the
// wrong person. So the merge's Undo corrects the copies too, by the same lists (donor_merges.moved and set_aside):
//   the gift, and every row about it, go back to the person the merge took away; so do who it honours, and who matched it
//   a credit the merge moved goes back to the person it was for, whoever gave the gift
//   a credit the merge set aside joins the copy, and is sized to the gift when that comes back (`resize`)
// One merge at a time, newest first, so a chain of them walks back a step at a time. Runs inside the Undo, with the people held.
"use strict";
const PARTS = require("../donors/mergeParts"), { queryTx, runTx } = require("../db/query");
const CREDITS = "gift_soft_credits", DAYS = require("../effects/writeEffects").UNDO_DAYS;

// -> { gifts, asideGifts, fix(gift, about, credits) -> { changed, resize } }: one copy, changed in place.
function corrector(m) {
  const on = (table, column) => new Set((m.moved || []).filter(x => x.table === table && x.column === column).flatMap(x => x.ids || []));
  const gifts = on("gifts", "donor_id"), credited = on(CREDITS, "donor_id"), others = ["tribute_donor_id", "match_employer_id"].map(c => [c, on("gifts", c)]);
  const aside = (m.set_aside || []).filter(s => s.table === CREDITS && s.row && s.row.gift_id).map(s => s.row);
  const fix = (gift, about, credits) => {
    let changed = false, resize = false;
    const back = (row, column) => { if (row[column] === m.kept_id) { row[column] = m.merged_id; changed = true; } };
    if (gifts.has(gift.id)) for (const r of [gift, ...about]) back(r, "donor_id");
    for (const [c, ids] of others) if (ids.has(gift.id)) back(gift, c);
    for (const r of credits) if (credited.has(r.id)) back(r, "donor_id");
    for (const r of aside) if (r.gift_id === gift.id && !credits.some(c => c.id === r.id)) { credits.push({ ...r }); changed = resize = true; }
    return { changed, resize };
  };
  return { gifts: [...gifts], asideGifts: aside.map(r => r.gift_id), fix };
}

async function copiesBack(client, orgId, m) {
  const c = corrector(m), ctx = { orgId, keptId: m.kept_id, mergedId: m.merged_id, ...c };
  const rows = await queryTx(client, `SELECT id, after FROM write_effects WHERE org_id = ? AND parent_kind = 'gift_delete' AND kind = 'write' AND undone_at IS NULL AND undo IS NOT NULL
      AND created_at > NOW() - INTERVAL '${DAYS} days' AND (strpos(after::text, ?) > 0 OR parent_id = ANY(?::text[])) ORDER BY id FOR UPDATE`, [orgId, m.kept_id, c.asideGifts]);
  for (const r of rows) {
    const s = r.after;
    if (!s || !s.gift) continue;
    const cascade = s.cascade || (s.cascade = []), had = cascade.find(x => x.table === CREDITS), credits = had || { table: CREDITS, rows: [] };
    const did = c.fix(s.gift, [...(s.ledger || []), ...(s.timeline || []), ...cascade.filter(x => x !== credits).flatMap(x => x.rows)], credits.rows);
    if (!did.changed) continue;
    if (!had && credits.rows.length) cascade.push(credits);
    if (did.resize) s.resize = true;
    await runTx(client, "UPDATE write_effects SET after = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(s), r.id, orgId]);
  }
  const lines = await PARTS.copiesBack(client, ctx);   // Not a gift, and Partly a gift: the rows are the review's own
  if (lines.length) await PARTS.linesBack(client, { orgId, keptId: m.kept_id, mergedId: m.merged_id, lines });
  if (c.gifts.length) await runTx(client, "UPDATE write_effects SET donor_id = ? WHERE org_id = ? AND donor_id = ? AND parent_kind IN ('gift_delete','review_row') AND parent_id = ANY(?::text[])", [m.merged_id, orgId, m.kept_id, c.gifts]);
}

module.exports = { copiesBack };
