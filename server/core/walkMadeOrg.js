// server/core/walkMadeOrg.js · FIX-84 item 12. THE STAGING WALK REMOVES THE ORG IT MADE, AND NOTHING ELSE, AND NEVER OFF STAGING.
//
// Called from the walk's clean-up (server/onboard/walkNewOrg.js cleanupMade), after the org is archived. Core, because it
// reads the orgs table and the walk's own run row (staging_walk_orders), and empties every table that holds an org's rows.
"use strict";
const { sql } = require("../db/sql");   // REDTEAM-2: a table name read from the catalog goes in as sql.ident, never as text

// Refused unless every one holds: this process is staging (STEWARD_ENV, server/shared/stagingEnv.js); the org is this walk
// run's own made org (staging_walk_orders.made_org_id, read again here by the run's id, never taken from a caller); it is
// marked internal_test and archived, and is not the walk's own org. Then every row of it goes in ONE transaction, in passes
// (a table another still points into waits for the next pass); the audit log stays (append-only, FIX-12). If the org row
// still cannot go, the whole delete rolls back and the org stays archived as before: nothing is half removed.
const KEEP_TABLES = new Set(["fin_audit_log", "sample_data_audit", "orgs"]);
async function removeMadeOrg(row, { env = process.env, db = require("../../db") } = {}) {
  if (!require("../shared/stagingEnv").isStaging(env)) return { removed: false, refused: "not staging" };
  const [own] = row && row.id ? await db.query(`SELECT org_id, made_org_id FROM staging_walk_orders WHERE id = ?`, [row.id]) : [];
  const orgId = own && own.made_org_id;
  if (!orgId || orgId === own.org_id) return { removed: false, refused: "not this run's made org" };
  const [o] = await db.query(`SELECT id, org_kind, archived_at FROM orgs WHERE id = ?`, [orgId]);
  if (!o) return { removed: true, already: true };
  if (o.org_kind !== "internal_test" || !o.archived_at) return { removed: false, refused: "not an archived test org" };
  try {
    const rows = await db.withTransaction(async client => {
      const tables = (await client.query(`SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
        WHERE c.column_name = 'org_id' AND c.table_schema = 'public' AND t.table_type = 'BASE TABLE'`)).rows.map(r => r.table_name).filter(t => !KEEP_TABLES.has(t));
      let n = 0, left = tables;
      for (let pass = 0; pass < 8 && left.length; pass++) {
        const next = [];
        for (const t of left) {
          await client.query("SAVEPOINT walk_rm");
          try { n += (await db.runTx(client, sql`DELETE FROM ${sql.ident(t)} WHERE org_id = ${orgId}`)).changes; await client.query("RELEASE SAVEPOINT walk_rm"); }
          catch { await client.query("ROLLBACK TO SAVEPOINT walk_rm"); next.push(t); }
        }
        if (next.length === left.length) break;
        left = next;
      }
      await client.query(`DELETE FROM orgs WHERE id = $1 AND org_kind = 'internal_test'`, [orgId]);
      return n;
    });
    return { removed: true, rows };
  } catch (e) { return { removed: false, refused: `kept archived: ${String(e.message).slice(0, 120)}` }; }
}

module.exports = { removeMadeOrg, KEEP_TABLES };
