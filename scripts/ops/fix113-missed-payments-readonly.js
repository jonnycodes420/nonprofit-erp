#!/usr/bin/env node
// FIX-113 · PAYMENTS A CONNECTED COMPANY HAS THAT STEWARD DOESN'T, COUNTED BY ORG.
//
// Until FIX-113 a payment that cleared more than three days after it was made, or whose amount couldn't be read at first,
// was never asked about again. This reads the last 180 days again from every connected source and compares the payment ids
// with what Steward holds: gifts, "Same gift?" questions (open or answered) and the rows a check listed as skipped. It also
// counts gifts Steward holds that the company says haven't cleared, failed, or have a status Steward doesn't know.
//
// READ ONLY, on both sides. The database session is read-only before the first SELECT; the companies are asked through the
// same read-only door every check uses; there is no --apply. It prints org ids, counts, dollars and the company's payment
// ids: no names and no emails. After the Ship, each source's own next check finds the same payments and shows them on its
// card for a person to import. A Square token that has run out can't be renewed here (renewing is a write), and says so.
//
//   DATABASE_URL=… STEWARD_CREDENTIAL_KEY=… node scripts/ops/fix113-missed-payments-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const sources = require("../../sources/index.js");
const { takenOut } = require("../../server/connections/takenOut");
require("../../server/insights/notAGift");
const { firstReadOf, configOf } = require("../../server/connections/firstRead");
const { orgToday, addDays } = require("../../shared/numbers/orgTime.js");
const { formatCents } = require("../../server/money/cents");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL || !process.env.STEWARD_CREDENTIAL_KEY) { console.error("Set DATABASE_URL and STEWARD_CREDENTIAL_KEY."); process.exit(1); }
const DAYS = 180, MAX_PAGES = 200, SHOWN = 50;

async function readAll(source, org, openBag, normalizeRow) {
  const day = orgToday(org), use = sources.getAdapter(source.provider), since = addDays(day, -DAYS), http = sources.readOnlyHttp(source.provider);
  const credentials = source.credentials_sealed ? await openBag(source.credentials_sealed, { aad: source.org_id }) : {};
  const good = new Map(), odd = new Map();
  let cursor = null, page = 0, done = false;
  while (!done && page++ < MAX_PAGES) {
    const out = await use.fetchRows({ credentials, since, until: day, cursor, http, today: day, timezone: org.timezone, backfill: false, config: configOf(source) });
    for (const raw of out.rows || []) { const n = normalizeRow(raw, { provider: source.provider }); if (n.ok && n.row.status !== "failed" && n.row.amountCents > 0 && n.row.occurredAt >= since) good.set(String(n.row.externalId), n.row.amountCents); }
    for (const w of out.waiting || []) if (w.externalId) odd.set(String(w.externalId), w.reason);
    for (const id of out.over || []) odd.set(String(id), "failed");
    cursor = out.cursor ?? null; done = out.done !== false || !cursor;
  }
  return { good, odd, whole: done };
}

async function main() {
  const { openBag } = await import("../../shared/secretBox.js"), { normalizeRow } = await import("../../shared/givingSources.js");
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect(), all = { missing: 0, cents: 0, unread: 0 };
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const list = (await c.query("SELECT s.*, o.timezone FROM giving_sources s JOIN orgs o ON o.id = s.org_id WHERE s.status <> 'disconnected' ORDER BY s.org_id, s.provider")).rows;
    for (const s of list) {
      const at = `${s.org_id}  ${s.provider}`;
      if (firstReadOf(s).needed || !sources.getAdapter(s.provider)) { console.log(`${at}: its history hasn't been imported yet, so nothing is missing`); continue; }
      let read;
      try { read = await readAll(s, { timezone: s.timezone }, openBag, normalizeRow); }
      catch (e) { all.unread++; console.log(`${at}: couldn't be read (${e.status || e.code || "error"}). Open its card and press Check now, then run this again.`); continue; }
      const ids = [...read.good.keys(), ...read.odd.keys()], keys = ids.map(id => `${s.provider}:${id}`);
      const gifts = new Set((await c.query(`SELECT external_id AS k FROM gifts WHERE org_id=$1 AND external_id = ANY($2::text[])
        UNION SELECT x.k FROM gifts g, unnest($2::text[]) AS x(k) WHERE g.org_id=$1 AND g.also_external_ids @> jsonb_build_array(x.k)`, [s.org_id, keys])).rows.map(r => r.k));
      const asked = new Set((await c.query("SELECT external_key AS k FROM gift_duplicate_questions WHERE org_id=$1 AND external_key = ANY($2::text[])", [s.org_id, keys])).rows.map(r => r.k));
      const skipped = new Set((await c.query("SELECT DISTINCT k->>'externalId' AS id FROM imports i, jsonb_array_elements(CASE WHEN jsonb_typeof(i.summary_json->'skipped')='array' THEN i.summary_json->'skipped' ELSE '[]'::jsonb END) k WHERE i.org_id=$1", [s.org_id])).rows.map(r => r.id));
      // A payment whose gift somebody deleted, or marked Not a gift, isn't missing: it is out on purpose.
      const out = await takenOut((sql, args) => { let n = 0; return c.query(sql.replace(/\?/g, () => `$${++n}`), args).then(r => r.rows); }, s.org_id, s.provider, [...read.good].map(([externalId, amountCents]) => ({ externalId, amountCents })));
      const lost = [...read.good].filter(([id]) => !gifts.has(`${s.provider}:${id}`) && !asked.has(`${s.provider}:${id}`) && !out.has(id));
      const early = [...read.odd].filter(([id]) => gifts.has(`${s.provider}:${id}`));
      let cents = 0; for (const [, v] of lost) cents += v;
      all.missing += lost.length; all.cents += cents;
      console.log(`${at}: ${read.good.size} payments in ${DAYS} days, ${lost.length} not in Steward, ${formatCents(cents)}${read.whole ? "" : " (stopped at the page limit, so there may be more)"}`);
      for (const [id, v] of lost.slice(0, SHOWN)) console.log(`    ${id}  ${formatCents(v)}${skipped.has(id) ? "  (a check listed it as skipped)" : ""}`);
      if (lost.length > SHOWN) console.log(`    and ${lost.length - SHOWN} more`);
      if (early.length) { console.log(`    ${early.length} already a gift that the company doesn't call paid:`); for (const [id, why] of early.slice(0, SHOWN)) console.log(`    ${id}  ${why}`); }
    }
    if (!list.length) console.log("No connected sources.");
    console.log(`\nIn all: ${all.missing} payments not in Steward, ${formatCents(all.cents)}. ${all.unread} sources couldn't be read. Nothing was changed.`);
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
