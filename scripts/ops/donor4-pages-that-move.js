#!/usr/bin/env node
// DONOR-4 item 2 · WHICH LIVE PAGES MOVE ONTO THE ONE FORM ON SHIP?
//
// A page made before DONOR-1 never chose a look (design.look is empty or "classic").
// From DONOR-4 it is drawn in the one giving form's look (shared/looks.js
// ONE_FORM_LOOK, Evening) the moment the code ships: nothing is written to it, and
// it keeps its address, amounts, fund, goal and gifts. This lists, per org, every
// published giving, membership and volunteer page and every published event that
// will move, with the layout it had, whether it has a photo of its own (if not,
// the look fills from the org's library, then Steward's stock), and whether the
// org can take a gift (if not, the address shows "Not open yet").
//
// READ ONLY, in one READ ONLY transaction. Prints org ids, page ids and kinds,
// never a name, a title or an address. Exits 0 whatever it finds (1 if it could not read).
//
// Usage:
//   DATABASE_URL=… node scripts/ops/donor4-pages-that-move.js [--org=<org_id>] [--json]
"use strict";
const { Pool } = require("pg");

const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const ORG = arg("org");
const JSON_OUT = process.argv.includes("--json");
const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

async function main() {
  const L = await import("../../shared/looks.js");
  const url = process.env.DATABASE_URL || "postgres://steward@localhost:5544/steward_loadtest";
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  const out = { pages: 0, moving: 0, events: 0, eventsMoving: 0, byKind: {}, rows: [] };
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const pages = (await client.query(
      `SELECT gp.id, gp.org_id, COALESCE(gp.page_kind, 'give') AS kind, gp.design, gp.image_url, gp.fund_id IS NOT NULL AS has_fund,
              COALESCE(gp.goal_amount, 0) > 0 AS has_goal, (o.stripe_connected = true AND o.stripe_account_id IS NOT NULL AND o.stripe_charges_enabled IS NOT false) AS takes
         FROM giving_pages gp JOIN orgs o ON o.id = gp.org_id
        WHERE gp.status = 'active' AND (COALESCE(gp.page_kind, 'give') IN ('give','p2p') OR gp.published_at IS NOT NULL)
          AND (gp.ends_on IS NULL OR gp.ends_on >= CURRENT_DATE) AND ($1::text IS NULL OR gp.org_id = $1)
        ORDER BY gp.org_id, gp.id`, [ORG])).rows;
    for (const p of pages) {
      out.pages++;
      const d = obj(p.design);
      const chosen = L.normalizeLook(d.look);
      if (chosen !== "classic") continue;
      out.moving++;
      out.byKind[p.kind] = (out.byKind[p.kind] || 0) + 1;
      out.rows.push({ org: p.org_id, page: p.id, kind: p.kind, layout: d.layout || "story", becomes: L.renderLook(chosen),
        ownPhoto: !!p.image_url, fund: p.has_fund, goal: p.has_goal, takesGifts: p.takes });
    }
    const events = (await client.query(
      `SELECT id, org_id, look FROM events WHERE COALESCE(status, 'upcoming') = 'upcoming' AND ($1::text IS NULL OR org_id = $1) ORDER BY org_id, id`, [ORG]).catch(() => ({ rows: [] }))).rows;
    for (const e of events) {
      out.events++;
      if (L.isNewLook(e.look)) continue;
      out.eventsMoving++;
      out.rows.push({ org: e.org_id, page: e.id, kind: "event", layout: "event", becomes: L.ONE_FORM_LOOK, ownPhoto: null, fund: null, goal: null, takesGifts: null });
    }
    await client.query("ROLLBACK");
  } finally { client.release(); await pool.end(); }
  if (JSON_OUT) { console.log(JSON.stringify(out, null, 2)); return; }
  console.log(`${out.pages} published page(s), ${out.moving} never chose a look and move onto ${L.ONE_FORM_LOOK} on Ship: ${JSON.stringify(out.byKind)}`);
  console.log(`${out.events} event(s), ${out.eventsMoving} on the old event page move onto ${L.ONE_FORM_LOOK}`);
  for (const r of out.rows) console.log(`  ${r.org}  ${r.page}  ${r.kind.padEnd(10)} ${String(r.layout).padEnd(9)} → ${r.becomes}  photo:${r.ownPhoto === null ? "-" : r.ownPhoto ? "own" : "filled"}  fund:${r.fund === null ? "-" : r.fund ? "yes" : "no"}  goal:${r.goal === null ? "-" : r.goal ? "yes" : "no"}  ${r.takesGifts === false ? "NOT OPEN YET (no payments)" : ""}`);
}
main().catch(e => { console.error("donor4-pages-that-move: could not read:", e.message); process.exit(1); });
