#!/usr/bin/env node
// FIX-204 · GIFTS FROM A CONNECTED COMPANY THAT CARRY THE WRONG DAY, COUNTED BY ORG.
//
// Until FIX-204 a payment's day was read in UTC, so one made in the evening in New York was saved as the next day's. This
// reads each connected company's payments again, works out each one's day in the organization's own time zone, and compares
// it with the day on the gift Steward holds. It counts the ones a day out, and says which fall in another month or another
// year, and which of those are already on a receipt or a year-end statement.
//
// READ ONLY, on both sides. The database session is read-only before the first SELECT; the companies are asked through the
// same read-only door every check uses; there is no --apply. It prints org ids, counts, dollars and the company's payment
// ids: no names and no emails. A Square token that has run out can't be renewed here (renewing is a write), and says so.
// Not counted: refunds, and gifts somebody typed and then matched with "Same gift" (their day is the one that person chose).
//
//   DATABASE_URL=… STEWARD_CREDENTIAL_KEY=… node scripts/ops/fix204-evening-gifts-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const sources = require("../../sources/index.js");
const { firstReadOf, configOf } = require("../../server/connections/firstRead");
const { orgToday, addDays, normalizeTimezone } = require("../../shared/numbers/orgTime.js");
const { formatCents } = require("../../server/money/cents");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL || !process.env.STEWARD_CREDENTIAL_KEY) { console.error("Set DATABASE_URL and STEWARD_CREDENTIAL_KEY."); process.exit(1); }
const MAX_PAGES = 1000, SHOWN = 100;

// Every payment the company still holds: id -> its day where the organization is.
async function daysOf(source, org, openBag) {
  const use = sources.getAdapter(source.provider), http = sources.readOnlyHttp(source.provider), day = orgToday(org), days = new Map();
  const credentials = source.credentials_sealed ? await openBag(source.credentials_sealed, { aad: source.org_id }) : {};
  let cursor = null, page = 0, done = false;
  while (!done && page++ < MAX_PAGES) {
    const out = await use.fetchRows({ credentials, since: null, until: day, cursor, http, today: day, timezone: org.timezone, backfill: true, config: configOf(source) });
    for (const r of out.rows || []) if (!String(r.externalId).startsWith("plan:")) days.set(`${source.provider}:${r.externalId}`, String(r.occurredAt));
    cursor = out.cursor ?? null; done = out.done !== false || !cursor;
  }
  return { days, whole: done };
}

async function main() {
  const { openBag } = await import("../../shared/secretBox.js");
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect(), all = { off: 0, cents: 0, year: 0, yearCents: 0, unread: 0, asks: 0 };
  const sum = list => list.reduce((t, g) => t + g.cents, 0), gifts = n => `${n} ${n === 1 ? "gift" : "gifts"}`;
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const list = (await c.query("SELECT s.*, o.timezone FROM giving_sources s JOIN orgs o ON o.id = s.org_id WHERE s.status <> 'disconnected' ORDER BY s.org_id, s.provider")).rows;
    for (const s of list) {
      const org = { timezone: normalizeTimezone(s.timezone) }, at = `${s.org_id}  ${s.provider}  (${org.timezone})`;
      if (firstReadOf(s).needed || !sources.getAdapter(s.provider)) { console.log(`${at}: its history hasn't been imported yet`); continue; }
      let read;
      try { read = await daysOf(s, org, openBag); }
      catch (e) { all.unread++; console.log(`${at}: couldn't be read (${e.status || e.code || "error"}). Open its card and press Check now, then run this again.`); continue; }
      const held = (await c.query(`SELECT g.id, g.external_id AS key, g.date::text AS day, ROUND(g.amount*100)::bigint AS cents, g.donor_id FROM gifts g
        WHERE g.org_id=$1 AND g.giving_source_id=$2 AND g.external_id LIKE $3 AND g.refund_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM gift_duplicate_questions x WHERE x.org_id=g.org_id AND x.existing_gift_id=g.id AND x.external_key=g.external_id AND x.status='same_gift')`,
        [s.org_id, s.id, `${s.provider}:%`])).rows.map(g => ({ ...g, cents: Number(g.cents), day: g.day.slice(0, 10), right: read.days.get(g.key) }));
      const seen = held.filter(g => g.right), off = seen.filter(g => g.day !== g.right);
      const oneOut = off.filter(g => addDays(g.right, 1) === g.day || addDays(g.right, -1) === g.day), other = off.length - oneOut.length;
      const month = oneOut.filter(g => g.day.slice(0, 7) !== g.right.slice(0, 7)), year = oneOut.filter(g => g.day.slice(0, 4) !== g.right.slice(0, 4));
      const asks = (await c.query("SELECT external_key AS key, occurred_at::text AS day FROM gift_duplicate_questions WHERE org_id=$1 AND source_id=$2 AND status='open'", [s.org_id, s.id])).rows
        .filter(x => read.days.has(x.key) && read.days.get(x.key) !== x.day.slice(0, 10)).length;
      all.off += oneOut.length; all.cents += sum(oneOut); all.year += year.length; all.yearCents += sum(year); all.asks += asks;
      console.log(`${at}: ${gifts(held.length)} here, ${seen.length} still at the company. A day out: ${oneOut.length}, ${formatCents(sum(oneOut))}. In the wrong month: ${month.length}. In the wrong year: ${year.length}, ${formatCents(sum(year))}.${read.whole ? "" : " (stopped at the page limit, so there may be more)"}`);
      if (other) console.log(`    ${gifts(other)} more than a day apart: somebody changed the day here, so not counted`);
      if (asks) console.log(`    ${asks} "Same gift?" ${asks === 1 ? "question waits" : "questions wait"} with the wrong day`);
      for (const g of year.slice(0, SHOWN)) {
        const on = (await c.query(`SELECT (SELECT COUNT(*) FROM receipts r WHERE r.org_id=$1 AND r.gift_id=$2 AND r.voided_at IS NULL)::int AS own,
          (SELECT COUNT(*) FROM receipts r WHERE r.org_id=$1 AND (r.donor_id=$3 OR r.household_id = (SELECT d.household_id FROM donors d WHERE d.org_id=$1 AND d.id=$3)) AND r.type IN ('year_end','household_year_end') AND r.tax_year IN ($4,$5) AND r.voided_at IS NULL)::int AS ye`,
          [s.org_id, g.id, g.donor_id, Number(g.day.slice(0, 4)), Number(g.right.slice(0, 4))])).rows[0];
        console.log(`    ${g.key.slice(s.provider.length + 1)}  ${formatCents(g.cents)}  saved as ${g.day}, paid ${g.right}${on.own ? "  (has its own receipt)" : ""}${on.ye ? "  (its donor or their household has a year-end statement for one of those years)" : ""}`);
      }
      if (year.length > SHOWN) console.log(`    and ${year.length - SHOWN} more`);
    }
    if (!list.length) console.log("No connected sources.");
    console.log(`\nIn all: ${gifts(all.off)} a day out, ${formatCents(all.cents)}. ${all.year} in the wrong year, ${formatCents(all.yearCents)}. ${all.asks} waiting questions with the wrong day. ${all.unread} sources couldn't be read. Nothing was changed.`);
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
