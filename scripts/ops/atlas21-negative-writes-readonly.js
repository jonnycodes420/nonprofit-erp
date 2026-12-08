#!/usr/bin/env node
// ATLAS-21 item 1 · ATLAS WRITES WITH A "NO" NEAR THEM, AND ATLAS UNDOS THAT LEFT THE RECORD, BY ID ONLY.
//
// Before ATLAS-21 an Atlas card's yes and its Not now each read the card and wrote it back on their own, so a yes in
// flight beside a Not now (or a double click) could write; a pledge was written on one click with no confirm; and
// Atlas's Undo on a pledge line marked the line "undone" and left the pledge on file. The fix stops new ones
// (server/atlas/cardToken.js, routes/atlas.js undoAction). This lists what may already be stored:
//   A · an Atlas card yes within ten minutes of a Not now / Discard / Dismiss on the same card (from the audit log);
//   B · two pledges or gifts written by one Atlas card;
//   C · an Atlas pledge or gift line marked undone whose record is still on file.
// Ids only: no names, no amounts.
//
// READ ONLY. The session is set read-only before the SELECTs; it has no --apply. Each row is a person's decision:
// remove the record from the person's profile (it goes to the trash, with its Undo) or keep it.
//
//   DATABASE_URL=… node scripts/ops/atlas21-negative-writes-readonly.js
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/atlas21-negative-writes-readonly.js'
"use strict";
const { Pool } = require("pg");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const CARD = `COALESCE(substring(request_path from '/cards/([^/]+)/'), (SELECT a.card_id FROM atlas_actions a WHERE a.org_id = l.org_id AND a.id = substring(l.request_path from '/atlas/actions/([^/]+)/')))`;
const SQL = [
  ["A · an Atlas yes within ten minutes of a no on the same card", `
    WITH ev AS (SELECT l.org_id, l.id, l.created_at, ${CARD} AS card,
                       CASE WHEN l.request_path ~ '/(no|dismiss)$' THEN 'no' ELSE 'yes' END AS k
                  FROM fin_audit_log l
                 WHERE l.status_code < 300 AND l.request_method = 'POST'
                   AND (l.request_path ~ '^/atlas/actions/[^/]+/(yes|no|dismiss)$' OR l.request_path ~ '^/voice/memos/[^/]+/cards/[^/]+/(yes|no)$'))
    SELECT DISTINCT y.org_id, y.card, y.id AS yes_audit_id, n.id AS no_audit_id
      FROM ev y JOIN ev n ON n.org_id = y.org_id AND n.card = y.card AND n.k = 'no' AND y.k = 'yes'
       AND ABS(EXTRACT(EPOCH FROM y.created_at - n.created_at)) < 600
     ORDER BY y.org_id, y.card`],
  ["B · two pledges or gifts written by one Atlas card", `
    SELECT a.org_id, a.card_id, COUNT(*)::int AS audit_rows
      FROM atlas_actions a JOIN fin_audit_log l ON l.org_id = a.org_id AND l.request_method = 'POST' AND l.status_code < 300
       AND l.request_path = '/atlas/actions/' || a.id || '/yes'
     WHERE a.kind IN ('pledge','gift') GROUP BY a.org_id, a.card_id HAVING COUNT(*) > 1 ORDER BY a.org_id`],
  ["C · an Atlas pledge or gift line marked undone whose record is still on file", `
    SELECT a.org_id, a.id AS action_id, COALESCE(c->>'pledgeId', c->>'giftId') AS record_id
      FROM atlas_actions a JOIN voice_memos m ON m.id = a.request_id AND m.org_id = a.org_id
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.cards::jsonb) = 'array' THEN m.cards::jsonb ELSE '[]'::jsonb END) c
     WHERE a.kind IN ('pledge','gift') AND a.state = 'undone' AND c->>'id' = a.card_id
       AND (EXISTS (SELECT 1 FROM pledges p WHERE p.org_id = a.org_id AND p.id = c->>'pledgeId')
         OR EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = a.org_id AND g.id = c->>'giftId'))
     ORDER BY a.org_id, a.id`],
];

(async () => {
  const ssl = /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false };
  const pool = new Pool({ connectionString: DB_URL, ssl, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    for (const [title, sql] of SQL) {
      const { rows } = await c.query(sql);
      console.log(`\n${title}: ${rows.length}`);
      for (const r of rows) console.log("  " + Object.values(r).join("  "));
    }
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
