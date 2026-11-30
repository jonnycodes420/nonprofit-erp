// server/db/ddl/builds/2026-11-29-types1.js · TYPES-1 item 2. THE SCHEMA REFUSES A STATE THAT CAN'T BE TRUE.
//
// The fleet found a soft credit stored as a received $300 gift, and a date
// typed into a gift's note. The reader now types every row once
// (shared/importRowKind.js); these rules make the database refuse the same
// mistakes from any writer, today's or tomorrow's:
//
//   · a gift's date is a real calendar day (YYYY-MM-DD) or NULL (undated),
//     never text such as "next Friday" or "2026-02-30";
//   · a soft or matching credit from a file is never a gifts row: it is a
//     gift_soft_credits row pointing at a gift (creditTypes.js lists the words).
//     A credit row typed by hand on the gift form (FIX-49) stays, kept out of
//     money by creditTypes.js NOT_CREDIT;
//   · a pledge is never a gifts row: a promise is not money until a gift pays it;
//   · a refund (a negative gift) points at the gift it refunds, in the same org,
//     and that gift is money received (above zero, not itself a refund);
//   · a pledge payment points at a pledge (pledge_id);
//   · a soft credit points at a gift that is money received.
//
// WHERE THEY HOLD: in the door that types every row before it writes (the one reader's commit,
// routes/sheetImport.js, sets steward.typed_import for its transaction): every rule. Everywhere: a
// pledge is never a gifts row. The other doors still write what they always have (the old mapper's
// unlinked refunds and credit rows, a hand-entered matching credit, legacy text dates that reports
// must still read); typing them is the next brief's, and the census counts their rows.
//
// Triggers, not CHECK constraints, so that a row already stored is never
// re-checked when an unrelated column changes (an UPDATE of thanked_at on an
// old row must not fail): each fires on INSERT and on an UPDATE of the columns
// it guards. The kind of a row (date, credit, pledge) is checked at once; its
// links (a refund's gift, a payment's pledge) when the transaction commits,
// because a writer may insert the row and point it in two statements. Nothing here changes a row. Rows stored before TYPES-1 that break a
// rule are counted by scripts/ops/types1-census.js (read-only).
//
// `pool` is part7's DDL session (schema.js ddlSession): a short lock_timeout
// and a retry, so a CREATE TRIGGER never queues in front of reads.
const { CREDIT_TYPES } = require("../../../money/creditTypes");

const CREDIT_LIST = CREDIT_TYPES.map(t => `'${t}'`).join(", ");

async function run(pool) {
  await pool.query(`CREATE OR REPLACE FUNCTION steward_iso_day(t TEXT) RETURNS BOOLEAN
    LANGUAGE plpgsql IMMUTABLE AS $$
    BEGIN
      IF t IS NULL OR t !~ '^\\d{4}-\\d{2}-\\d{2}$' THEN RETURN FALSE; END IF;
      RETURN to_char(to_date(t, 'YYYY-MM-DD'), 'YYYY-MM-DD') = t;
    EXCEPTION WHEN OTHERS THEN RETURN FALSE;
    END $$`);

  await pool.query(`CREATE OR REPLACE FUNCTION steward_gift_types() RETURNS TRIGGER
    LANGUAGE plpgsql AS $$
    DECLARE t TEXT := LOWER(TRIM(COALESCE(NEW.type, '')));
    DECLARE typed BOOLEAN := COALESCE(current_setting('steward.typed_import', true) = 'on', FALSE);   -- NULL in a session that never set it
    BEGIN
      IF NOT typed THEN
        IF t IN ('pledge', 'pledged') THEN
          RAISE EXCEPTION 'TYPES-1: a pledge is not a gift; it is a pledges row until a gift pays it' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END IF;
      IF NEW.date IS NOT NULL AND NEW.date <> '' AND NOT steward_iso_day(NEW.date) THEN   -- '' is an older writer's "no date"
        RAISE EXCEPTION 'TYPES-1: a gift''s date is a calendar day or nothing, not "%"', NEW.date USING ERRCODE = 'check_violation';
      END IF;
      IF t IN (${CREDIT_LIST}) THEN   -- the typed door; a hand-entered credit row (FIX-49) is kept out of money by NOT_CREDIT
        RAISE EXCEPTION 'TYPES-1: a soft or matching credit is not a gift; it is a gift_soft_credits row on the gift it credits' USING ERRCODE = 'check_violation';
      END IF;
      IF t IN ('pledge', 'pledged') THEN
        RAISE EXCEPTION 'TYPES-1: a pledge is not a gift; it is a pledges row until a gift pays it' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END $$`);
  await pool.query(`DROP TRIGGER IF EXISTS trg_gift_types ON gifts`);
  await pool.query(`CREATE TRIGGER trg_gift_types BEFORE INSERT OR UPDATE OF date, type ON gifts
    FOR EACH ROW EXECUTE FUNCTION steward_gift_types()`);

  // The links are checked when the transaction commits: an import writes a refund's row and then points it at its
  // gift, and links a payment to its pledge, inside one transaction. The row is read again as it stands at commit.
  // The credit and link rules hold inside the door that types every row (the one reader's commit sets
  // steward.typed_import for its transaction, routes/sheetImport.js). The old mapper still writes unlinked refunds and
  // credit rows by design, and rows from before MONEY-4 exist (FLOWS-14's orphans): the census lists those.
  await pool.query(`CREATE OR REPLACE FUNCTION steward_gift_links() RETURNS TRIGGER
    LANGUAGE plpgsql AS $$
    DECLARE g RECORD;
    DECLARE o RECORD;
    BEGIN
      IF current_setting('steward.typed_import', true) IS DISTINCT FROM 'on' THEN RETURN NULL; END IF;   -- not the typed door: no work at all
      SELECT id, org_id, amount, type, refund_of, pledge_id INTO g FROM gifts WHERE id = NEW.id;
      IF g.id IS NULL THEN RETURN NULL; END IF;   -- removed since
      IF LOWER(TRIM(COALESCE(g.type, ''))) IN ('pledge payment', 'pledge installment') AND g.pledge_id IS NULL THEN
        RAISE EXCEPTION 'TYPES-1: a pledge payment points at its pledge (pledge_id)' USING ERRCODE = 'check_violation';
      END IF;
      IF g.amount < 0 AND g.refund_of IS NULL THEN
        RAISE EXCEPTION 'TYPES-1: a refund points at the gift it refunds (refund_of)' USING ERRCODE = 'check_violation';
      END IF;
      IF g.refund_of IS NOT NULL THEN
        IF g.amount >= 0 OR g.refund_of = g.id THEN
          RAISE EXCEPTION 'TYPES-1: a refund is a negative row against another gift' USING ERRCODE = 'check_violation';
        END IF;
        SELECT id, amount, refund_of INTO o FROM gifts WHERE id = g.refund_of AND org_id IS NOT DISTINCT FROM g.org_id;
        IF o.id IS NULL OR o.amount <= 0 OR o.refund_of IS NOT NULL THEN
          RAISE EXCEPTION 'TYPES-1: a refund points at a gift received in this org (% is not one)', g.refund_of USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      RETURN NULL;
    END $$`);
  await pool.query(`DROP TRIGGER IF EXISTS trg_gift_links ON gifts`);
  await pool.query(`CREATE CONSTRAINT TRIGGER trg_gift_links AFTER INSERT OR UPDATE OF type, amount, refund_of, pledge_id ON gifts
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION steward_gift_links()`);

  await pool.query(`CREATE OR REPLACE FUNCTION steward_soft_credit_types() RETURNS TRIGGER
    LANGUAGE plpgsql AS $$
    DECLARE o RECORD;
    BEGIN
      IF current_setting('steward.typed_import', true) IS DISTINCT FROM 'on' THEN RETURN NEW; END IF;   -- the typed door (a merge's Undo puts back what it took)
      SELECT id, amount, refund_of INTO o FROM gifts WHERE id = NEW.gift_id AND org_id = NEW.org_id;
      IF o.id IS NULL OR o.amount <= 0 OR o.refund_of IS NOT NULL THEN
        RAISE EXCEPTION 'TYPES-1: a soft credit points at a gift received in this org (% is not one)', NEW.gift_id USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END $$`);
  await pool.query(`DROP TRIGGER IF EXISTS trg_soft_credit_types ON gift_soft_credits`);
  await pool.query(`CREATE TRIGGER trg_soft_credit_types BEFORE INSERT OR UPDATE OF gift_id, org_id ON gift_soft_credits
    FOR EACH ROW EXECUTE FUNCTION steward_soft_credit_types()`);
}

module.exports = { run };
