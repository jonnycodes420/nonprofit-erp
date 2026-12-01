#!/usr/bin/env node
// HONEST-6 item 4 · ATLAS LINES STILL WAITING ON AN AMOUNT THE OLD READER CUT SHORT, COUNTED BY ORG.
//
// Before MONEY-1, Atlas read "$6,345.50" as $6,345 and stored a waiting "tap to record" line on that amount. MONEY-1
// fixed the reader for new lines; the old lines still waited, and the Fundraising page showed the gift twice. HONEST-6
// sets such a line aside when it is read (server/atlas/misread.js: today's reader takes the same whole dollars plus the
// cents the old one dropped), and writes it down as set aside the next time that person changes. This lists, per org,
// the stored lines that still say "waiting" on the cut-short amount, so a reader can see what remains.
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes and has no --apply: the page already
// sets each one aside when it is read, and a person's next change writes it down.
//
//   DATABASE_URL=… node scripts/ops/honest6-misread-atlas-readonly.js
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/honest6-misread-atlas-readonly.js'
"use strict";
const path = require("path");
const { Pool } = require("pg");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

(async () => {
  const pool = new Pool({ connectionString: DB_URL, ssl: /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN READ ONLY");
    const A = await import(path.join(__dirname, "..", "..", "shared", "atlas.js"));
    const { misreadCents } = require("../../server/atlas/misread");
    const { rows } = await c.query(
      `SELECT a.org_id, a.card_id, m.cards FROM atlas_actions a JOIN voice_memos m ON m.id = a.request_id AND m.org_id = a.org_id
        WHERE a.state = 'waiting' AND a.waits = true AND a.kind IN ('gift', 'pledge') ORDER BY a.org_id`);
    const byOrg = new Map();
    for (const r of rows) {
      const cards = typeof r.cards === "string" ? JSON.parse(r.cards || "[]") : (r.cards || []);
      const card = cards.find(x => x.id === r.card_id);
      if (card && card.state === "waiting" && misreadCents(card, A.amountFromWords)) byOrg.set(r.org_id, (byOrg.get(r.org_id) || 0) + 1);
    }
    if (!byOrg.size) console.log("No Atlas line is waiting on a cut-short amount.");
    for (const [org, n] of byOrg) console.log(`${org}: ${n} waiting ${n === 1 ? "line" : "lines"} on a cut-short amount (set aside when read)`);
    await c.query("ROLLBACK");
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
