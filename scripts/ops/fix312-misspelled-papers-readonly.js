// Lists, changing nothing: receipts and statements still in force whose PDF spells a name or address wrong. Receipt numbers, never names.
// scripts/ops/fix312-misspelled-papers-readonly.js · FIX-312. Reads only: DATABASE_URL=... node scripts/ops/fix312-misspelled-papers-readonly.js [--org <id>] [--before <time>]
//   Until FIX-312 a receipt's type held Western European letters only, so "Łukasz" printed as other letters. A paper keeps the PDF
//   it was made with. A paper made since is told by its own PDF (it carries the new type) and isn't listed.
//   Give --before the time of the Ship: a paper made since is right, whatever this can tell from its PDF.
//   "by hand" counts names Steward still can't print (Arabic, Hebrew, Thai, Hindi): made again, those show the email address instead.
const { Client } = require("pg");
const { canPrint } = require("../../server/shared/pdfDoc");
const HELD = /^[\n\x20-\x7e\u00a0-\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178]*$/;
const NEW_TYPE = /Liberation(?:Sans|Serif)|WenQuanYi/;
const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const only = arg("--org"), before = arg("--before");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
  const orgs = new Map();
  let after = "", read = 0;
  for (;;) {   // 500 at a time: a snapshot carries the logo
    const { rows } = await c.query(`SELECT id, org_id, type, receipt_number, sent_at, mailed_at, snapshot ->> 'donorName' AS name, snapshot ->> 'donorAddress' AS address,
        jsonb_path_query_array(snapshot, '$.members[*].name') AS members, jsonb_path_query_array(snapshot, '$.lineItems[*].giver') AS givers
      FROM receipts WHERE voided_at IS NULL AND pdf_data IS NOT NULL AND snapshot IS NOT NULL AND id > $1 AND ($2::text IS NULL OR org_id = $2) AND ($3::timestamptz IS NULL OR created_at < $3) ORDER BY id LIMIT 500`, [after, only, before]);
    if (!rows.length) break;
    after = rows[rows.length - 1].id; read += rows.length;
    for (const r of rows) {
      const printed = [r.name, r.address, ...(r.members || []), ...(r.givers || [])].filter(Boolean);
      if (printed.every(t => HELD.test(t))) continue;
      const { rows: [p] } = await c.query("SELECT pdf_data, snapshot ? 'printAs' AS email FROM receipts WHERE id = $1", [r.id]);
      if (p.email || NEW_TYPE.test(Buffer.from(p.pdf_data, "base64").toString("latin1"))) continue;
      const o = orgs.get(r.org_id) || orgs.set(r.org_id, { receipts: [], statements: [], went: 0, hand: 0 }).get(r.org_id);
      (r.type === "gift" ? o.receipts : o.statements).push(r.receipt_number);
      if (r.sent_at || r.mailed_at) o.went++;
      if (!printed.every(canPrint)) o.hand++;
    }
  }
  await c.query("ROLLBACK"); await c.end();
  console.log(`${read} receipts and statements still in force were read. ${orgs.size ? `${orgs.size} organization(s) have some that spell a name or address wrong:` : "None spells a name or address wrong."}`);
  for (const [org, o] of orgs) {
    console.log(`\n${org}: ${o.receipts.length} receipts, ${o.statements.length} statements; ${o.went} already emailed or mailed; ${o.hand} by hand`);
    if (o.receipts.length) console.log(`  receipts   ${o.receipts.join(", ")}`);
    if (o.statements.length) console.log(`  statements ${o.statements.join(", ")}`);
  }
})().catch(e => { console.error(e.message); process.exit(1); });
