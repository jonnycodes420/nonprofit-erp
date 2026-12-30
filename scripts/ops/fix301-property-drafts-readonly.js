#!/usr/bin/env node
// FIX-301 · GIFTS OF STOCK OR GOODS WHOSE THANK-YOU DRAFT IS STILL WAITING. READ-ONLY.
//
// A draft written before FIX-301 was stored with a dollar figure for the stock or goods. The screens now name the gift in place of
// that figure, but somebody may have copied the old words out already. One row a draft: ids and the day it was written, and whether
// its stored words hold a dollar figure. Then the emails made from a Settings template (a year-end one, a renewal) that wait with a
// dollar figure typed into their words, for a person who gave stock or goods: one stored before FIX-279's keys still shows that
// figure, and nothing on the row says which gift it meant, so a person reads each before it goes. No names and no amounts. One READ ONLY transaction, and there is no --apply.
//
// Usage: DATABASE_URL=… node scripts/ops/fix301-property-drafts-readonly.js
"use strict";
const { Client } = require("pg");
const { IS_PROPERTY } = require("../../server/money/creditTypes");

const SQL = `
  SELECT t.org_id, t.donor_id, g.id AS gift_id, t.id AS draft_id, to_char(t.created_at, 'YYYY-MM-DD') AS written, t.body ~ '\\$[0-9]' AS says_a_figure
    FROM thank_you_drafts t JOIN gifts g ON g.org_id = t.org_id AND (g.id = t.gift_id OR g.id = ANY(COALESCE(t.also_gift_ids, ARRAY[]::text[])))
   WHERE t.sent_at IS NULL AND t.skipped_at IS NULL AND ${IS_PROPERTY("g")}
   ORDER BY 1, 5, 4, 3`;
const EMAILS = `
  SELECT md.org_id, md.donor_id, md.id AS draft_id, split_part(md.milestone_key, ':', 2) AS template, to_char(md.created_at, 'YYYY-MM-DD') AS written
    FROM milestone_drafts md
   WHERE md.status = 'pending_review' AND md.source = 'template' AND (COALESCE(md.subject, '') || E'\\n' || COALESCE(md.body, '')) ~ '\\$[0-9]'
     AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = md.org_id AND g.donor_id = md.donor_id AND ${IS_PROPERTY("g")})
   ORDER BY 1, 5, 3`;

(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout = '30s'");
    const { rows } = await c.query(SQL), { rows: emails } = await c.query(EMAILS);
    await c.query("ROLLBACK");
    console.log(`${rows.length} ${rows.length === 1 ? "gift" : "gifts"} of stock or goods with a thank-you draft still waiting.`);
    if (rows.length) console.table(rows);
    console.log(`${emails.length} waiting ${emails.length === 1 ? "email" : "emails"} from a Settings template with a dollar figure in its words, for somebody who gave stock or goods.`);
    if (emails.length) console.table(emails);
  } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
