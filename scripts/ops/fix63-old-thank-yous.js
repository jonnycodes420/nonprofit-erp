#!/usr/bin/env node
// FIX-63 item 5 · THANK-YOU DRAFTS FOR GIFTS FROM BEFORE STEWARD.
//
// For each organization: how many open thank-you drafts are for a gift dated before its first day with Steward
// (shared/numbers/stewardStart.js). The app already keeps them out of the ready list; this archives them, the way Clear
// in the app does, for someone who would rather not press Clear in every organization.
//
// Dry run by default, in a READ ONLY transaction: counts only, never a name. --apply writes in one transaction through
// prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod), by `system:fix-63`, one audit row for each
// organization. No gift is marked thanked and nothing is sent. Each draft can still be restored, from Acknowledgments'
// Skipped list. Running it twice finds nothing the second time. Never run at deploy.
//
//   node scripts/ops/fix63-old-thank-yous.js [--org <id>] [--apply] [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const { stewardStartFor } = require("../../shared/numbers/stewardStart");
const { BEFORE } = require("../../shared/numbers/thankBacklog");

const ACTOR = { id: "system:fix-63", name: "Steward (old thank-you drafts)" };

async function main() {
  const apply = process.argv.includes("--apply"), at = process.argv.indexOf("--org"), only = at > 0 ? process.argv[at + 1] : null;
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: process.env.DB_SSL === "disable" || /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  const c = await pool.connect();
  const query = async (sql, args = []) => { let i = 0; return (await c.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; };
  try {
    await c.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    const orgs = await query(`SELECT DISTINCT t.org_id AS id FROM thank_you_drafts t WHERE t.sent_at IS NULL AND t.skipped_at IS NULL AND (?::text IS NULL OR t.org_id = ?) ORDER BY 1`, [only, only]);
    let n = 0;
    for (const o of orgs) {
      const since = await stewardStartFor(query, o.id);
      const ids = (await query(`SELECT t.id FROM thank_you_drafts t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
                                 WHERE t.org_id = ? AND ${BEFORE("t", "g", "d")}`, [o.id, since])).map(r => r.id);
      if (!ids.length) continue;
      console.log(`${o.id}  ${ids.length} for gifts dated before ${since}`);
      n += ids.length;
      if (!apply) continue;
      const done = (await query(`UPDATE thank_you_drafts SET skipped_at = NOW(), skipped_by = ?, skipped_by_name = ?, archived_at = NOW(), archived_by = ?, archived_by_name = ?
                                  WHERE org_id = ? AND id = ANY(?::text[]) AND sent_at IS NULL AND skipped_at IS NULL RETURNING id`, [ACTOR.id, ACTOR.name, ACTOR.id, ACTOR.name, o.id, ids])).length;
      await query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, summary, record_count, request_path) VALUES (?,?,?,?,'system','updated','thank_you_draft',?,?,?,?)`,
        ["al_" + crypto.randomBytes(10).toString("hex"), o.id, ACTOR.id, ACTOR.name, ids[0], `${done} thank-you ${done === 1 ? "draft" : "drafts"} for gifts from before Steward set aside. Nothing was sent.`, done, ACTOR.id]);
    }
    await c.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(`${n} ${n === 1 ? "draft" : "drafts"} ${apply ? "set aside" : "would be set aside"}.${apply ? "" : " Dry run: nothing was written."}`);
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  finally { c.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
