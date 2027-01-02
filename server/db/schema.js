// SPLIT-2: moved VERBATIM from db.js (the boot DDL). db.js re-exports it, so no caller changed.
// Each "SPLIT-2 db.js piece N" block is db.js's own text; tests read db.js through
// readSource("db.js"), which puts the pieces back in order.
const { pool } = require("./pool");

// SPLIT-2 db.js piece 36

// FIX-20 Part 10: schema init runs while the OLD instance is still serving
// (Railway now waits for /ready before it switches). An ALTER TABLE queued
// behind a long read holds every later read on that table behind it, so a
// deploy could stall the live site. Init therefore runs on ONE session with a
// short lock_timeout: a statement that cannot take its lock at once gives up,
// waits, and tries again, and never sits in the queue in front of live reads.
const DDL_LOCK_TIMEOUT = "1s";
// SPLIT-2 end
// SPLIT-2 db.js piece 37
const DDL_RETRIES = 40;
// SPLIT-2 end
// SPLIT-2 db.js piece 38
async function ddlSession() {
  const client = await pool.connect();
  await client.query(`SET lock_timeout = '${DDL_LOCK_TIMEOUT}'`);
  // FIX-100: this connection holds the one lock on changing the database. If its machine vanishes, Postgres notices within
  // about a minute and lets the next process in, not after two hours.
  await client.query("SET tcp_keepalives_idle = 30; SET tcp_keepalives_interval = 10; SET tcp_keepalives_count = 3");
  return {
    client,
    async query(sql, params) {
      for (let attempt = 1; ; attempt++) {
        try { return await client.query(sql, params); }
        catch (e) {
          if (e.code !== "55P03" || attempt >= DDL_RETRIES) throw e;   // 55P03: lock_not_available
          console.warn(`[schema] a lock was busy (attempt ${attempt}); waiting so live reads go first`);
          await new Promise(r => setTimeout(r, Math.min(5000, 250 * attempt)));
        }
      }
    },
    async release() {
      const lost = await client.query("RESET lock_timeout; RESET tcp_keepalives_idle; RESET tcp_keepalives_interval; RESET tcp_keepalives_count").then(() => null, e => e);
      client.release(lost || undefined);   // FIX-100: a broken connection is closed, never handed to a reader
    },
  };
}
// SPLIT-2 end
// SPLIT-2 db.js piece 39

// Returns true when anything ran, false when this database already had it all (changeRecord.js, FIX-100).
async function initSchemaNow() {
  const ddl = await ddlSession();
  try { return await require("./changeRecord").bringUpToDate(ddl, { baseline: runSchemaInit, everyStart }); }
  finally {
    await ddl.release();
    await require("../shared/changedTables").loadTriggers(pool);   // LIVE-2: what each table's triggers write
  }
}
// At every start, after the changes and still holding the turn. The three tables and triggers first, so a new database's
// first start puts the org triggers and the lock on them too (FIX-100; before, that waited for its second).
async function everyStart(ddl) {
  // SCALE-5: smart moves' kept mark and nightly sweep days (server/smartMoves/marks.js). Never fails boot.
  await require("../smartMoves/marks").ensureSmartMoveTables(pool)
    .catch(err => console.error("[smart-move] tables not built (server continues):", err.message));
  // HONEST-3: the daily connection check's runs (server/connections/checks.js). Never fails boot.
  await require("../connections/checks").ensureCheckTable(pool)
    .catch(err => console.error("[connection-checks] table not built (server continues):", err.message));
  // SCALE-5: a new or returned job row NOTIFYs the worker (server/jobs/wake.js). Never fails boot.
  await require("../jobs/wake").ensureWakeTrigger(pool)
    .catch(err => console.error("[jobs] wake trigger not built (the worker polls instead):", err.message));
  // SCALE-2: the change triggers follow orgSummary.js, so every start brings them up to date (one read when nothing is missing).
  await require("../orgs/orgSummary").installTriggers(ddl);
  await lockDb(ddl);
}
// SPLIT-2 end
// SPLIT-2 db.js piece 40

// SECURE-3 · the database's own lock (server/admin/dbLock.js): RLS on every
// public table, nothing granted to Supabase's API roles. LAST, on every boot,
// so a table created since the last one is covered. A failure is loud and the
// server still boots: the API never depended on it, only a leaked key would.
async function lockDb(session) {
  try { await require("../admin/dbLock").lockPublicSchema(session); }
  catch (e) { console.error("[db-lock] CRITICAL: the database lock did not run:", e.message); }
}
// SPLIT-2 end
// SPLIT-2 db.js piece 41

// The baseline (FIX-100): closed. A new change is its own file in server/db/changes/. `pool` here is the init session above, not the module pool.
async function runSchemaInit(pool) {
// SPLIT-2 end
  await require("./ddl/part1").run(pool);
  await require("./ddl/part2").run(pool);
  await require("./ddl/part3").run(pool);
  await require("./ddl/part4").run(pool);
  await require("./ddl/part5").run(pool);
  await require("./ddl/part6").run(pool);
  await require("./ddl/onboard1").run(pool);   // ONBOARD-1: start links, signatures, staged imports
  await require("./ddl/part7").run(pool);
  await require("./ddl/onboard2").run(pool);   // ONBOARD-2: the onboarding board
  await require("./ddl/onboard3").run(pool);   // ONBOARD-3: the totals check, the first session, the day-one list
  await require("./ddl/sales1").run(pool);   // SALES-1: the sales CRM in /ops (no org_id, super-admin only)
  await require("./ddl/sales1b").run(pool);   // SALES-1 Part B: the sales mailbox, partners and payouts
  await require("./ddl/sales2").run(pool);   // SALES-2: prospect lists, fit, call mode, Do not contact, meetings
  await require("./ddl/sales2b").run(pool);   // SALES-2 Part B: cadences, partner referral links, customer referrals
  await require("./ddl/sales3").run(pool);   // SALES-3: quotes, their private links and signatures
  await require("./ddl/sales3b").run(pool);   // SALES-3 Part B: customer proof, nurture, customer bugs on /ops
  await require("./ddl/sales4").run(pool);   // SALES-4: calendar meetings, auto stage moves with Undo, EIN on sales orgs
  await require("./ddl/onboard4").run(pool);   // ONBOARD-4: the booking page and partner codes (no org_id)
  await require("./ddl/onboard4b").run(pool);   // ONBOARD-4 Part B: the guided setup and "Send it to us"
  await require("./ddl/book1").run(pool);   // BOOK-1: the time picked on /book
  await require("./ddl/onboard5").run(pool);   // ONBOARD-5: the ten-step setup page
  await require("./ddl/order1").run(pool);   // ORDER-1: the order on the close link, and its signature
  await require("./ddl/order2").run(pool);   // ORDER-2: a quote's billing (monthly or yearly), and the order that replaced an unsigned one
  await require("./ddl/order4").run(pool);   // ORDER-4: the Steward org a deal made, and the order's one-time sign-in key
  await require("./ddl/order5").run(pool);   // ORDER-5: her first password, the order form's fields on the signature, the one signed copy
  await require("./ddl/polish11").run(pool);   // POLISH-11: a volunteer status change keeps its Undo window
  await require("./ddl/safe2").run(pool);   // SAFE-2: Stripe's own answer to "can this account take a card"
  await require("./ddl/safe3").run(pool);   // SAFE-3: Stripe's refusal on the org, Mark sent batches
  await require("./ddl/safe4").run(pool);   // SAFE-4: who skipped a thank-you; a membership cancelled at term end
  await require("./ddl/money3thanks").run(pool);   // MONEY-3 item 6: why a draft left with its task; what a deceased mark retired
  await require("./ddl/members3").run(pool);   // MEMBERS-3: the one highlighted membership level
  await require("./ddl/close1").run(pool);   // CLOSE-1: the HubSpot deal a close link was minted for, and its notes
  await require("./ddl/landing6").run(pool);   // LANDING-6: "In their words" on the website, set on /ops (no org_id)
  await require("./ddl/fix74").run(pool);   // FIX-74 item 5: the first connection of each tool, per org (once)
// SPLIT-2 db.js piece 49
}
// SPLIT-2 end

// RACE-1: after the schema, changed or not, the unique indexes behind the
// write-once paths, built CONCURRENTLY (server/db/race1Indexes.js). Never fails boot.
async function initSchema() {
  const ran = await initSchemaNow();
  await require("./race1Indexes").ensureRace1Indexes(pool)
    .catch(err => console.error("[race1-indexes] not built (server continues):", err.message));
  // LIST-5: the Donors list's index, built in the background; boot never waits for it.
  const background = [require("./list5Indexes").ensureList5Indexes(pool)
    .catch(err => console.error("[list5-indexes] not built (server continues):", err.message))];
  // SPEED-6: the orgs on file before the gift-summary triggers are added up, in batches; boot never waits for it, and
  // until an org is done every read of it asks the gifts (server/money/giftSummary.js).
  require("../money/giftSummary").backfill()
    .catch(err => console.error("[gift-summary] backfill not finished (server continues; reads ask the gifts):", err.message));
  // SCALE-4: a gift's day (LEFT(date, 10)) indexed for retention's windows; boot never waits for it.
  background.push(require("./scale4Indexes").ensureScale4Indexes(pool)
    .catch(err => console.error("[scale4-indexes] not built (server continues):", err.message)));
  // FIX-80: the queue's waiting rows by org, and an import's events; boot never waits for them.
  background.push(require("./fix80Indexes").ensureFix80Indexes(pool)
    .catch(err => console.error("[fix80-indexes] not built (server continues):", err.message)));
  require("./orgScope").learn(pool).catch(err => console.error("[walls] tables not read (server continues, watching nothing until a later try works):", err.message));   // FIX-99
  // FIX-100: then the layout's fingerprint, for /health. Boot never waits for it.
  Promise.all(background).then(() => require("./layout").start(pool)).catch(err => console.error("[schema] layout:", err.message));
  return ran;
}
module.exports = { initSchema, runSchemaInit };
