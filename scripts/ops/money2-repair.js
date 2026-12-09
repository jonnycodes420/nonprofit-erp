#!/usr/bin/env node
// scripts/ops/money2-repair.js · MONEY-2. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// MONEY-2 stops new bad rows; this lists the ones already stored and, with --apply, puts the first three right.
//
//   1. Postings (item 1). A Post to the books batch whose every ledger row went (an import's undo, a delete) and was
//      never stamped undone: Finance offered Undo on nothing. MONEY-2 reads them as undone already (no row left); with
//      --apply undone_at is stamped (undone_by 'system:money2-repair'), so the screen says the day. Staging had three
//      ("1,000 gifts, $5,000", "1 gift, $50", "2 gifts, $55.55" in org_stagewalk).
//   2. Thank-you drafts (item 3). Unsent, unskipped drafts for a gift with a refund whose words name an amount that is
//      not the gift's amount after refunds. The queue restates them on screen; the stored words are what the Agent's
//      list and a copy read. With --apply Steward's own words are restated to the net with the line saying why, and
//      words a person wrote are marked "Amount changed since you wrote this" (server/donors/refundDraft.js).
//   3. Thank-you steps (item 8). Open thank-you steps a gift opened that are due before that gift's date. With
//      --apply each is due two days after the gift's date.
//   4. LISTED ONLY (item 2). Gifts written by a system door (created_by 'system:…') with no audit row, by org. The audit
//      log is append-only and is not back-filled here; the counts are for REPAIR-1.
//   5. LISTED ONLY (item 5). Open pledges from a sheet import due Dec 31 whose note does not say the file gave no date:
//      their file may have given another day. Only the file can say; listed for REPAIR-1.
// org_creo and the demo are left out of every part. Ids and counts only: no names, no amounts in words.
// It changes NOTHING without --apply. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database
// needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/money2-repair.js
//   DATABASE_URL=… node scripts/ops/money2-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const GT = require("../../shared/numbers/giftText");
const RD = require("../../server/donors/refundDraft");

const NOT_KEPT = `t.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo'`;

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  const out = { postings: 0, drafts: 0, steps: 0 };
  try {
    // 1 · emptied postings
    const post = (await pool.query(
      `SELECT t.org_id, t.id, t.gift_count, t.created_at FROM ledger_post_batches t JOIN orgs o ON o.id = t.org_id
        WHERE t.undone_at IS NULL AND ${NOT_KEPT}
          AND NOT EXISTS (SELECT 1 FROM fin_transactions f WHERE f.org_id = t.org_id AND f.post_batch_id = t.id)
        ORDER BY t.org_id, t.created_at`)).rows;
    for (const r of post) console.log(`1. posting · ${r.org_id} ${r.id}: ${r.gift_count} gift(s) posted ${new Date(r.created_at).toISOString().slice(0, 10)}, no ledger row left, not stamped undone.`);
    if (!post.length) console.log("1. postings: none emptied and unstamped.");
    out.postings = post.length;
    if (apply && post.length) {
      const u = await pool.query(`UPDATE ledger_post_batches SET undone_at = NOW(), undone_by = 'system:money2-repair', undone_by_name = 'Taken off with its gifts'
                                   WHERE id = ANY($1::text[]) AND undone_at IS NULL`, [post.map(r => r.id)]);
      console.log(`   stamped ${u.rowCount} posting(s) undone.`);
    }

    // 2 · drafts still naming the gross
    const drafts = (await pool.query(
      `SELECT t.org_id, t.id, t.gift_id, t.body, t.also_gift_ids, g.amount::float AS gross,
              ROUND((g.amount + COALESCE((SELECT SUM(rf.amount) FROM gifts rf WHERE rf.org_id = g.org_id AND rf.refund_of = g.id), 0)) * 100)::bigint AS net_c,
              (SELECT MAX(LEFT(rf.date, 10)) FROM gifts rf WHERE rf.org_id = g.org_id AND rf.refund_of = g.id) AS refunded_on
         FROM thank_you_drafts t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id JOIN orgs o ON o.id = t.org_id
        WHERE t.sent_at IS NULL AND t.skipped_at IS NULL AND ${NOT_KEPT} AND COALESCE(t.amount_note, '') = ''
          AND EXISTS (SELECT 1 FROM gifts rf WHERE rf.org_id = g.org_id AND rf.refund_of = g.id)
          AND g.refunded_in_full IS NOT TRUE
        ORDER BY t.org_id, t.created_at`)).rows;
    const stale = drafts.filter(d => GT.staleFigures(d.body, { cents: [Number(d.net_c)] }).length || !GT.restateGift(d.body, { cents: [Number(d.net_c)] }).includes(GT.usd(Number(d.net_c))));
    for (const d of stale) console.log(`2. draft · ${d.org_id} ${d.id} (gift ${d.gift_id}): names an amount other than the gift after refunds.`);
    if (!stale.length) console.log("2. drafts: none naming the amount before refunds.");
    out.drafts = stale.length;
    if (apply) for (const d of stale) {
      const giftC = Math.round(d.gross * 100), netC = Number(d.net_c);
      const next = GT.restateGift(d.body, { cents: [netC] });
      const kind = next !== d.body ? "restated" : "changed";
      await pool.query(`UPDATE thank_you_drafts SET body = $1, amount_note = $2, amount_note_kind = $3 WHERE id = $4 AND org_id = $5 AND sent_at IS NULL`,
        [kind === "restated" ? next : d.body, RD.noteWords(kind, { cents: giftC - netC, giftC, netC, day: d.refunded_on }), kind, d.id, d.org_id]);
    }

    // 3 · thank-you steps due before their gift
    const steps = (await pool.query(
      `SELECT t.org_id, t.id, LEFT(t.due_date, 10) AS due, LEFT(g.date, 10) AS gift_day
         FROM threads t JOIN gifts g ON g.id = t.opening_gift_id AND g.org_id = t.org_id JOIN orgs o ON o.id = t.org_id
        WHERE t.closed_at IS NULL AND t.next_step_type IN ('thank', 'thank_you_note') AND ${NOT_KEPT}
          AND g.date ~ '^\\d{4}-\\d{2}-\\d{2}' AND t.due_date ~ '^\\d{4}-\\d{2}-\\d{2}' AND LEFT(t.due_date, 10) < LEFT(g.date, 10)
        ORDER BY t.org_id, t.due_date`)).rows;
    for (const s of steps) console.log(`3. thank-you step · ${s.org_id} ${s.id}: due ${s.due}, before its gift (${s.gift_day}).`);
    if (!steps.length) console.log("3. thank-you steps: none due before their gift.");
    out.steps = steps.length;
    if (apply) for (const s of steps)
      await pool.query(`UPDATE threads SET due_date = TO_CHAR(LEFT($1, 10)::date + 2, 'YYYY-MM-DD') WHERE id = $2 AND org_id = $3 AND closed_at IS NULL`, [s.gift_day, s.id, s.org_id]);

    // 4 · listed only: system-door gifts with no audit row
    const unlogged = (await pool.query(
      `SELECT t.org_id, t.created_by, COUNT(*)::int AS n FROM gifts t JOIN orgs o ON o.id = t.org_id
        WHERE t.created_by LIKE 'system:%' AND ${NOT_KEPT}
          AND NOT EXISTS (SELECT 1 FROM fin_audit_log l WHERE l.org_id = t.org_id AND l.entity_id = t.id)
        GROUP BY t.org_id, t.created_by ORDER BY n DESC`)).rows;
    for (const r of unlogged) console.log(`4. no audit row · ${r.org_id} ${r.created_by}: ${r.n} gift(s); listed for REPAIR-1.`);
    if (!unlogged.length) console.log("4. system-door gifts: every one has an audit row.");

    // 5 · listed only: imported pledges due Dec 31 that may have been the file's own day
    const pledges = (await pool.query(
      `SELECT t.org_id, COUNT(*)::int AS n FROM pledges t JOIN orgs o ON o.id = t.org_id
        WHERE t.import_id IS NOT NULL AND t.status = 'open' AND SUBSTRING(t.due_date FROM 6 FOR 5) = '12-31' AND ${NOT_KEPT}
          AND COALESCE(t.notes, '') NOT ILIKE '%Your file gave no date%'
        GROUP BY t.org_id ORDER BY n DESC`)).rows;
    for (const r of pledges) console.log(`5. pledges · ${r.org_id}: ${r.n} open imported pledge(s) due Dec 31 whose file gave a date; listed for REPAIR-1.`);
    if (!pledges.length) console.log("5. imported pledges: none due Dec 31 from a file's own date.");

    console.log(`\n${apply ? "Applied" : "Dry run, nothing written"}: ${out.postings} posting(s) to stamp, ${out.drafts} draft(s) to restate or mark, ${out.steps} step(s) to re-date.${apply ? "" : " Add --apply to write parts 1 to 3."}`);
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e); process.exit(1); });
