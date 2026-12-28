// scripts/ops/fix180-count-readonly.js · FIX-180. HOW MANY GIFTS, AND PAPERS, CALLED AN IRA'S, A FUND'S OR A WORKPLACE PROGRAM'S
// GIFT TAX-DEDUCTIBLE. Run before Ship; afterwards the paper count is an upper limit (a corrected statement counts too).
//
// READ ONLY: one read-only transaction, rolled back. It prints organization ids and numbers: no names, emails, gift ids or notes.
// The kinds are shared/numbers/deductibleElsewhere.js's, plus "unclear": words that may mean one, which still count as deductible.
//
//   DATABASE_URL=… node scripts/ops/fix180-count-readonly.js
"use strict";
const { Pool } = require("pg");
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is required."); process.exit(2); }
const pool = new Pool({ connectionString: url, max: 1, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });

const plain = x => `regexp_replace(replace(lower(coalesce(${x}, '')), '.', ''), '[_\\s-]+', ' ', 'g')`;
const IRA = "(\\m(qcd|ira|rmd)s?\\M|\\mqualified charitable dist|\\mretirement dist|\\mindividual retirement\\M)", DAF = "(\\m(dafs?|dafpay)\\M|\\mdonor advis(ed|or)\\M)";
const METHOD = plain("g.payment_method"), FILED = plain("substring(g.notes from '(?:^|\\. |\\n)Method in your file: (.+?)(?:\\. |\\n|$)')");
// its own id, and any more it is known by since somebody answered "Same gift"
const KEYS = `(to_json(coalesce(g.external_id, ''))::text || coalesce(g.also_external_ids::text, ''))`;
const KIND = `CASE WHEN ${KEYS} ~ '"(file:)?benevity:' THEN 'work' WHEN ${KEYS} ~ '"(file:)?grant:' THEN 'daf'
  WHEN lower(trim(g.type)) = 'daf' THEN 'daf' WHEN lower(trim(g.type)) IN ('ira', 'qcd') THEN 'ira'
  WHEN ${METHOD} ~ '${IRA}' THEN 'ira' WHEN ${METHOD} ~ '${DAF}' THEN 'daf' WHEN ${FILED} ~ '${IRA}' THEN 'ira' WHEN ${FILED} ~ '${DAF}' THEN 'daf'
  WHEN ${plain("g.notes")} ~ '(${IRA}|${DAF})' OR lower(trim(g.type)) = 'payroll' OR ${METHOD} ~ '(fidelity|schwab|vanguard) charitable|payroll|benevity' THEN 'unclear' END`;
const GIFTS = `WITH x AS (SELECT g.id, g.org_id, g.donor_id, g.amount, left(g.date::text, 4) AS y, ${KIND} AS k FROM gifts g
  WHERE g.amount > 0 AND g.is_sample IS NOT TRUE AND left(g.date::text, 4) IN ('2025', '2026', '2027'))`;

(async () => {
  const c = await pool.connect();
  const show = async (title, sql) => { const { rows } = await c.query(sql); console.log(`\n${title}`); if (rows.length) console.table(rows); else console.log("None."); };
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout = '60s'");
    await show("Gifts, by organization, year and kind", `${GIFTS} SELECT org_id, y AS year, k AS kind, COUNT(*)::int AS gifts, COUNT(DISTINCT donor_id)::int AS people, SUM(amount) AS dollars
      FROM x WHERE k IS NOT NULL GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`);
    await show("Papers standing, with something deductible, for someone who has such a gift", `${GIFTS}, bad AS (SELECT * FROM x WHERE k IN ('ira', 'daf', 'work'))
      SELECT r.org_id, r.type, COUNT(*)::int AS papers, COUNT(*) FILTER (WHERE r.sent_at IS NOT NULL)::int AS emailed, COUNT(*) FILTER (WHERE r.mailed_at IS NOT NULL)::int AS marked_mailed
        FROM receipts r WHERE r.voided_at IS NULL AND r.deductible_amount > 0
         AND ((r.type = 'gift' AND r.gift_id IN (SELECT id FROM bad))
           OR (r.type = 'year_end' AND EXISTS (SELECT 1 FROM bad b WHERE b.org_id = r.org_id AND b.donor_id = r.donor_id AND b.y = r.tax_year::text))
           OR (r.type = 'household_year_end' AND EXISTS (SELECT 1 FROM bad b JOIN donors d ON d.id = b.donor_id WHERE b.org_id = r.org_id AND d.household_id = r.household_id AND b.y = r.tax_year::text)))
       GROUP BY 1, 2 ORDER BY 1, 2`);
    await show("Organizations whose own tax words mention deductible", `SELECT id AS org_id FROM orgs WHERE coalesce(tax_language, '') || ' ' || coalesce(receipt_custom_message, '') ILIKE '%deductib%' ORDER BY 1`);
    await c.query("ROLLBACK");
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
