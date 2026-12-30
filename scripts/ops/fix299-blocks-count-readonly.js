#!/usr/bin/env node
// FIX-299 · PUBLISHED PAGES THAT HOLD BLOCKS DONORS HAVE NOT SEEN SINCE DECEMBER 21, 2026, LISTED BY ORG.
//
// Since DONOR-4 every giving, volunteer and membership page is drawn in a look, and a look left out the page's own blocks.
// The blocks are still stored. When FIX-299 ships, the ones on giving pages appear at once, so somebody looks at each first.
//
// READ ONLY: one READ ONLY transaction, no --apply. Prints org ids, page ids, kinds and counts: no names, titles or words.
//   DATABASE_URL=… node scripts/ops/fix299-blocks-count-readonly.js
"use strict";
const { Pool } = require("pg");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
// What each look draws from the block list already: the leading hero's heading on a giving page; these on the other two kinds.
const DRAWN = { volunteer: ["hero", "pageheader", "pagefooter", "shiftpicker", "volsignup", "groupsignup"], membership: ["hero", "pageheader", "pagefooter", "memberlevels"], give: ["hero"] };
const SQL = `SELECT p.org_id, p.id, COALESCE(p.page_kind, 'give') AS kind, COALESCE(p.design->>'look', 'none') AS look, p.published, p.story, p.published_at,
    c.end_date::text AS ends, c.match_cents, c.match_started_at::date::text AS match_from, c.start_date::text AS starts,
    (c.start_date IS NOT NULL AND c.start_date::date > (now() AT TIME ZONE COALESCE(o.timezone, 'America/New_York'))::date) AS early,
    (c.end_date IS NOT NULL AND c.end_date::date < (now() AT TIME ZONE COALESCE(o.timezone, 'America/New_York'))::date) AS ended
  FROM giving_pages p JOIN orgs o ON o.id = p.org_id LEFT JOIN campaigns c ON c.id = p.campaign_id AND c.org_id = p.org_id
 WHERE p.status = 'active' AND CASE WHEN jsonb_typeof(p.published) = 'array' THEN jsonb_array_length(p.published) > 0 ELSE false END ORDER BY p.org_id, p.id`;
const same = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
(async () => {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout = '20s'");
    console.log("MODE: READ ONLY (no writes)\n");
    const { rows } = await c.query(SQL); const tally = {}; let pages = 0;
    for (const r of rows) {
      const kind = DRAWN[r.kind] ? r.kind : "give";
      const story = new Set(String(r.story || "").split(/\n{2,}/).map(same).filter(Boolean));
      const left = r.published.filter(w => w && w.hidden !== true && !DRAWN[kind].includes(w.type)
        && !(kind === "give" && w.type === "richtext" && (w.blocks || []).every(b => b && (b.type === "h2" || (b.type === "p" && story.has(same(b.text)))))));
      if (!left.length) continue;
      pages++; tally[kind] = (tally[kind] || 0) + 1;
      const has = t => left.some(w => w.type === t), notes = [];
      if (has("countdown")) notes.push(!r.ends ? "countdown: no end date, draws nothing" : r.ended ? "countdown: ended, draws nothing" : `countdown: to ${r.ends}`);
      if (has("matchchallenge")) notes.push(!(Number(r.match_cents) > 0) ? "match: none entered, draws nothing" : r.ended ? "match: campaign ended, draws nothing" : r.early ? `match: campaign starts ${r.starts}, WILL SHOW from that day` : `match: WILL SHOW, entered ${r.match_from || "?"}${r.ends ? "" : ", campaign has no end date"}`);
      const goal = kind === "membership" && left.find(w => w.type === "goalbar" && Number(w.target) > 0);
      if (goal) notes.push(`member goal: ${goal.target}${Number(goal.target) === 100 ? ", THE TEMPLATE'S OWN NUMBER unless somebody chose it" : ""}`);
      console.log(`${r.org_id}  page ${r.id}  ${kind}  look ${r.look}  published ${r.published_at ? new Date(r.published_at).toISOString().slice(0, 10) : "?"}\n    ${left.map(w => w.type).join(", ")}${notes.length ? "\n    " + notes.join("\n    ") : ""}`);
    }
    console.log(`\n${pages} live pages hold blocks nobody sees: ${Object.entries(tally).map(([k, n]) => `${n} ${k}`).join(", ") || "none"} (of ${rows.length} live pages with any block).`);
    await c.query("ROLLBACK");
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error("Stopped:", e.message); process.exit(1); });
