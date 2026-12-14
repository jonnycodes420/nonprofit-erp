#!/usr/bin/env node
// scripts/ops/money3-thanks-repair.js · MONEY-3 item 6. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// A thank-you's task and its draft now move together (server/thanks/thankPair.js). This lists the rows stored before
// that, and with --apply puts them as the rule would have left them:
//   1. A thank-you task (or Thread "Thank" step) marked done while its gift still waits for thanks and its draft still
//      waits in the queue (fleet W138). With --apply the gift is thanked on the day the task was done and the draft
//      leaves the queue (retired_reason 'thanked_elsewhere'), as the Done's "Yes, they were thanked" does.
//   2. Open drafts that still thank for a gift that was deleted (also_gift_ids naming a gift no longer on file, fleet
//      W150; staging had six in org_stagewalk). With --apply the missing ids leave also_gift_ids and the draft's line
//      says why. When the delete also closed the person's thank-you step, the draft is listed in 2b instead and, with
//      --apply, leaves the queue (retired_reason 'gift_deleted').
//   3. People marked deceased with a draft still waiting, or Automatic emails not set to Never (fleet W151). With
//      --apply the drafts leave the queue (retired_reason 'deceased') and Automatic emails are set to Never, unless a living person shares their address (the send gate reads Never by
//      address; the deceased gate already refuses every send to them). (Their
//      "Undo: they're not deceased" will not bring these back: the mark predates the rule. Listed so it is known.)
// org_creo and the demo are left out of every part. Ids and counts only: no names, no amounts in words.
// It changes NOTHING without --apply. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database
// needs --i-know-this-is-prod). Every write is stamped 'system:money3-thanks-repair'.
//
//   DATABASE_URL=… node scripts/ops/money3-thanks-repair.js
//   DATABASE_URL=… node scripts/ops/money3-thanks-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { AWAITING } = require("../../shared/numbers/thanks");

const WHO = "system:money3-thanks-repair";
const WHO_NAME = "Steward (MONEY-3 repair)";
const NOT_KEPT = a => `${a}.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo'`;
const OPEN = d => `${d}.sent_at IS NULL AND ${d}.skipped_at IS NULL`;
const THANK_STEP = th => `(${th}.next_step_type IN ('thank', 'thank_you_note') OR ${th}.next_step_label ~* '^(call to )?(say |send )?(a )?(personal )?thank')`;

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    // 1 · a done thank-you task, its gift and draft still waiting
    const done = (await pool.query(
      `SELECT DISTINCT t.org_id, t.id AS task_id, g.id AS gift_id, d.id AS draft_id, COALESCE(t.completed_at, t.updated_at) AS done_at
         FROM tasks t JOIN orgs o ON o.id = t.org_id
         LEFT JOIN threads th ON th.id = t.thread_id AND th.org_id = t.org_id
         JOIN gifts g ON g.org_id = t.org_id AND g.id = COALESCE(t.thanks_gift_id, t.source_gift_id, th.opening_gift_id)
         JOIN thank_you_drafts d ON d.org_id = t.org_id AND (d.gift_id = g.id OR g.id = ANY(COALESCE(d.also_gift_ids, ARRAY[]::text[]))) AND ${OPEN("d")}
        WHERE t.done = 1 AND t.voided_at IS NULL AND ${NOT_KEPT("t")} AND ${AWAITING("g")}
          AND d.retired_reason IS NULL   -- HONEST-12 item 4: a draft Mark not thanked brought back is hers (honest12-thanks-repair.js)
          AND (t.thanks_gift_id IS NOT NULL OR (t.source_gift_id IS NOT NULL AND t.created_by = 'system:workflow:instant_gift_thanks')
               OR (th.id IS NOT NULL AND ${THANK_STEP("th")}))
        ORDER BY t.org_id, t.id`)).rows;
    for (const r of done) console.log(`1. done task, draft waiting · ${r.org_id} task ${r.task_id} gift ${r.gift_id} draft ${r.draft_id}`);
    if (!done.length) console.log("1. done thank-you tasks with a draft still waiting: none.");

    // 2 · open drafts naming a deleted gift
    const gone = (await pool.query(
      `SELECT d.org_id, d.id, d.gift_id, d.donor_id, d.also_gift_ids,
              ARRAY(SELECT x FROM unnest(d.also_gift_ids) x WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = x AND g.org_id = d.org_id)) AS missing,
              EXISTS (SELECT 1 FROM threads th WHERE th.org_id = d.org_id AND th.donor_id = d.donor_id AND th.close_reason = 'gift_deleted' AND ${THANK_STEP("th")}
                        AND th.closed_at >= d.created_at
                        AND NOT EXISTS (SELECT 1 FROM threads o2 WHERE o2.org_id = d.org_id AND o2.donor_id = d.donor_id AND o2.closed_at IS NULL AND ${THANK_STEP("o2")})) AS step_gone
         FROM thank_you_drafts d JOIN orgs o ON o.id = d.org_id
        WHERE ${OPEN("d")} AND ${NOT_KEPT("d")} AND COALESCE(array_length(d.also_gift_ids, 1), 0) > 0
          AND EXISTS (SELECT 1 FROM unnest(d.also_gift_ids) x WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = x AND g.org_id = d.org_id))
        ORDER BY d.org_id, d.id`)).rows;
    for (const r of gone) console.log(`2${r.step_gone ? "b" : ""}. draft names a deleted gift · ${r.org_id} draft ${r.id}: ${r.missing.length} of ${r.also_gift_ids.length} day gift(s) gone${r.step_gone ? "; the thank-you step went with the gift" : ""}`);
    if (!gone.length) console.log("2. drafts naming a deleted gift: none.");

    // 3 · deceased with a draft waiting, or Automatic emails not Never
    const dead = (await pool.query(
      `SELECT dn.org_id, dn.id, (SELECT COUNT(*)::int FROM thank_you_drafts d WHERE d.org_id = dn.org_id AND d.donor_id = dn.id AND ${OPEN("d")}) AS drafts,
              (COALESCE(dn.auto_email_never, false) OR EXISTS (SELECT 1 FROM donors o WHERE o.org_id = dn.org_id AND o.id <> dn.id AND o.deleted_at IS NULL
                 AND COALESCE(o.deceased, false) = false AND NULLIF(LOWER(TRIM(dn.email)), '') IS NOT NULL AND LOWER(TRIM(o.email)) = LOWER(TRIM(dn.email)))) AS never
         FROM donors dn JOIN orgs o ON o.id = dn.org_id
        WHERE dn.deceased = true AND dn.deleted_at IS NULL AND ${NOT_KEPT("dn")}
          AND (COALESCE(dn.auto_email_never, false) = false AND NOT EXISTS (SELECT 1 FROM donors o WHERE o.org_id = dn.org_id AND o.id <> dn.id AND o.deleted_at IS NULL
                 AND COALESCE(o.deceased, false) = false AND NULLIF(LOWER(TRIM(dn.email)), '') IS NOT NULL AND LOWER(TRIM(o.email)) = LOWER(TRIM(dn.email)))
               OR EXISTS (SELECT 1 FROM thank_you_drafts d WHERE d.org_id = dn.org_id AND d.donor_id = dn.id AND ${OPEN("d")}))
        ORDER BY dn.org_id, dn.id`)).rows;
    for (const r of dead) console.log(`3. deceased · ${r.org_id} ${r.id}: ${r.drafts} draft(s) waiting${r.never ? "" : "; Automatic emails not Never"}`);
    if (!dead.length) console.log("3. deceased people with a draft waiting or Automatic emails on: none.");

    console.log(`\n${done.length} done task(s), ${gone.length} draft(s) naming a deleted gift, ${dead.length} deceased record(s).${apply ? "" : " Dry run: nothing changed. --apply to write."}`);
    if (!apply) return;

    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      for (const r of done) {
        await c.query(`UPDATE gifts SET acknowledgement_sent = true, acknowledgement_sent_at = COALESCE(acknowledgement_sent_at, $3), thanked_at = COALESCE(thanked_at, $3),
                         acknowledged_by = COALESCE(acknowledged_by, $4), acknowledged_by_name = COALESCE(acknowledged_by_name, $5) WHERE id = $1 AND org_id = $2 AND thanked_at IS NULL`,
          [r.gift_id, r.org_id, r.done_at, WHO, WHO_NAME]);
        await c.query(`UPDATE thank_you_drafts SET skipped_at = NOW(), skipped_by = $3, skipped_by_name = $4, retired_reason = 'thanked_elsewhere'
                        WHERE id = $1 AND org_id = $2 AND sent_at IS NULL AND skipped_at IS NULL`, [r.draft_id, r.org_id, WHO, WHO_NAME]);
      }
      for (const r of gone) {
        if (r.step_gone) {
          await c.query(`UPDATE thank_you_drafts SET skipped_at = NOW(), skipped_by = $3, skipped_by_name = $4, retired_reason = 'gift_deleted'
                          WHERE id = $1 AND org_id = $2 AND sent_at IS NULL AND skipped_at IS NULL`, [r.id, r.org_id, WHO, WHO_NAME]);
        } else {
          await c.query(`UPDATE thank_you_drafts SET also_gift_ids = ARRAY(SELECT x FROM unnest(also_gift_ids) x WHERE x <> ALL($3::text[])),
                           amount_note = 'Changed after a gift was removed: a gift this thanked for is no longer on file, so this no longer thanks for it.', amount_note_kind = 'restated'
                          WHERE id = $1 AND org_id = $2 AND sent_at IS NULL AND skipped_at IS NULL`, [r.id, r.org_id, r.missing]);
        }
      }
      for (const r of dead) {
        await c.query(`UPDATE thank_you_drafts SET skipped_at = NOW(), skipped_by = $3, skipped_by_name = $4, retired_reason = 'deceased'
                        WHERE org_id = $1 AND donor_id = $2 AND sent_at IS NULL AND skipped_at IS NULL`, [r.org_id, r.id, WHO, WHO_NAME]);
        if (!r.never) await c.query(`UPDATE donors SET auto_email = false, auto_email_never = true, auto_email_by = $3, auto_email_by_name = $4, auto_email_at = NOW()
                                      WHERE id = $1 AND org_id = $2`, [r.id, r.org_id, WHO, WHO_NAME]);
      }
      await c.query("COMMIT");
      console.log("Applied.");
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  } finally { await pool.end(); }
}

main().catch(e => { console.error(e.message); process.exit(1); });
