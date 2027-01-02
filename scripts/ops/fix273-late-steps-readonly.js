#!/usr/bin/env node
// FIX-273 · READ ONLY. For each organization with a connected giving company: how many open "did not arrive" steps are about a gift that has
// come in since, and how many were opened while the connection couldn't be read. Counts only: no names, no amounts, no writes.
// DATABASE_URL=... node scripts/ops/fix273-late-steps-readonly.js [--org=org_x]
"use strict";
const { Pool } = require("pg");
const url = process.env.DATABASE_URL, one = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
const p = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on", ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
(async () => {
  const rows = (await p.query(`
    WITH steps AS (
      SELECT t.org_id, r.status, s.status AS conn, (r.missed_for IS NULL OR r.expected_next > r.missed_for) AS paid,
             (t.due_date = t.opened_on AND t.snoozed_until IS NULL AND t.followon_type IS NULL AND t.opening_interaction_id IS NULL AND t.draft_note IS NULL) AS untouched
        FROM threads t JOIN giving_recurring r ON r.missed_thread_id = t.id AND r.org_id = t.org_id JOIN giving_sources s ON s.id = r.source_id AND s.org_id = r.org_id
       WHERE t.closed_at IS NULL AND t.next_step_label LIKE '% did not arrive on the %' AND ($1::text IS NULL OR t.org_id = $1))
    SELECT org_id, COUNT(*)::int AS open, COUNT(*) FILTER (WHERE status='active' AND paid AND untouched)::int AS close,
           COUNT(*) FILTER (WHERE status='active' AND paid AND NOT untouched)::int AS theirs, COUNT(*) FILTER (WHERE NOT (status='active' AND paid) AND conn='error')::int AS unsure
      FROM steps GROUP BY org_id ORDER BY org_id`, [one])).rows;
  for (const r of rows) console.log(r.org_id, `open steps ${r.open}, gift came in since and will close ${r.close}, came in but somebody worked on it so it stays ${r.theirs}, connection can't be read now ${r.unsure}`);
  if (!rows.length) console.log("No open step says a connected gift did not arrive.");
  await p.end();
})().catch(e => { console.error(e.message); process.exit(1); });
