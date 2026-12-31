#!/usr/bin/env node
// FIX-308 · EMAILS A PERSON SENT THAT WENT TO ONE DONOR MORE THAN ONCE, COUNTED BY ORG.
//
// The same subject to the same person within ten seconds. Read from two places, because neither holds every email:
//   the timeline  an email line written twice for one person;
//   the yeses     two used yeses for one address and one subject. The mail service may have refused one of them, so this is
//                 the most it can be. Two people at one address who are each sent the same subject are counted here too.
// The two overlap, so they are shown side by side and never added together.
//
// READ ONLY: the session is read-only before the first SELECT, and there is no --apply. It prints org ids and counts. No names,
// emails or subjects.
//
//   DATABASE_URL=… node scripts/ops/fix308-doubles-readonly.js
"use strict";
const { Pool } = require("pg");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, ssl: /localhost|127\.0\.0\.1|\.internal/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });

// Each row beside the one before it for the same person and subject: an extra email is one that came within ten seconds.
const extras = (from, who, subject, at) => `
  SELECT org_id, COUNT(*)::int AS extra, COUNT(DISTINCT who)::int AS people, MIN(at)::date::text AS first, MAX(at)::date::text AS last
    FROM (SELECT org_id, ${who} AS who, ${at} AS at, LAG(${at}) OVER (PARTITION BY org_id, ${who}, ${subject} ORDER BY ${at}) AS before FROM ${from}) x
   WHERE at - before <= INTERVAL '10 seconds' GROUP BY org_id`;

(async () => {
  const db = await pool.connect(), q = async s => (await db.query(s)).rows;
  await db.query("SET default_transaction_read_only = on"); await db.query("SET statement_timeout = '60s'");
  const lines = await q(extras("interactions WHERE type = 'email' AND donor_id IS NOT NULL AND note IS NOT NULL", "donor_id", "note", "created_at"));
  const yeses = await q(extras("send_confirms WHERE used_at IS NOT NULL AND what IS NOT NULL", "recipient", "what", "used_at"));
  const by = new Map();
  for (const [k, rows] of [["lines", lines], ["yeses", yeses]]) for (const r of rows) by.set(r.org_id, { ...by.get(r.org_id), [k]: r });
  const say = r => r ? `${r.extra} extra, ${r.people} people, ${r.first} to ${r.last}` : "none";
  for (const [org, r] of [...by].sort((a, b) => a[0] < b[0] ? -1 : 1)) console.log(`${org}: on the timeline: ${say(r.lines)} · by the yeses, at most: ${say(r.yeses)}`);
  console.log(by.size ? `Organizations where the same email went to one person twice within ten seconds: ${by.size}` : "No email was found that went to one person twice within ten seconds.");
  db.release(); await pool.end();
})().catch(e => { console.error("Could not count:", e.message); process.exit(1); });
