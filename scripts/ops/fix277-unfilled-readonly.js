// Counts, changing nothing: what is already saved with a field nobody filled, by organization. Ids and numbers only, never the words.
// scripts/ops/fix277-unfilled-readonly.js · FIX-277. Reads only: DATABASE_URL=... node scripts/ops/fix277-unfilled-readonly.js
const { Client } = require("pg");
const U = require("../../shared/numbers/unfilled");
const READS = [   // name, sql giving org_id, a (words), layout; square brackets count only for letters
  ["letters", `SELECT org_id, body AS a, layout FROM ack_letter_templates`, true],
  ["brand kit templates", `SELECT org_id, concat_ws(E'\\n', subject, body) AS a FROM message_templates`],
  ["receipt messages", `SELECT id AS org_id, receipt_custom_message AS a FROM orgs WHERE receipt_custom_message IS NOT NULL`],
  // Made before this and not sent yet: the PDF on file still has the message, and "Email it" sends that PDF. Making it again drops it.
  ["receipts and statements made, not sent", `SELECT org_id, snapshot->>'customMessage' AS a FROM receipts WHERE sent_at IS NULL AND mailed_at IS NULL AND voided_at IS NULL AND pdf_data IS NOT NULL AND snapshot->>'customMessage' <> ''`],
  ["tax sentences", `SELECT id AS org_id, tax_language AS a FROM orgs WHERE tax_language IS NOT NULL`],
  ["scheduled campaigns", `SELECT org_id, concat_ws(E'\\n', subject, preheader, CASE WHEN email_blocks IS NULL THEN body END) AS a, email_blocks AS blocks FROM campaigns WHERE status='scheduled'`],
  ["draft campaigns", `SELECT org_id, concat_ws(E'\\n', subject, preheader, CASE WHEN email_blocks IS NULL THEN body END) AS a, email_blocks AS blocks FROM campaigns WHERE status='draft'`],
  ["campaigns sent in 90 days", `SELECT org_id, concat_ws(E'\\n', subject, preheader, CASE WHEN email_blocks IS NULL THEN body END) AS a, email_blocks AS blocks FROM campaigns WHERE status='sent' AND updated_at > NOW() - INTERVAL '90 days'`],
  ["sequence steps", `SELECT s.org_id, concat_ws(E'\\n', st.subject, st.body) AS a FROM sequence_steps st JOIN sequences s ON s.id = st.sequence_id`],
  ["journey emails that send on their own", `SELECT j.org_id, t.subject AS a, t.blocks FROM journey_auto_steps j JOIN email_templates t ON t.id = j.email_template_id AND t.org_id = j.org_id WHERE j.turned_off_at IS NULL`],
  ["drafts waiting for a person", `SELECT org_id, concat_ws(E'\\n', subject, body) AS a FROM milestone_drafts WHERE status='pending_review'`],
];
const said = x => (typeof x === "string" ? [x] : x && typeof x === "object" ? Object.values(x).flatMap(said) : []);   // the words in the blocks, never their JSON
(async () => {
  await import("../../shared/greeting.js"); await import("../../shared/brandKit.js");
  const RM = require("../../server/shared/receiptMessage"), T = require("../../server/shared/templateLeft"), E = require("../../server/shared/emailLeft"); await T.leftInTemplate("");
  const ASKS = { "receipt messages": RM.leftIn, "receipts and statements made, not sent": RM.taxLeftIn, "tax sentences": RM.taxLeftIn, "brand kit templates": T.leftInTemplate,
    "drafts waiting for a person": async w => (await E.leftInEmail(w)).filter(l => !E.NO_NAME.test(l) && !U.spelledRight(l).length) };   // the same answer the app gives
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN READ ONLY"); await c.query("SET LOCAL statement_timeout='30s'");
  const out = [];
  for (const [name, sql, square] of READS) {
    await c.query("SAVEPOINT s"); let rows;
    try { rows = (await c.query(sql)).rows; } catch (e) { await c.query("ROLLBACK TO s"); out.push({ what: name, organization: "could not be read", unfilled: e.message.slice(0, 60) }); continue; }
    const by = {};
    for (const r of rows) {
      let lay = r.layout; if (typeof lay === "string") { try { lay = JSON.parse(lay); } catch { lay = null; } }
      const words = [r.a, ...said(r.blocks)].filter(Boolean).join("\n\n");
      const left = ASKS[name] ? await ASKS[name](r.a) : U.unfilledIn(square ? r.a : U.wordsOfHtml(words), { square: !!square }).filter(x => !((lay && lay.asWritten) || []).includes(x));
      if (left.length) by[r.org_id] = (by[r.org_id] || 0) + 1;
    }
    for (const [organization, unfilled] of Object.entries(by)) out.push({ what: name, organization, unfilled });
    if (!Object.keys(by).length) out.push({ what: name, organization: "none", unfilled: 0 });
  }
  await c.query("ROLLBACK"); await c.end(); console.table(out);
})().catch(e => { console.error(e.message); process.exit(1); });
