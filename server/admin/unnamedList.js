// server/admin/unnamedList.js · FIX-99, part 1. THE LIST ON /ops OF PLACES THAT NAMED NO ORGANIZATION.
//
// server/db/orgScope.js counts them in each process's memory. The worker has no page of its own and a deploy starts every
// process again, so each process keeps its own row in ops_snapshots (a place, a table and a count), written every five
// minutes when something new was counted. /ops adds up the last fourteen days. Never on /health: that page is public.
"use strict";
const SCOPE = require("../db/orgScope");

const KEEP_DAYS = 14, EVERY_MS = 5 * 60 * 1000;
const ME = `walls:${require("crypto").randomBytes(6).toString("hex")}`;
const NOTE = "Each line is a place in the code that read or changed a customer's records without saying which organization it was for, in the last 14 days. "
  + "Nothing was blocked, and most of these are right as they are. It can't see a total, a change, or an answer that doesn't carry the organization, so a 0 here is not proof.";

async function save(run, build) {
  if (!SCOPE.ON || !SCOPE.takeChanged()) return false;
  const { unnamed, crossed } = SCOPE.list();
  const body = { build: build ? String(build).slice(0, 7) : null, role: process.env.STEWARD_PROCESS === "worker" ? "worker" : "web", unnamed, crossed };
  try {
    await run(`INSERT INTO ops_snapshots (key, body, refreshed_at) VALUES (?, ?::jsonb, NOW())
               ON CONFLICT (key) DO UPDATE SET body = EXCLUDED.body, refreshed_at = EXCLUDED.refreshed_at`, [ME, JSON.stringify(body)]);
  } catch (e) {
    SCOPE.takeChanged(true);   // kept for the next try
    if (e.code === "42P01") return false;   // a new database: the worker makes the table with its first board (opsSources.js)
    throw e;
  }
  await run(`DELETE FROM ops_snapshots WHERE key LIKE 'walls:%' AND refreshed_at < NOW() - (?::int * INTERVAL '1 day')`, [KEEP_DAYS]);
  return true;
}
let timer = null;
function start({ run, build }) {
  if (timer || !SCOPE.ON) return;
  timer = setInterval(() => require("../perf/holders").as("tick unnamed list", () => save(run, build)).catch(e => console.error("[walls] list not saved:", e.message)), EVERY_MS);
  timer.unref();
}

// One line a place and table: how often, on which builds, and when it was last counted. This process's own are as of now.
function add(into, rows, build, at) {
  for (const p of rows || []) {
    const key = `${p.place} ${p.table}`, was = into.get(key);
    if (!was) into.set(key, { place: p.place, table: p.table, n: p.n, build, at });
    else { was.n += p.n; if (at > was.at) { was.at = at; was.build = build; } }
  }
}
async function read(query, build) {
  const saved = await query(`SELECT key, body, refreshed_at FROM ops_snapshots WHERE key LIKE 'walls:%' AND key <> ?
                              AND refreshed_at > NOW() - (?::int * INTERVAL '1 day')`, [ME, KEEP_DAYS]).catch(() => []);
  const mine = SCOPE.list(), unnamed = new Map(), crossed = new Map();
  const parts = [...saved.map(r => ({ ...r.body, at: new Date(r.refreshed_at).toISOString() })),
    { ...mine, build: build ? String(build).slice(0, 7) : null, at: new Date().toISOString() }];
  for (const p of parts) { add(unnamed, p.unnamed, p.build, p.at); add(crossed, p.crossed, p.build, p.at); }
  const sorted = m => [...m.values()].sort((a, b) => b.n - a.n || a.place.localeCompare(b.place));
  return { ok: true, on: mine.on, unnamed: sorted(unnamed), crossed: sorted(crossed), errors: mine.errors, note: NOTE };
}

module.exports = { save, start, read, NOTE };
