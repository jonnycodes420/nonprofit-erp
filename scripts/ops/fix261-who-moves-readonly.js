#!/usr/bin/env node
// FIX-261 · READ ONLY. For each organization: how many people Drift would stop or start listing once a refund, a gift given back in
// full and a credit row no longer count as gifts. Counts only: no names, no amounts, no writes (the session is read only).
// It leaves out nobody for a pledge, a plan or a do-not mark, so the real numbers are these or lower.
// DATABASE_URL=... node scripts/ops/fix261-who-moves-readonly.js [--org=org_x]
"use strict";
const { Pool } = require("pg");
const D = require("../../shared/numbers/drift"), T = require("../../shared/numbers/orgTime"), { GAVE } = require("../../shared/numbers/money");
const url = process.env.DATABASE_URL;
if (!url) { console.error("Set DATABASE_URL."); process.exit(1); }
const one = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
const p = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on", ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
(async () => {
  for (const o of (await p.query("SELECT id, timezone FROM orgs WHERE ($1::text IS NULL OR id=$1) ORDER BY id", [one])).rows) {
    const today = T.orgToday(o);
    const rows = (await p.query(`SELECT g.donor_id, json_agg(json_build_array(LEFT(g.date,10), g.amount::float8, ${GAVE("g")}) ORDER BY g.date) AS gs
      FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id WHERE g.org_id=$1 AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.deceased IS NOT TRUE
        AND COALESCE(d.kind,'') NOT IN ('organisation','anonymous') AND g.date ~ '^\\d{4}-\\d{2}-\\d{2}' GROUP BY g.donor_id
      HAVING bool_or(NOT ${GAVE("g")})`, [o.id])).rows;
    const n = { looked: rows.length, leave: 0, join: 0, joinSure: 0, wordsChange: 0 };
    for (const r of rows) {
      const as = f => D.assessDrift(r.gs.filter(f).map(([date, amount]) => ({ date, amount })), today), a = as(() => true), b = as(g => g[2]);
      const x = a.state === "drifting", y = b.state === "drifting";
      if (x && !y) n.leave++; else if (!x && y) { n.join++; if (b.confidence === "high") n.joinSure++; } else if (x && a.reason !== b.reason) n.wordsChange++;
    }
    if (rows.length) console.log(o.id, `people with such a row ${n.looked}, leave Drift ${n.leave}, join ${n.join} (${n.joinSure} sure), still listed with other words ${n.wordsChange}`);
  }
  await p.end();
})().catch(e => { console.error(e.message); process.exit(1); });
