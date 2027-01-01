#!/usr/bin/env node
// FIX-318 · OPEN WORK IN THE NAME OF SOMEBODY WHO ISN'T ON THE TEAM TODAY.
//
// By organization: how many open next steps and open tasks. Read only by default. --apply puts them in nobody's name, so every
// admin sees them; nothing is deleted, and a closed step or a done task keeps its name. A second run finds nothing.
// It prints organization ids and counts only. The ids of what each person held are kept in the organization's history
// (before_fields), so it can be put back. org_creo and the demo are left out.
//
//   DATABASE_URL=… node scripts/ops/fix318-hand-back.js [--org=<org id>]
//   DATABASE_URL=… node scripts/ops/fix318-hand-back.js --apply [--org=<org id>] [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { free } = require("../../server/tasks/openWork");

const WHO = "system:fix318", WHO_NAME = "Steward (FIX-318 repair)";
// Who holds open work in an organization they are not on the team of today: removed at home, or a member no longer.
const LEFT = `SELECT x.org_id, u.id AS user_id, SUM(x.step)::int AS steps, SUM(x.task)::int AS tasks
  FROM (SELECT org_id, owner_id AS who, 1 AS step, 0 AS task FROM threads WHERE closed_at IS NULL AND owner_id IS NOT NULL
        UNION ALL SELECT org_id, assigned_to, 0, (thread_id IS NULL)::int FROM tasks WHERE done = 0 AND assigned_to IS NOT NULL) x
  JOIN users u ON u.id = x.who JOIN orgs o ON o.id = x.org_id
 WHERE x.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo' AND ($1::text IS NULL OR x.org_id = $1)
   AND (u.deactivated_at IS NOT NULL OR (u.org_id <> x.org_id AND NOT EXISTS (
     SELECT 1 FROM org_memberships m WHERE m.user_id = u.id AND m.org_id = x.org_id AND m.revoked_at IS NULL)))
 GROUP BY 1, 2 ORDER BY 1, 2`;

async function main() {
  const args = process.argv.slice(2), odd = args.filter(a => !/^--org=\S+$/.test(a) && a !== "--apply" && a !== "--i-know-this-is-prod");
  if (odd.length || args.filter(a => a.startsWith("--org=")).length > 1) {
    console.error(`REFUSED: ${odd.length ? `"${odd.join(" ")}" isn't something this script knows` : "one --org at a time"}. Use --org=<org id>, with the "=", and --apply. Nothing was read or changed.`);
    process.exit(2);
  }
  const apply = args.includes("--apply"), org = (args.find(a => a.startsWith("--org=")) || "").slice(6) || null;
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(1); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(url)}`);
    console.log(apply ? "MODE: APPLY\n" : "MODE: READ ONLY (no writes)\n");
    if (!apply) await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    await c.query("BEGIN");
    const by = new Map();
    for (const r of (await c.query(LEFT, [org])).rows) by.set(r.org_id, [...(by.get(r.org_id) || []), r]);
    const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0), all = [...by.values()].flat();
    console.log("Open work in the name of somebody who left (organization, next steps, tasks):");
    for (const [id, rows] of by) console.log(`  ${id}  ${sum(rows, "steps")}  ${sum(rows, "tasks")}`);
    if (!by.size) console.log("  none");
    console.log(`\n${sum(all, "steps")} next steps and ${sum(all, "tasks")} tasks. A next step's own line in Tasks goes with it and isn't counted again.`);
    if (apply) {
      // What each person really held is kept, by id, in the history line's before_fields, so a person can put it back.
      let freed = null;
      const run = async (sql, params) => { let n = 0; const { rows } = await c.query(sql.replace(/\?/g, () => `$${++n}`) + " RETURNING id", params); freed.push(rows.map(r => r.id)); return { changes: rows.length }; };
      console.log("\nPut in nobody's name (organization, next steps, tasks):");
      const total = { steps: 0, tasks: 0 };
      for (const [id, rows] of by) {
        const held = {}, n = { steps: 0, tasks: 0 };
        for (const r of rows) {
          freed = [];
          const done = await free(run, { orgId: id, userId: r.user_id });
          held[r.user_id] = { steps: freed[0], tasks: freed[1] };
          for (const k of ["steps", "tasks"]) { n[k] += done[k]; total[k] += done[k]; }
        }
        console.log(`  ${id}  ${n.steps}  ${n.tasks}`);
        if (!n.steps && !n.tasks) continue;
        const line = `Open work of people who left the team is in nobody's name now. Next steps: ${n.steps}. Tasks: ${n.tasks}.`;
        await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, before_fields, summary)
          VALUES ('aud_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), $1, $2, $3, 'system', 'handed back open work', 'task', $4::jsonb, $5)`, [id, WHO, WHO_NAME, JSON.stringify({ held }), line]);
      }
      if (!by.size) console.log("  none");
      console.log(`\nChanged: next steps ${total.steps}, tasks ${total.tasks}.`);
    }
    await c.query("COMMIT");
    console.log(apply ? "\nApplied." : "\nNothing was changed.");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
