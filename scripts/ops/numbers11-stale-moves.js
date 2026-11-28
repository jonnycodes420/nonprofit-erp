#!/usr/bin/env node
// NUMBERS-11 item 2 (W-1127-Finance-01, a repeat) · WORDS WRITTEN BEFORE A DAY'S GIFTS WERE NAMED ONE BY ONE.
//
// NUMBERS-10 made NEW thank-you drafts name each gift of one person's day ("your gifts of $40 and $60"), and
// NUMBERS-11 made a next move do the same and count gifts, not days. Words already stored keep the old shape:
//
//   drafts   open thank-you drafts (not sent, not skipped) for two or more gifts whose text says
//            "gift of <the day's sum>" while no gift is that amount. --apply rewrites that phrase to
//            "gifts of $40 and $60" and nothing else in the draft.
//   five     this week's rows of Home's five (home_week_five, kept all week) whose stored move says
//            "First gift, no second yet" for a person with two or more gifts on file, or names a day's sum
//            as one gift. Listed only: the five is chosen again on Monday from the rebuilt answer.
//   answers  stored Insights answers built by the engine before NUMBERS-11. Listed only: the fingerprint
//            carries the engine, so the next read rebuilds them (no write here, none at deploy).
//
// DRY RUN BY DEFAULT, one READ ONLY session: per org, counts and ids (no names, no draft text).
//
//   DATABASE_URL=… node scripts/ops/numbers11-stale-moves.js [--org <org id>]
//   DATABASE_URL=… node scripts/ops/numbers11-stale-moves.js --org <org id> --apply [--i-know-this-is-prod]
//
// --apply rewrites that one org's drafts in one transaction with one audit row as system:numbers11-stale-moves.
// A remote database needs --i-know-this-is-prod (prodGuard's writerDbUrl): Jonathan runs it. Never org_creo;
// the demo (org_b72demo) only with --staging --staging-api=<url> whose /health says env "staging". Nothing runs
// at deploy. Nothing sends.
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const argv = process.argv.slice(2);
const flag = k => argv.includes(k);
const val = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const ORG = val("--org");
const APPLY = flag("--apply");
const NEVER = ["org_creo"];
const DEMO = "org_b72demo";
const ENGINE = "numbers11-2026-11-28";   // insightsData.js ENGINE
const ACTOR = { id: "system:numbers11-stale-moves", name: "Day-of-gifts words repair (NUMBERS-11)", kind: "system" };
function refuse(why) { console.error(`\nREFUSED: ${why}\n`); process.exit(2); }

const money = c => "$" + (Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const listWords = cents => { const w = cents.map(money); return w.length <= 1 ? (w[0] || "") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`; };

// A draft's new text, or null when it does not say the day's sum as one gift.
function rewrite(body, cents) {
  const each = (cents || []).map(Number);
  if (each.length < 2) return null;
  const sum = each.reduce((n, c) => n + c, 0);
  if (each.includes(sum)) return null;
  const said = `gift of ${money(sum)}`;
  if (!String(body || "").includes(said)) return null;
  return String(body).split(said).join(`gifts of ${listWords(each)}`);
}

const DRAFTS_SQL = `
  SELECT t.org_id, t.id, t.body,
         (SELECT array_agg(ROUND(g.amount * 100)::bigint ORDER BY g.created_at, g.id) FROM gifts g
           WHERE g.org_id = t.org_id AND (g.id = t.gift_id OR g.id = ANY(t.also_gift_ids))) AS cents
    FROM thank_you_drafts t
   WHERE t.sent_at IS NULL AND t.skipped_at IS NULL AND cardinality(COALESCE(t.also_gift_ids, '{}')) > 0
     AND ($1::text IS NULL OR t.org_id = $1)
   ORDER BY t.org_id, t.created_at`;
// Home's five this week (any user), the stored move, and the person's counted gifts (shared/numbers/giftCount.js COUNTED).
const FIVE_SQL = `
  SELECT f.org_id, f.id, f.move->>'kind' AS kind, f.move::text AS words,
         (SELECT COUNT(*)::int FROM gifts g WHERE g.org_id = f.org_id AND g.donor_id = f.donor_id AND g.amount > 0
             AND g.refunded_in_full IS NOT TRUE AND LOWER(TRIM(COALESCE(g.type,''))) NOT IN ('soft credit','soft-credit','soft_credit','matching gift credit','matched gift credit','hard credit reversal')) AS gifts,
         (SELECT array_agg(s.cents) FROM (SELECT SUM(ROUND(g.amount * 100))::bigint AS cents FROM gifts g
             WHERE g.org_id = f.org_id AND g.donor_id = f.donor_id AND g.amount > 0 AND g.refunded_in_full IS NOT TRUE
             GROUP BY g.date HAVING COUNT(*) > 1) s) AS day_sums
    FROM home_week_five f
   WHERE f.state = 'open' AND f.week_of >= (CURRENT_DATE - 6) AND ($1::text IS NULL OR f.org_id = $1)`;
const ANSWERS_SQL = `SELECT org_id, COUNT(*)::int AS n FROM stored_insights WHERE position($2 in fingerprint) = 0 AND ($1::text IS NULL OR org_id = $1) GROUP BY org_id`;

async function stagingOnly() {
  if (/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL)) return true;
  if (!flag("--staging")) return false;
  const a = argv.find(x => x.startsWith("--staging-api=")), base = a ? a.slice("--staging-api=".length).replace(/\/+$/, "") : "";
  if (!base) return false;
  const h = await fetch(base + "/health", { signal: AbortSignal.timeout(8000) }).then(r => r.json()).catch(() => null);
  return !!(h && h.env === "staging");
}

async function main() {
  const url = process.env.DATABASE_URL;
  const pool = new Pool({ connectionString: url, max: 1, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    const c = await pool.connect();
    try {
      if (!APPLY) await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
      const drafts = (await c.query(DRAFTS_SQL, [ORG || null])).rows.map(r => ({ ...r, next: rewrite(r.body, r.cents) })).filter(r => r.next);
      const five = (await c.query(FIVE_SQL, [ORG || null])).rows.filter(r =>
        (r.kind === "second_gift" && r.gifts >= 2) || (r.day_sums || []).some(s => r.words.includes(`gift of ${money(s)}`) || r.words.includes(`${money(s)} on `)));
      const answers = (await c.query(ANSWERS_SQL, [ORG || null, ENGINE])).rows;
      const count = (rows, org) => rows.filter(r => r.org_id === org).length;
      const orgs = [...new Set([...drafts, ...five].map(r => r.org_id).concat(answers.map(a => a.org_id)))].sort();
      console.log("org_id\tdrafts_to_rewrite\thome_five_stale\tanswers_before_numbers11");
      for (const o of orgs) console.log(`${o}\t${count(drafts, o)}\t${count(five, o)}\t${(answers.find(a => a.org_id === o) || { n: 0 }).n}`);
      if (ORG) {
        for (const d of drafts) console.log(`  draft ${d.id}: gifts ${(d.cents || []).map(money).join(" + ")}`);
        for (const f of five) console.log(`  home five ${f.id}: ${f.kind}, ${f.gifts} gifts on file`);
      }
      console.log(`\n${drafts.length} open ${drafts.length === 1 ? "draft says" : "drafts say"} a day's gifts as one gift; ${five.length} of this week's Home five ${five.length === 1 ? "row reads" : "rows read"} the old move (chosen again on Monday); ${answers.reduce((n, a) => n + a.n, 0)} stored Insights answers rebuild on their next read.`);
      if (!APPLY) { console.log("\nDry run: nothing was written." + (drafts.length ? " Add --org <org> --apply to rewrite those drafts." : "")); return; }
      if (!drafts.length) { console.log("\nNothing to rewrite."); return; }
      await c.query("BEGIN");
      let n = 0;
      for (const d of drafts) n += (await c.query("UPDATE thank_you_drafts SET body = $1 WHERE id = $2 AND org_id = $3 AND body = $4 AND sent_at IS NULL AND skipped_at IS NULL", [d.next, d.id, ORG, d.body])).rowCount;
      await c.query(
        `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id,
                                    changes, before_fields, after_fields, summary, record_count, request_method, request_path)
         VALUES ($1,$2,$3,$4,$5,'numbers11 day-of-gifts drafts','thank_you_draft',NULL,$6,NULL,NULL,$7,$8,'SCRIPT','scripts/ops/numbers11-stale-moves.js')`,
        ["al_" + crypto.randomBytes(10).toString("hex"), ORG, ACTOR.id, ACTOR.name, ACTOR.kind,
         JSON.stringify({ drafts: drafts.map(d => ({ id: d.id, before: d.body, after: d.next })) }),
         `Rewrote ${n} open thank-you ${n === 1 ? "draft" : "drafts"} to name each gift of the day instead of their sum.`, n]);
      await c.query("COMMIT");
      console.log(`\nRewrote ${n} ${n === 1 ? "draft" : "drafts"} in one transaction. Audit row as ${ACTOR.id}.`);
    } finally { c.release(); }
  } finally { await pool.end(); }
}

if (require.main === module) {
  if (!process.env.DATABASE_URL) refuse("set DATABASE_URL first.");
  if (ORG && NEVER.includes(ORG)) refuse(`${ORG} is never written by this script.`);
  if (APPLY && !ORG) refuse("--apply acts on one org: name it with --org.");
  if (APPLY) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  (async () => {
    if (APPLY && ORG === DEMO && !(await stagingOnly())) refuse(`${DEMO} is written only on staging: add --staging --staging-api=<url> (its /health must say env "staging").`);
    await main();
  })().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
}
module.exports = { rewrite };
