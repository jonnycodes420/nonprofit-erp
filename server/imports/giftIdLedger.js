// server/imports/giftIdLedger.js · HONOR-1 item 3. A GIFT ID STEWARD HAS EVER SEEN STAYS KNOWN.
//
// The fleet (30 Nov): "the changed-amount duplicate check only covers live gifts, so after an import is undone,
// resending the same gift ID at $999 sails through with no flag. An undone import leaves no gift ID trace."
// Now every external gift ID an import writes is kept in import_gift_ids (org, source, ID, amount, date, the
// import, and whether it was undone). Undo marks the row undone and removes the gift, never the row. A later
// file with the same ID at another amount is "changed since your last import" with the original amount and the
// undo said ("This gift ID (ST-001) came in on Nov 30 at $250 and that import was undone"); the same ID at the
// same amount lands as it always did, so re-importing a file after undoing it still works.
// The check itself is server/imports/knownGifts.js; this module only reads and writes the record.
"use strict";

const SRC = "COALESCE(i.migration_source, i.shape, 'import')";

// After an import's gifts are written: one row per gift with an external ID, set-wise.
async function recordWritten(query, orgId, importId, who, source = null) {
  return (await query(`INSERT INTO import_gift_ids (id, org_id, source, external_id, amount, date, import_id, created_by, created_by_name)
      SELECT 'igi_' || SUBSTR(MD5(g.id || ':' || g.import_id), 1, 20), g.org_id, COALESCE(?, i.migration_source, i.shape, 'import'), g.external_id, g.amount, LEFT(g.date::text, 10), g.import_id, ?, ?
        FROM gifts g LEFT JOIN imports i ON i.id = g.import_id AND i.org_id = g.org_id
       WHERE g.org_id = ? AND g.import_id = ? AND g.external_id IS NOT NULL AND g.external_id <> ''
      ON CONFLICT (org_id, import_id, external_id) DO NOTHING RETURNING id`, [source, who.id, who.name || null, orgId, importId])).length;
}

// Undo, before the gifts go: every external ID the import wrote is marked undone (and kept, written now if an
// older import or another door never recorded it).
async function markUndone(query, orgId, importId, who) {
  return (await query(`INSERT INTO import_gift_ids (id, org_id, source, external_id, amount, date, import_id, undone_at, created_by, created_by_name)
      SELECT 'igi_' || SUBSTR(MD5(g.id || ':' || g.import_id), 1, 20), g.org_id, ${SRC}, g.external_id, g.amount, LEFT(g.date::text, 10), g.import_id, NOW(), ?, ?
        FROM gifts g LEFT JOIN imports i ON i.id = g.import_id AND i.org_id = g.org_id
       WHERE g.org_id = ? AND g.import_id = ? AND g.external_id IS NOT NULL AND g.external_id <> ''
      ON CONFLICT (org_id, import_id, external_id) DO UPDATE SET undone_at = COALESCE(import_gift_ids.undone_at, NOW()) RETURNING id`,
    [(who && who.id) || "system:imports/undo", (who && who.name) || null, orgId, importId])).length;
}

// The latest undone record of each ID no live gift holds: ext -> { cents, date, day, importId }.
async function undoneByExternalId(query, orgId, ids, timeZone) {
  if (!ids.length) return new Map();
  const rows = await query(`SELECT DISTINCT ON (external_id) external_id, amount::text AS amount, date, import_id,
                                   TO_CHAR(created_at AT TIME ZONE ?, 'Mon FMDD') AS day
                              FROM import_gift_ids WHERE org_id = ? AND external_id = ANY(?::text[]) AND undone_at IS NOT NULL
                             ORDER BY external_id, created_at DESC`, [timeZone || "America/New_York", orgId, ids]);
  const { storedCentsOr0 } = require("../money/money");
  return new Map(rows.map(r => [String(r.external_id), { cents: storedCentsOr0(r.amount), date: r.date, day: r.day, importId: r.import_id }]));
}

const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const undoneSentence = (ext, was, fileCents) => `This gift ID (${ext}) came in on ${was.day} at ${usd(was.cents)} and that import was undone; the file now says ${usd(fileCents)}`;

module.exports = { recordWritten, markUndone, undoneByExternalId, undoneSentence };
