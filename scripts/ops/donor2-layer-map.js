#!/usr/bin/env node
// DONOR-2 item 5 (F11) · DOES EVERY PAGE'S CONFIG MAP TO LAYERS?
//
// The editor shows every public page as a tree of layers (shared/pageLayers.js). A page
// made before DONOR-2 has no `layers` and opens in its default order, which is how it
// drew; this asks, of every giving_pages row (giving, membership and volunteer pages)
// and every event with a design, whether anything in it would NOT map:
//   · a block with no id, or of a type no layer draws (shared/pageWidgets.js WIDGET_TYPES)
//   · a look Steward doesn't draw (shared/looks.js LOOK_KEYS)
//   · stored layers that aren't a set of choices, or that name a layer the page no longer has
// The answer is shared/pageLayers.js mapProblems, the same one the editor reads.
// Both the published and the draft versions of a page are checked.
//
// READ ONLY, in one READ ONLY transaction. Prints counts, then one line per page with a
// problem: org id and page id, never a name or a title. Exits 0 whatever it finds (1 only if it could not read).
//
// Usage:
//   DATABASE_URL=… node scripts/ops/donor2-layer-map.js [--org=<org_id>] [--json]
"use strict";
const { Pool } = require("pg");

const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const ORG = arg("org");
const JSON_OUT = process.argv.includes("--json");
const KIND = { give: "give", volunteer: "volunteer", membership: "membership" };
const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

async function main() {
  const [L, W, D] = await Promise.all([import("../../shared/pageLayers.js"), import("../../shared/pageWidgets.js"), import("../../shared/looks.js")]);
  const known = { widgetTypes: W.WIDGET_TYPES, looks: D.LOOK_KEYS };
  const url = process.env.DATABASE_URL || "postgres://steward@localhost:5544/steward_loadtest";
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  const out = { pages: 0, events: 0, versions: 0, problemPages: 0, byKind: {}, problems: [] };
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const pages = (await client.query(
      `SELECT id, org_id, COALESCE(page_kind, 'give') AS kind, design, published, draft FROM giving_pages
        WHERE status <> 'archived' AND ($1::text IS NULL OR org_id = $1) ORDER BY org_id, id`, [ORG])).rows;
    const events = (await client.query(
      `SELECT id, org_id, look, design, draft_design FROM events
        WHERE (design IS NOT NULL OR draft_design IS NOT NULL OR look IS NOT NULL) AND ($1::text IS NULL OR org_id = $1) ORDER BY org_id, id`, [ORG])).rows;
    await client.query("COMMIT");
    const check = (kind, orgId, id, versions) => {
      out.byKind[kind] = out.byKind[kind] || { pages: 0, withProblems: 0 };
      out.byKind[kind].pages++;
      const found = [];
      for (const [which, page] of versions) {
        out.versions++;
        for (const p of L.mapProblems(kind, page, known)) found.push(`${which}: ${p}`);
      }
      if (found.length) {
        out.problemPages++; out.byKind[kind].withProblems++;
        out.problems.push({ kind, orgId, id, problems: [...new Set(found)] });
      }
    };
    for (const r of pages) {
      out.pages++;
      const kind = KIND[r.kind] || "give";
      const d = obj(r.design);
      const look = kind === "give" ? (d.look || null) : null;
      const versions = [["published", { look, widgets: Array.isArray(r.published) ? r.published : [], layers: d.layers }]];
      if (Array.isArray(r.draft)) versions.push(["draft", { look, widgets: r.draft, layers: d.layers }]);
      check(kind, r.org_id, r.id, versions);
    }
    for (const e of events) {
      out.events++;
      const versions = [["published", { look: e.look || null, layers: obj(e.design).layers }]];
      if (e.draft_design) versions.push(["draft", { look: e.look || null, layers: obj(e.draft_design).layers }]);
      check("event", e.org_id, e.id, versions);
    }
  } finally {
    client.release();
    await pool.end();
  }
  if (JSON_OUT) { console.log(JSON.stringify(out, null, 2)); return; }
  console.log(`Pages: ${out.pages}. Events with a design: ${out.events}. Versions checked: ${out.versions}.`);
  for (const [k, v] of Object.entries(out.byKind)) console.log(`  ${k}: ${v.pages} checked, ${v.withProblems} with a problem`);
  console.log(out.problemPages ? `${out.problemPages} page(s) don't map to layers:` : "Every page maps to layers.");
  for (const p of out.problems) console.log(`  ${p.orgId}  ${p.id}  (${p.kind})  ${p.problems.join(" | ")}`);
}

main().then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });   // exits 0 whatever it finds; 1 only when it could not read
