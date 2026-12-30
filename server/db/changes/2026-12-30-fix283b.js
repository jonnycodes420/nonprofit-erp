// server/db/changes/2026-12-30-fix283b.js · FIX-283. A GIFT THAT LANDS DURING AN ERASURE.
//
// Money that really moved is kept, on the erased record, with every word taken off it: an online gift, a monthly charge, a connected
// company's, a refund, a line of a file, a gift put back by Undo. A gift somebody is typing now has not been saved anywhere, so it
// is refused (ST410, server/erasure/refused.js) and she is told. Typed: saved by a person, just now, and naming no payment, file or
// connection it came from; a line of a bank slip is typed too, whatever deposit it is filed under.
// steward.looked_once: a file's batch asked for all its people at once, and holds them (server/erasure/lookedOnce.js, the only place that sets it).
// steward.from_file: these rows are a file's (the same place).
exports.run = async db => {
  await db.query(`CREATE OR REPLACE FUNCTION steward_erased_gift() RETURNS TRIGGER AS $fn$
    DECLARE gone timestamptz; moved boolean := TRUE;
    BEGIN
      IF TG_OP = 'UPDATE' THEN moved := NEW.donor_id IS DISTINCT FROM OLD.donor_id; END IF;
      IF moved THEN SELECT d.erased_at INTO gone FROM donors d WHERE d.id = NEW.donor_id FOR KEY SHARE;
      ELSE SELECT d.erased_at INTO gone FROM donors d WHERE d.id = NEW.donor_id; END IF;
      IF gone IS NULL THEN RETURN NEW; END IF;
      IF TG_OP = 'INSERT' AND NEW.amount > 0 AND NEW.created_at = transaction_timestamp()
         AND NEW.created_by IS NOT NULL AND NEW.created_by NOT LIKE 'system:%' AND NEW.created_by NOT LIKE 'key:%'
         AND current_setting('steward.from_file', true) IS DISTINCT FROM 'on' AND (NEW.import_id IS NULL OR NEW.idempotency_key LIKE 'deposit:%')
         AND NEW.stripe_payment_id IS NULL AND NEW.recurring_subscription_id IS NULL AND NEW.giving_source_id IS NULL
         AND NEW.external_id IS NULL AND NEW.read_from_vendor IS NULL AND NEW.refund_of IS NULL THEN
        RAISE EXCEPTION 'nothing can be added to an erased person''s record' USING ERRCODE = 'ST410', DETAIL = NEW.donor_id;
      END IF;
      RETURN jsonb_populate_record(NEW, steward_erased_words(to_jsonb(NEW), TG_ARGV[2]::jsonb));
    END $fn$ LANGUAGE plpgsql`);
  await db.query(`CREATE OR REPLACE TRIGGER trg_erased_saves_nothing BEFORE INSERT OR UPDATE OF donor_id, notes, memo, tribute_name, quid_pro_quo_desc, custom_fields, cheque_asset_id, refund_reason, property_description ON gifts
    FOR EACH ROW WHEN (current_setting('steward.looked_once', true) IS DISTINCT FROM 'on') EXECUTE FUNCTION steward_erased_gift('gift', 'donor_id',
      '{"notes":null,"memo":null,"tribute_name":null,"quid_pro_quo_desc":null,"custom_fields":{},"cheque_asset_id":null,"refund_reason":null,"property_description":null}')`);
};
