// server/db/changes/2026-12-30-fix283.js · FIX-283. A SAVE THAT LANDS DURING AN ERASURE KEEPS NOTHING.
//
// The functions, and the rule on `donors`. The rule on `gifts` is 2026-12-30-fix283b.js, every other table 2026-12-30-fix283c.js,
// and what each table does, with why, is the list in server/erasure/everyTable.js.
//
// Each looks at the person the row names. FOR KEY SHARE waits for an erasure that is being saved and then reads it as saved
// (ERASE-2b); it is the lock a foreign key to donors takes anyway. An edit of a row that stays with the same person takes no lock:
// the erasure holds that very row by then, so an edit either finished before it and is cleared by it, or starts after it.
//
//   steward_erased_words(row, words)   what the row holds instead: { column: value }. In place of a value:
//       "$strip"            the column with every private word taken out of it, however deep (steward_without_words)
//       {"$else": v}        v where the column has nothing, else as it is ("$now" is this moment)
//       {"$less": [k..], "$set": {..}}   the column without those keys, and with those set where they were
//   steward_erased_donor_id / _person_id / _named   the same trigger for the column's name (the first two read it directly, as
//       they run on every row of an import; the last takes the names): (rule, columns, words)
//       skip    a new row, or one moved to them, is not saved. An edit keeps no words
//       blank   saved, without words
//       money   skip, unless the row belongs to a gift: then blank
//   steward_erased_among(rule, column, alone, any)   a row that names several people: they are taken out and it stays
//       (out), or they stay in it (keep) or it isn't saved (skip). `alone` when nobody else is in it, `any` when somebody is
exports.run = async db => {
  // Which names hold words: the ones listed below, and any that says so in itself (receipt_email, honoree_phone, touch_title). A name that
  // ends as an id, a time or a colleague does is not one, and neither is a number or a yes or no. An email address goes under any name.
  await db.query(`CREATE OR REPLACE FUNCTION steward_holds_words(k text, v jsonb) RETURNS boolean AS $fn$
    SELECT CASE jsonb_typeof(v) WHEN 'number' THEN k ~* '(phone|mobile|zip|postal)' WHEN 'boolean' THEN FALSE WHEN 'null' THEN FALSE
      ELSE (jsonb_typeof(v) = 'string' AND v #>> '{}' ~ '[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+')
        OR (k !~ '(_id|Id|_ids|Ids|_at|At|_on|_by|By|_type|Type|_kind|Kind|_hash)$'
            AND k ~* '(e_?mail|phone|mobile|address|street|postal|zip|birth|spouse|hono?u?ree|notif|tribute|salut|nick_?name|maiden|contact|file_?name|person_?name|donor_?name|customer_?name|payer|buyer|respondent|reason|note|memo|word|text|comment|message|story|descri|quote|transcript|about|skill|availab|goal|location|geocode|question|sentence|headline|title|label|funder|officer$|employer|occupation|reply|outcome|next_?step|billing_details|customer_details|shipping|photo|signature|recognition|dietary)') END
    $fn$ LANGUAGE sql IMMUTABLE`);

  await db.query(`CREATE OR REPLACE FUNCTION steward_without_words(j jsonb) RETURNS jsonb AS $fn$
    SELECT CASE jsonb_typeof(j)
      WHEN 'object' THEN COALESCE((SELECT jsonb_object_agg(e.key, CASE WHEN e.key = 'key' THEN e.value ELSE steward_without_words(e.value) END) FROM jsonb_each(j) e
        WHERE NOT steward_holds_words(e.key, e.value) AND NOT (e.key = ANY (ARRAY['notes','note','tribute','tribute_name','tributeName','honouree','honouree_name','quid_pro_quo_desc','body','about_them','story','message','dietary','recognition',
          'description','subject','draft_note','outcome','memo','name','first_name','last_name','firstName','lastName','fullName','full_name','middle_name','suffix','salutation','spouse_name','contact_name',
          'donorName','donor_name','personName','person_name','email','email2','donorEmail','donor_email','phone','mobile','address','address2','street','city','state','zip','employer',
          'payerName','payer_name','payerEmail','payer_email','buyer_name','buyer_email','buyer_phone','customer_name','vendor_donor','respondent_name','respondent_email',
          'title','line','sentence','headline','next_step_label','followon_label','close_reason','closed_reason','snooze_reason','reassign_note','refund_reason','property_description',
          'custom_fields','customFields','tags','cheque_asset_id','entity_label']))), '{}'::jsonb)
      WHEN 'array' THEN COALESCE((SELECT jsonb_agg(steward_without_words(x.v) ORDER BY x.n) FROM jsonb_array_elements(j) WITH ORDINALITY AS x(v, n) WHERE NOT steward_holds_words('', x.v)), '[]'::jsonb)
      ELSE j END
    $fn$ LANGUAGE sql IMMUTABLE`);

  await db.query(`CREATE OR REPLACE FUNCTION steward_erased_words(was jsonb, words jsonb) RETURNS jsonb AS $fn$
    DECLARE c text; v jsonb; r jsonb := '{}'::jsonb;
    BEGIN
      FOR c, v IN SELECT * FROM jsonb_each(words) LOOP
        IF v = '"$strip"'::jsonb THEN v := steward_without_words(was -> c);
        ELSIF jsonb_typeof(v) = 'object' AND v ? '$else' THEN
          v := CASE WHEN jsonb_typeof(was -> c) <> 'null' THEN was -> c WHEN v -> '$else' = '"$now"'::jsonb THEN to_jsonb(NOW()) ELSE v -> '$else' END;
        ELSIF jsonb_typeof(v) = 'object' AND v ? '$less' THEN
          v := CASE WHEN jsonb_typeof(was -> c) <> 'object' THEN was -> c
                    ELSE ((was -> c) - ARRAY(SELECT jsonb_array_elements_text(v -> '$less')))
                         || COALESCE((SELECT jsonb_object_agg(s.key, s.value) FROM jsonb_each(COALESCE(v -> '$set', '{}'::jsonb)) s WHERE was -> c ? s.key), '{}'::jsonb) END;
        END IF;
        r := r || jsonb_build_object(c, v);
      END LOOP;
      RETURN r;
    END $fn$ LANGUAGE plpgsql STABLE`);

  const one = (name, now, was, locked, plain) => db.query(`CREATE OR REPLACE FUNCTION ${name}() RETURNS TRIGGER AS $fn$
    DECLARE gone timestamptz; moved boolean := TRUE;
    BEGIN
      IF TG_OP = 'UPDATE' THEN moved := ${now} IS DISTINCT FROM ${was}; END IF;
      IF moved THEN ${locked} ELSE ${plain} END IF;
      IF gone IS NULL THEN RETURN NEW; END IF;
      IF moved AND (TG_ARGV[0] = 'skip' OR (TG_ARGV[0] = 'money' AND to_jsonb(NEW) ->> 'gift_id' IS NULL)) THEN RETURN NULL; END IF;
      RETURN jsonb_populate_record(NEW, steward_erased_words(to_jsonb(NEW), TG_ARGV[2]::jsonb));
    END $fn$ LANGUAGE plpgsql`);
  for (const c of ["donor_id", "person_id"]) {
    const look = `SELECT d.erased_at INTO gone FROM donors d WHERE d.id = NEW.${c}`;
    await one(`steward_erased_${c}`, `NEW.${c}`, `OLD.${c}`, `${look} FOR KEY SHARE;`, `${look};`);
  }
  const ids = row => `ARRAY(SELECT to_jsonb(${row}) ->> x FROM unnest(string_to_array(TG_ARGV[1], ',')) x)`;
  const any = `SELECT MAX(p.erased_at) INTO gone FROM (SELECT d.erased_at FROM donors d WHERE d.id = ANY (${ids("NEW")}) ORDER BY d.id`;
  await one("steward_erased_named", ids("NEW"), ids("OLD"), `${any} FOR KEY SHARE) p;`, `${any}) p;`);

  await db.query(`CREATE OR REPLACE FUNCTION steward_erased_among() RETURNS TRIGGER AS $fn$
    DECLARE everyone text[]; gone text[]; n jsonb := to_jsonb(NEW); patch jsonb;
    BEGIN
      IF jsonb_typeof(n -> TG_ARGV[1]) <> 'array' THEN RETURN NEW; END IF;
      everyone := ARRAY(SELECT jsonb_array_elements_text(n -> TG_ARGV[1]));
      IF TG_OP = 'UPDATE' AND to_jsonb(OLD) -> TG_ARGV[1] = n -> TG_ARGV[1] THEN
        gone := ARRAY(SELECT d.id FROM donors d WHERE d.id = ANY (everyone) AND d.erased_at IS NOT NULL);
      ELSE
        -- Every one of them is locked, and only then asked: a WHERE on erased_at would be read first, and would wait for nobody.
        SELECT COALESCE(array_agg(p.id) FILTER (WHERE p.erased_at IS NOT NULL), '{}') INTO gone
          FROM (SELECT d.id, d.erased_at FROM donors d WHERE d.id = ANY (everyone) ORDER BY d.id FOR KEY SHARE) p;
      END IF;
      IF cardinality(gone) = 0 THEN RETURN NEW; END IF;
      IF TG_ARGV[0] = 'skip' THEN RETURN NULL; END IF;
      IF everyone <@ gone THEN patch := steward_erased_words(n, TG_ARGV[2]::jsonb);
      ELSE
        patch := steward_erased_words(n, TG_ARGV[3]::jsonb);
        IF TG_ARGV[0] = 'out' THEN
          patch := patch || jsonb_build_object(TG_ARGV[1], (SELECT jsonb_agg(u.x ORDER BY u.i) FROM unnest(everyone) WITH ORDINALITY AS u(x, i) WHERE u.x <> ALL (gone)));
        END IF;
      END IF;
      RETURN jsonb_populate_record(NEW, patch);
    END $fn$ LANGUAGE plpgsql`);

  // The person's own row stays as the erasure left it. What may move is counted or worked out: totals, dates of gifts, scores, the
  // plan at Stripe, the marks that say no, the Trash. Any other column, one added next year included, can only be emptied.
  await db.query(`CREATE OR REPLACE FUNCTION steward_erased_row_stays_blank() RETURNS TRIGGER AS $fn$
    DECLARE o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW); back jsonb;
    BEGIN
      SELECT jsonb_object_agg(e.key, o -> e.key) INTO back FROM jsonb_each(n) e
       WHERE e.value IS DISTINCT FROM o -> e.key
         AND NOT (e.value IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb, '"[]"'::jsonb, '"{}"'::jsonb, 'false'::jsonb))
         AND NOT (e.key = 'name' AND e.value = '"Erased person"'::jsonb)
         AND NOT (e.key = ANY (ARRAY['updated_at','deleted_at','archived_at','archived_by','erased_at','status','stage','person_types','donor_type','in_pipeline','household_id',
           'total_giving','last_gift_amount','last_gift_date','gift_count','first_gift_date','imported_total','imported_gift_count','imported_first_gift_date','imported_last_gift_date',
           'imported_last_gift_amount','imported_through','imported_on','imported_import_id','imported_sustainer','imported_sustainer_amount','imported_sustainer_last_gift',
           'wealth_score','capacity_tier','score_confidence','score_last_updated','suggested_stage','volunteer_milestone_hours','is_sample','staged_import_id',
           'stripe_customer_id','stripe_subscription_id','stripe_subscription_status','do_not_contact','do_not_solicit','do_not_mail','do_not_email','do_not_call',
           'auto_email','auto_email_by','auto_email_by_name','auto_email_at','auto_email_never','email_unreachable','email_unreachable_at','address_unmailable','address_unmailable_at','phone_unreachable']));
      IF back IS NULL THEN RETURN NEW; END IF;
      RETURN jsonb_populate_record(NEW, back);
    END $fn$ LANGUAGE plpgsql`);
  await db.query(`CREATE OR REPLACE TRIGGER trg_erased_row_stays_blank BEFORE UPDATE ON donors FOR EACH ROW
    WHEN (OLD.erased_at IS NOT NULL AND NEW.erased_at IS NOT NULL) EXECUTE FUNCTION steward_erased_row_stays_blank()`);
};
