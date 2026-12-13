#!/usr/bin/env node
// scripts/ops/honest12-thanks-repair.js · HONEST-12 item 4. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// Before HONEST-12, "Mark not thanked" on a gift whose draft a thank-you task's or step's Done had taken out of the queue
// put the draft back and left the task done and the step closed (fleet, 10 Dec: "undoing via Mark not thanked restores the
// draft but not the task"). Those drafts are recognisable: waiting again (not sent, not skipped) but still carrying the
// retired_reason the Done gave them, and the Done's write_effects not undone. This lists them, and with --apply puts them
// as Mark not thanked now leaves them: the step opens again (when no other step is open for the person) with its task,
// the draft's retired_reason clears, and the Done's effects and its Recent changes line are marked undone.
// org_creo and the demo are left out. Ids and counts only. It changes NOTHING without --apply. --apply writes through
// scripts/lib/prodGuard's writerDbUrl (a remote database needs --i-know-this-is-prod); every write is stamped
// 'system:honest12-thanks-repair'. Run it BEFORE money3-thanks-repair.js, whose part 1 now leaves these drafts alone.
//
//   DATABASE_URL=… node scripts/ops/honest12-thanks-repair.js
//   DATABASE_URL=… node scripts/ops/honest12-thanks-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");

const WHO = "system:honest12-thanks-repair";
const WHO_NAME = "Steward (HONEST-12 repair)";

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    const rows = (await pool.query(
      `SELECT DISTINCT d.org_id, d.id AS draft_id, d.donor_id, e.parent_kind, e.parent_id,
              CASE WHEN e.parent_kind = 'thread_done' THEN e.parent_id ELSE t.thread_id END AS thread_id,
              CASE WHEN e.parent_kind = 'task_done' THEN e.parent_id ELSE tt.id END AS task_id
         FROM thank_you_drafts d JOIN orgs o ON o.id = d.org_id
         JOIN write_effects e ON e.org_id = d.org_id AND e.kind = 'draft_retired' AND e.table_name = 'thank_you_drafts'
                             AND e.row_id = d.id AND e.undone_at IS NULL AND e.parent_kind IN ('task_done', 'thread_done')
         LEFT JOIN tasks t ON e.parent_kind = 'task_done' AND t.id = e.parent_id AND t.org_id = d.org_id
         LEFT JOIN tasks tt ON e.parent_kind = 'thread_done' AND tt.thread_id = e.parent_id AND tt.org_id = d.org_id AND tt.voided_at IS NULL
        WHERE d.sent_at IS NULL AND d.skipped_at IS NULL AND d.retired_reason IN ('thanked_elsewhere', 'not_needed')
          AND d.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo'
        ORDER BY d.org_id, d.id`)).rows;
    for (const r of rows) console.log(`draft back, its ${r.parent_kind === "task_done" ? "task" : "step"} still done · ${r.org_id} draft ${r.draft_id} step ${r.thread_id || "-"} task ${r.task_id || "-"}`);
    console.log(`\n${rows.length} draft(s) brought back by Mark not thanked with their task left done.${apply ? "" : " Dry run: nothing changed. --apply to write."}`);
    if (!apply || !rows.length) return;
    const c = await pool.connect();
    let reopened = 0, kept = 0;
    try {
      await c.query("BEGIN");
      for (const r of rows) {
        let open = false;
        if (r.thread_id) {
          const busy = (await c.query(`SELECT 1 FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL AND id<>$3`, [r.org_id, r.donor_id, r.thread_id])).rows.length;
          if (!busy) {
            await c.query(`UPDATE threads SET closed_at=NULL, close_kind=NULL, close_reason=NULL, closing_interaction_id=NULL WHERE id=$1 AND org_id=$2`, [r.thread_id, r.org_id]);
            open = true;
          }
        }
        if (r.task_id && (open || !r.thread_id)) {
          await c.query(`UPDATE tasks SET done=0, completed_at=NULL, completed_by_name=NULL, updated_at=NOW() WHERE id=$1 AND org_id=$2`, [r.task_id, r.org_id]);
          open = true;
        }
        await c.query(`UPDATE thank_you_drafts SET retired_reason=NULL WHERE id=$1 AND org_id=$2 AND sent_at IS NULL AND skipped_at IS NULL`, [r.draft_id, r.org_id]);
        await c.query(`UPDATE write_effects SET undone_at=NOW(), undone_by=$1, undone_by_name=$2, undo_reason='Mark not thanked (HONEST-12 repair)'
                        WHERE org_id=$3 AND parent_kind=$4 AND parent_id=$5 AND undone_at IS NULL`, [WHO, WHO_NAME, r.org_id, r.parent_kind, r.parent_id]);
        if (open) reopened++; else kept++;
      }
      await c.query("COMMIT");
      console.log(`Applied: ${reopened} task(s) or step(s) open again; ${kept} left closed because a newer step is open for the person (their draft waits).`);
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  } finally { await pool.end(); }
}

main().catch(e => { console.error(e.message); process.exit(1); });
