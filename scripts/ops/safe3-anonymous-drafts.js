#!/usr/bin/env node
// SAFE-3 item 3 · UNSENT THANK-YOU DRAFTS FOR ANONYMOUS GIFTS, WRITTEN BEFORE THEY SAID SO.
//
// From SAFE-3 a thank-you draft for a gift marked anonymous says it is a private thank-you
// (shared/anonymousWords.js ANON_DRAFT). Drafts written before still read like any other. This
// lists the unsent, unskipped drafts whose gift (or one of the day's gifts) is anonymous and whose
// words don't carry the sentence yet.
//
// READ ONLY: one READ ONLY session, no --apply. Prints org ids, draft ids and a count, never a name or the letter's words. It
// changes nothing. Rewriting a draft is REPAIR-1's (the person can also Skip it and the next gift
// drafts afresh). Skips org_creo and org_b72demo.
//
// Usage:
//   node scripts/ops/safe3-anonymous-drafts.js                # every org
//   node scripts/ops/safe3-anonymous-drafts.js --org=<org_id>
"use strict";
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

async function scan(client, orgId = null) {
  const { ANON_DRAFT } = await import("../../shared/anonymousWords.js");
  const { rows } = await client.query(
    `SELECT t.id, t.org_id
       FROM thank_you_drafts t
       JOIN gifts g ON g.org_id = t.org_id AND (g.id = t.gift_id OR g.id = ANY(COALESCE(t.also_gift_ids, ARRAY[]::text[])))
      WHERE t.sent_at IS NULL AND t.skipped_at IS NULL AND g.anonymous = true
        AND POSITION($1 IN COALESCE(t.body, '')) = 0
        AND NOT (t.org_id = ANY($2)) AND ($3::text IS NULL OR t.org_id = $3)
      GROUP BY t.id, t.org_id ORDER BY t.org_id, t.id`, [ANON_DRAFT, SKIP_ORGS, orgId]);
  return rows;
}

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");   // it writes nothing, and the session can't
    const rows = await scan(client, arg("org"));
    const byOrg = new Map();
    for (const r of rows) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) || []), r.id]);
    for (const [org, ids] of byOrg) console.log(`${org}: ${ids.length} unsent ${ids.length === 1 ? "draft" : "drafts"} for an anonymous gift without the private sentence: ${ids.join(", ")}`);
    console.log(`dry run: ${rows.length} ${rows.length === 1 ? "draft" : "drafts"} in ${byOrg.size} ${byOrg.size === 1 ? "org" : "orgs"}. Nothing was changed.`);
  } finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan };
