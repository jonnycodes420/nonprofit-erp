// server/donors/ownLine.js · FIX-87 item 1. A RECORD AND THE TIMELINE LINE THAT TELLS OF IT GO TOGETHER.
//
// A planned gift's line is how a person sees it on the timeline. The line's Delete said "Deleted the planned gift." and
// the gift stayed; the gift's × left a line for a gift that was gone. To the person who added them they are one thing, so
// either Delete takes both, in one transaction, and one Undo puts both back (the pledge's rule, pledgePayments.js).
//
// The line is Core's; the record is its product's (PRODUCTS-1). The product registers what it knows, and
// server/boot/signalReaders.js loads it: on(table, { type, key, record, find, about }) (server/majorGifts/plannedLine.js).
"use strict";
const { queryTx, runTx } = require("../db/query");

const LINK_SECONDS = 10;   // a line that doesn't name its record was written by the same request
const parts = new Map();
let loaded = false;
const load = () => { if (!loaded) { loaded = true; require("../boot/signalReaders"); } };
const on = (table, part) => { parts.set(table, part); };

// The record on file a line stands for: { table, id, record }, or null (an ordinary note, or its record is gone).
async function recordOf(query, line, orgId) {
  load();
  for (const [table, p] of parts) {
    if (p.type !== line.type) continue;
    const [i] = await query("SELECT donor_id, EXTRACT(EPOCH FROM created_at)::float8 AS at, metadata FROM interactions WHERE id = ? AND org_id = ?", [line.id, orgId]);
    const id = i ? await p.find(query, orgId, { donorId: i.donor_id, at: i.at, named: (i.metadata || {})[p.key] || null }) : null;
    return id ? { table, id, record: p.record } : null;
  }
  return null;
}

// trash.js TRASH_WITH: the line goes with its record, and so does the person's "Planned giving" tick when adding this
// record is what set it and nothing else on file says so.
async function takeWith(client, table, id, orgId) {
  load();
  const p = parts.get(table), r = p ? await p.about(client, orgId, id) : null;
  if (!r) return null;
  const [line] = await queryTx(client,
    `SELECT * FROM interactions WHERE org_id = ? AND donor_id = ? AND type = ? AND (metadata->>? = ?
        OR (metadata->>? IS NULL AND ABS(EXTRACT(EPOCH FROM created_at)::float8 - ?::float8) <= ?))
      ORDER BY (metadata->>? = ?) DESC NULLS LAST, ABS(EXTRACT(EPOCH FROM created_at)::float8 - ?::float8), id LIMIT 1`,
    [orgId, r.donorId, p.type, p.key, id, p.key, r.at, LINK_SECONDS, p.key, id, r.at]);
  if (!line) return null;
  await runTx(client, "DELETE FROM interactions WHERE id = ? AND org_id = ?", [line.id, orgId]);
  let unticked = null;
  if (line.metadata && line.metadata.ticked === true && !r.others) {
    const [d] = await queryTx(client,
      `UPDATE donors SET planned_giving = false, updated_at = NOW() WHERE id = ? AND org_id = ? AND planned_giving = true
          AND NOT EXISTS (SELECT 1 FROM donor_designations dd WHERE dd.donor_id = donors.id AND dd.org_id = donors.org_id AND dd.kind IN ('planned_confirmed','estate','planned_prospect'))
        RETURNING id`, [r.donorId, orgId]);
    unticked = d ? d.id : null;
  }
  return { timeline: [line], unticked };
}

// records.js RESTORE_WITH: both come back as they were.
async function giveWith(client, x, orgId) {
  if (!x) return;
  if (Array.isArray(x.timeline) && x.timeline.length)
    await runTx(client, "INSERT INTO interactions SELECT * FROM jsonb_populate_recordset(NULL::interactions, ?::jsonb) ON CONFLICT DO NOTHING", [JSON.stringify(x.timeline)]);
  if (x.unticked) await runTx(client, "UPDATE donors SET planned_giving = true, updated_at = NOW() WHERE id = ? AND org_id = ?", [x.unticked, orgId]);
}

module.exports = { on, recordOf, takeWith, giveWith, LINK_SECONDS };
