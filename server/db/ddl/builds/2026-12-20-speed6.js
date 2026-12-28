// server/db/ddl/builds/2026-12-20-speed6.js · SPEED-6. EACH PERSON'S GIVING, ADDED UP ONCE, WHEN THE GIFT IS WRITTEN.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here: the backfill
// and the nightly check are server/money/giftSummary.js.
//
// donor_gift_summary is a cache of the gifts table, one row per person who has a gift row, holding only what the Donors
// list, its counts and Room to give read: the money that counts in Lifetime (money.js MONEY), the gifts counted
// (giftCount.js COUNTED, for the average gift Room to give says "usually gives") and the last kept gift's day (the lapse
// counts' LAST). A gift is counted only from the day it is money, so money_next says when either would change. Each is "as of" a day, with the next day on which it would change, because both rules read today: a
// scheduled gift counts from its day on. A read uses the row only while its day still holds (giftSummary.js VALID) and
// otherwise asks the gifts, so the answer is always the gifts table's.
//
// ONE WRITER. steward_gift_summary_refresh() recomputes a set of people from their gifts. It is called by three
// statement triggers on gifts (insert, update, delete), so every door that writes a gift (recordGift, the two old-gift
// import routes, sample data, the webhook branch, edit, refund, void, delete, undo, merge, erasure, and any fixture)
// changes the summary inside its own transaction, and none can skip it. The rows are made or locked, in one order, and then
// recomputed in a statement of their own, so a writer waiting on another sees that one's committed gifts.
//
// The SQL is built from the rules' own text (shared/numbers/money.js, countsInTotals.js, giftCheck.js, creditTypes.js),
// and boot replaces the function each time, so a rule that changes changes the summary with it.

// The columns a gift row's change must touch to move either figure; any other update (a thank-you stamp) is not one.
const WATCHED = ["org_id", "donor_id", "amount", "type", "date", "scheduled_on", "refunded_in_full", "amount_asked_at", "amount_confirmed_at"];
// The further columns Room to give reads from a gift (server/wealth/prospect.js loadFacts): a change to one of them stamps the
// person's row `touched` without recounting their money, so the kept room ranks (server/wealth/roomCache.js) recompute them.
const ROOM_ONLY = ["fund_id", "campaign_id", "campaign", "payment_method", "match_employer_id", "recurring_subscription_id"];
// FIX-140: the further columns Drift reads from a gift, to know a pledge payment (shared/numbers/driftKeptSql.js GIFTS_READ).
// They stamp `touched` the same way, so a kept Drift answer from before the change is not used. Room to give looks at those
// few people again too, which changes nothing.
const DRIFT_ONLY = ["notes", "pledge_id"];

// The recompute and its keys live with the counting rules they are built from (shared/numbers/giftSummarySql.js).
const { AGGREGATE, KEYS } = require("../../../../shared/numbers/giftSummarySql");

async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS donor_gift_summary (
    org_id TEXT NOT NULL,
    donor_id TEXT NOT NULL,
    as_of TEXT COLLATE "C",
    money NUMERIC NOT NULL DEFAULT 0,
    gift_count INT NOT NULL DEFAULT 0,
    money_next TEXT,
    kept_last TEXT COLLATE "C",
    kept_next TEXT COLLATE "C",
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (org_id, donor_id))`);
  await pool.query(`ALTER TABLE donor_gift_summary ADD COLUMN IF NOT EXISTS gift_count INT NOT NULL DEFAULT 0`);   // SPEED-6's own second day
  // the transaction that last changed any of this person's gifts in a column Room to give (roomCache.js) or Drift (driftKeptSql.js) reads
  await pool.query(`ALTER TABLE donor_gift_summary ADD COLUMN IF NOT EXISTS touched XID8`);
  // An org whose people were on file before the triggers existed, until the backfill has added them up. While its row is
  // here, every read of that org asks the gifts (giftSummary.js ready).
  await pool.query(`CREATE TABLE IF NOT EXISTS gift_summary_pending (org_id TEXT PRIMARY KEY, since TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  // Once, the day the triggers were first made: the backfill reads it to know the orgs that came before.
  await pool.query(`CREATE TABLE IF NOT EXISTS gift_summary_installed (id INT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT NOW(), CHECK (id = 1))`);
  // The nightly check's runs and each fix it made (a drift is a bug; the fleet reads these).
  await pool.query(`CREATE TABLE IF NOT EXISTS gift_summary_checks (id BIGSERIAL PRIMARY KEY, ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    orgs INT NOT NULL DEFAULT 0, people INT NOT NULL DEFAULT 0, fixed INT NOT NULL DEFAULT 0, rolled INT NOT NULL DEFAULT 0, ms INT)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS gift_summary_fixes (id BIGSERIAL PRIMARY KEY, check_id BIGINT, fixed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    org_id TEXT NOT NULL, donor_id TEXT NOT NULL, col TEXT NOT NULL, stored TEXT, fresh TEXT)`);

  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_gift_summary_refresh(p_org TEXT[], p_donor TEXT[]) RETURNS INTEGER AS $fn$
    DECLARE n INTEGER;
    BEGIN
      INSERT INTO donor_gift_summary (org_id, donor_id)
        SELECT k.o, k.d FROM (${KEYS("p_org", "p_donor")}) k ORDER BY k.o, k.d
        -- FIX-147: makes the row, or locks the one already there without writing it. Made and then locked in two steps, a row
        -- another save deleted in between (the person's only gift removed as this one is added) was gone, and nobody made it again.
        ON CONFLICT (org_id, donor_id) DO UPDATE SET touched = donor_gift_summary.touched WHERE false;
      WITH k AS (${KEYS("p_org", "p_donor")}), a AS (${AGGREGATE})
      UPDATE donor_gift_summary s
         SET touched = pg_current_xact_id(), as_of = a.as_of, money = a.money, gift_count = a.gift_count, money_next = a.money_next, kept_last = a.kept_last, kept_next = a.kept_next, updated_at = NOW()
        FROM a WHERE s.org_id = a.org_id AND s.donor_id = a.donor_id;
      GET DIAGNOSTICS n = ROW_COUNT;
      -- a person with no gift rows left holds no row (as before their first gift), so undoing every gift leaves nothing behind
      DELETE FROM donor_gift_summary s
        WHERE (s.org_id, s.donor_id) IN (SELECT u.o, u.d FROM unnest(p_org, p_donor) AS u(o, d))
          AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = s.org_id AND g.donor_id = s.donor_id);
      RETURN n;
    END $fn$ LANGUAGE plpgsql`);

  const changed = WATCHED.map(c => `o.${c} IS DISTINCT FROM n.${c}`).join(" OR ");
  const stampOnly = [...ROOM_ONLY, ...DRIFT_ONLY].map(c => `o.${c} IS DISTINCT FROM n.${c}`).join(" OR ");
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_gift_summary_trigger() RETURNS TRIGGER AS $fn$
    DECLARE ko TEXT[]; kd TEXT[];
    BEGIN
      IF TG_OP = 'INSERT' THEN
        SELECT array_agg(x.org_id), array_agg(x.donor_id) INTO ko, kd FROM (SELECT DISTINCT org_id, donor_id FROM gs_new) x;
      ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(x.org_id), array_agg(x.donor_id) INTO ko, kd FROM (SELECT DISTINCT org_id, donor_id FROM gs_old) x;
      ELSE
        SELECT array_agg(x.org_id), array_agg(x.donor_id) INTO ko, kd FROM (
          SELECT o.org_id, o.donor_id FROM gs_old o JOIN gs_new n ON n.id = o.id WHERE ${changed}
          UNION
          SELECT n.org_id, n.donor_id FROM gs_old o JOIN gs_new n ON n.id = o.id WHERE ${changed}) x;
      END IF;
      IF ko IS NOT NULL THEN
        PERFORM steward_gift_summary_refresh(ko, kd);
      END IF;
      IF TG_OP = 'UPDATE' THEN
        UPDATE donor_gift_summary s SET touched = pg_current_xact_id()
          FROM (SELECT DISTINCT n.org_id, n.donor_id FROM gs_old o JOIN gs_new n ON n.id = o.id WHERE NOT (${changed}) AND (${stampOnly})) x
         WHERE s.org_id = x.org_id AND s.donor_id = x.donor_id;
      END IF;
      RETURN NULL;
    END $fn$ LANGUAGE plpgsql`);

  for (const [name, ev, ref] of [["trg_gift_summary_ins", "INSERT", "NEW TABLE AS gs_new"],
    ["trg_gift_summary_upd", "UPDATE", "OLD TABLE AS gs_old NEW TABLE AS gs_new"],
    ["trg_gift_summary_del", "DELETE", "OLD TABLE AS gs_old"]]) {
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = '${name}' AND tgrelid = 'gifts'::regclass) THEN
        CREATE TRIGGER ${name} AFTER ${ev} ON gifts REFERENCING ${ref} FOR EACH STATEMENT EXECUTE FUNCTION steward_gift_summary_trigger();
      END IF;
    END $$`);
  }
}

module.exports = { run, AGGREGATE, KEYS, WATCHED, ROOM_ONLY, DRIFT_ONLY };
