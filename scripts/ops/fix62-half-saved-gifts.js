#!/usr/bin/env node
// scripts/ops/fix62-half-saved-gifts.js · FIX-62. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// From 8 Dec 2026 (c0fed0d5e) two changes to one person at the same moment could deadlock while Steward added up
// their giving. The gift was already saved, the person saw an error, and what recordGift writes next was skipped: the
// gift's ledger row, its line on the timeline, and the pledge payment it would have matched. FIX-62 stops new ones.
//
// This lists gifts since then that a person or a giving page recorded (not an import, a refund or sample data) and that have
// NEITHER a ledger row NOR a timeline line. With --apply each gets both, as recordGift writes them: the ledger row by
// server/finance/ledgerPost.js (not when the org posts through its own accounting system), then the line.
//   LISTED ONLY: an open pledge payment of the same amount for the same person. A person says whether it was that one.
// Ids and counts only: no names. org_creo and the demo are left out. It changes NOTHING without --apply; --apply writes
// through scripts/lib/prodGuard's writerDbUrl (a remote database needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/fix62-half-saved-gifts.js
//   DATABASE_URL=… node scripts/ops/fix62-half-saved-gifts.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { newId } = require("../../server/shared/newId");
const { defaultFundId } = require("../../shared/numbers/defaultFund");

const SINCE = "2026-12-08T17:43:00Z";   // the lock's own commit
const ACTOR = { id: "system:fix62-half-saved-gifts", name: "FIX-62 repair" };
const pg = sql => { let n = 0; return sql.replace(/\?/g, () => `$${++n}`); };   // the app's "?" placeholders

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    const rows = (await pool.query(
      `SELECT g.org_id, g.id, g.donor_id, g.amount, LEFT(g.date, 10) AS date, g.fund_id, d.name AS donor_name,
              o.ledger_posting_enabled IS DISTINCT FROM FALSE AS posts,
              (SELECT i.id FROM pledge_installments i JOIN pledges p ON p.id = i.pledge_id AND p.org_id = i.org_id
                WHERE i.org_id = g.org_id AND p.donor_id = g.donor_id AND i.paid_gift_id IS NULL AND p.status = 'open'
                  AND ROUND(i.amount::numeric * 100) = ROUND(g.amount::numeric * 100) ORDER BY i.due_date, i.seq LIMIT 1) AS payment
         FROM gifts g JOIN orgs o ON o.id = g.org_id JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
        WHERE g.created_at >= $1 AND g.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo'
          AND g.amount > 0 AND COALESCE(g.date, '') <> '' AND g.import_id IS NULL AND g.external_id IS NULL AND g.refund_of IS NULL AND g.is_sample IS NOT TRUE
          AND NOT EXISTS (SELECT 1 FROM fin_transactions f WHERE f.org_id = g.org_id AND f.gift_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = g.org_id AND i.gift_id = g.id)
        ORDER BY g.org_id, g.created_at`, [SINCE])).rows;
    for (const r of rows) {
      console.log(`half-saved gift · ${r.org_id} ${r.id}: no ledger row, no timeline line` +
        (r.posts ? "" : " (this org does not post here)") +
        (r.payment ? `; open pledge payment ${r.payment} is the same amount, look at it` : ""));
    }
    if (apply) for (const r of rows) await repair(pool, r);
    console.log(`${rows.length} gift(s). ${apply ? "Applied." : "Dry run: nothing changed."}`);
  } finally { await pool.end(); }
}

// Both rows or neither.
async function repair(pool, r) {
  const c = await pool.connect();
  const q = async (sql, args) => (await c.query(pg(sql), args)).rows;
  try {
    await c.query("BEGIN");
    if (r.posts) {
      const fundId = r.fund_id || await defaultFundId(q, r.org_id);
      const [acct] = await q(`SELECT id FROM accounts WHERE org_id = ? AND code = '4010' LIMIT 1`, [r.org_id]);
      if (!fundId || !acct) throw new Error("no fund or no contributions account, so nothing was written");
      await require("../../server/finance/ledgerPost").postGiftRow(q, {
        orgId: r.org_id, giftId: r.id, date: r.date, amount: r.amount, fundId, donorId: r.donor_id, donorName: r.donor_name,
        accountId: acct.id, source: "gift", actorId: ACTOR.id, actorName: ACTOR.name });
    }
    await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,gift_id) VALUES (?,?,?,'gift','',?,?,?,?)`,
      [newId("int"), r.org_id, r.donor_id, r.date, ACTOR.id, ACTOR.name, r.id]);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    console.log(`   ${r.id}: ${e.message}`);
  } finally { c.release(); }
}

main().catch(e => { console.error(e.message); process.exit(1); });
