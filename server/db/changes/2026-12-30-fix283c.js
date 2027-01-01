// server/db/changes/2026-12-30-fix283c.js · FIX-283. A SAVE THAT LANDS DURING AN ERASURE, IN EVERY OTHER TABLE THAT NAMES A PERSON.
//
// One line a table: its rule, the column that names the person, and what the row holds in place of its words (2026-12-30-fix283.js has
// the functions; server/erasure/everyTable.js says why, table by table, and lists the ones with no rule). A table that keeps no
// words is not here. Each statement is saved by itself, so no two busy tables are held at once, and running the file twice is the same.
const PERSON = "Erased person", WORK = "Work for someone since erased", CLOSED = "Closed by Steward: this person was erased.";
const closing = { $else: "$now" };

const ONE = [
  // pledges and the timeline follow the money: see the functions
  ["interactions", "money", "donor_id", { note: null, metadata: "$strip", body_sealed: null, body_key_id: null }],
  // work: opened closed already (ERASE-2); here, the rest of its words, and an edit
  ["tasks", "blank", "donor_id", { title: WORK, notes: null, checklist: null, outcome: null, snooze_reason: null, reassign_note: null, voided_reason: null, done: 1, completed_at: closing, closed_reason: CLOSED }],
  ["threads", "blank", "donor_id", { next_step_label: WORK, draft_note: null, followon_type: null, followon_label: null, followon_due: null, closed_at: closing, close_kind: { $else: "dismissed" }, close_reason: CLOSED }],
  ["thank_you_drafts", "blank", "donor_id", { body: "", amount_note: null }],
  ["milestone_drafts", "blank", "donor_id", { subject: "", body: "" }],
  ["cultivation_plans", "blank", "donor_id", { field_date: null, end_reason: CLOSED }],

  // money that moved, and what it left on file
  ["fin_transactions", "blank", "donor_id", { description: "Gift", vendor_donor: PERSON, notes: null }],
  ["receipts", "blank", "donor_id", { sent_to: null, pdf_data: null, snapshot: { $less: ["donorAddress", "donorEmail", "customMessage"], $set: { donorName: PERSON } } }],
  ["payment_recovery_events", "blank", "donor_id", { detail: null }],
  ["pos_sales", "blank", "person_id", { buyer_name: null, buyer_email: null, buyer_phone: null }],
  ["gift_duplicate_questions", "blank", "donor_id", { sentence: "A gift like this one is on file already, for somebody since erased.", candidate: "$strip" }],
  ["gift_starts", "blank", "donor_id", { email: "", first_name: null, last_name: null }],
  ["auction_refund_flags", "blank", "donor_id", { payer_name: null, payer_email: null }],
  ["qbo_read_lines", "blank", "donor_id", { customer_name: null, memo: null, candidates: "$strip" }],
  ["insight_reviews", "blank", "donor_id", { row_data: "$strip", fin_prev: "$strip" }],
  ["capture_items", "blank", "donor_id", { read: "$strip", proposal: "$strip", headline: null, sentence: null, applied: "$strip" }],
  ["bookkeeping_customers", "blank", "donor_id", { customer_name: null }],
  ["auction_bidders", "blank", "donor_id", { name: PERSON, email: "", phone: null }],
  ["event_attendees", "blank", "donor_id", { name: PERSON, email: null, notes: null, dietary: null, recognition: null }],
  ["peer_fundraisers", "blank", "person_id", { name: PERSON, email: "", story: null, image_url: null, image_meta: null }],
  ["offline_recurring_plans", "skip", "donor_id", { notes: null }],
  ["recurring_proposals", "skip", "donor_id", {}],

  // what was sent, or was about to be
  ["journey_sends", "blank", "donor_id", { subject: null, reason: null, error: null }],
  ["auto_mail_sent", "blank", "donor_id", { subject: null, html: null }],
  ["campaign_recipients", "skip", "donor_id", { email: "" }],
  ["mail_blocked", "skip", "donor_id", { what: "An email to somebody since erased", subject: null, payload: {} }],
  ["agent_drafts", "skip", "donor_id", { subject: "", body: "", cites: null }],
  ["note_reminders", "skip", "donor_id", { talking_points: [] }],
  ["tribute_notices", "skip", "donor_id", { honouree_name: "", notify_name: null, notify_email: null, notify_address: null, body: "" }],
  ["video_thanks", "skip", "donor_id", {}],
  ["sequence_enrollments", "skip", "donor_id", { metadata: null, stop_reason: null, last_error: null }],
  ["sequence_sends", "skip", "donor_id", { subject: null, error: null }],
  ["journey_start_skips", "skip", "donor_id", { sentence: null }],
  ["grant_sends", "blank", "funder_donor_id", { subject: null, sent_to_name: null, sent_to_email: null }],

  // what is known about somebody
  ["person_changes", "skip", "donor_id", { before: {}, after: {} }],
  ["import_person_changes", "skip", "donor_id", { before: {}, after: null, theirs: null }],
  ["import_merges", "skip", "donor_id", { folded: {} }],
  ["custom_field_values", "skip", "donor_id", { value: null }],
  ["donor_address_history", "skip", "donor_id", { before: {}, after: null }],
  ["ncoa_moves", "skip", "donor_id", { words: null, old_address: {}, new_address: null }],
  ["name_fixes", "skip", "donor_id", { before_name: PERSON, before_spouse_name: null, after_name: PERSON, before_notes: null }],
  ["deceased_marks", "skip", "donor_id", { died_on: null, before_date: null }],
  ["donor_relationships", "skip", "donor_id_a,donor_id_b", { notes: null }],
  ["donor_materials", "skip", "donor_id", { file_name: "", file_url: null, file_data: null, notes: null }],
  ["interaction_attachments", "skip", "donor_id", { filename: "" }],
  ["donor_designations", "skip", "donor_id", {}],
  ["donor_account_links", "skip", "donor_id", { via_email: "" }],
  ["screening_results", "skip", "donor_id", { other_gifts: null, foundation_ties: null, business_affiliations: null }],
  ["public_filings", "skip", "donor_id", { ein: "", name: null, filing_url: null, source_url: null }],
  ["person_signals", "skip", "person_id", { facts: "$strip" }],
  ["survey_responses", "skip", "donor_id", { respondent_name: null, respondent_email: null, answers: {} }],
  ["email_marketing_activity", "skip", "donor_id", { email: null }],
  ["portal_audit_log", "skip", "donor_id", { email: null, ip: null, meta: null }],
  ["group_members", "skip", "donor_id", {}],
  ["portfolio_members", "skip", "donor_id", {}],
  ["care_plans", "skip", "donor_id", { goal: null }],
  ["opportunities", "skip", "donor_id", { name: null, notes: null, decline_reason: null }],
  ["planned_gifts", "skip", "donor_id", { notes: null }],
  ["moves", "skip", "donor_id", { description: "" }],
  ["home_week_five", "skip", "donor_id", { move: null }],
  ["agent_writes", "blank", "entity_id", { before_row: "$strip", after_row: "$strip", cites: "$strip" }],
  ["write_effects", "blank", "donor_id", { before: "$strip", after: "$strip", undo: "$strip", sentence: null }],
  ["workflow_runs", "blank", "donor_id", { actions_taken: "$strip" }],
  ["client_email_removals", "blank", "donor_id", { rows: "$strip" }],
  ["atlas_actions", "blank", "donor_id", { line: "Something for somebody since erased.", question: null, link: "$strip" }],
  ["meeting_effects", "blank", "donor_id", { prev_step: "$strip", moved_steps: "$strip" }],

  // volunteering
  ["volunteers", "blank", "donor_id", { name: PERSON, email: null, skills: null, employer: null, notes: null }],
  ["volunteer_records", "skip", "person_id", { availability: null }],
  ["volunteer_notes", "skip", "person_id", { body: "" }],
  ["volunteer_shifts", "skip", "person_id", { note: null }],
  ["volunteer_signups", "skip", "person_id", { note: null }],
  ["volunteer_group_members", "skip", "person_id", {}],
  ["volunteer_page_signups", "skip", "person_id", { availability: null, answers: null }],
  ["volunteer_qualifications", "skip", "person_id", { name: "" }],
  ["volunteer_credentials", "skip", "person_id", { reference: null, signature_name: null, signature_ip: null }],
  ["volunteer_applications", "skip", "person_id", { name: PERSON, email: "", phone: null, answers: null, availability: null }],
  ["volunteer_magic_links", "skip", "person_id", {}],
  ["supporter_links", "skip", "person_id", { email: "", requested_ip: null }],
  ["supporter_sessions", "skip", "person_id", {}],

  // what they said about their own email (FIX-123): an erasure deletes it
  ["email_asked_again", "skip", "donor_id", { emails: [], note: null }],
  ["email_said_no", "skip", "donor_id", {}],
];

// The name on these is typed for a whole household or a grant, so it is kept off a new row, or one just given to them, and an edit is left alone.
const NEW_ONLY = [
  ["households", "blank", "primary_donor_id", { name: "Household" }],
  ["grants", "blank", "funder_donor_id", { funder: PERSON, officer: null }],
];

// Rows that name several people: [table, rule, column, when nobody else is in it, when somebody is]
const MANY = [
  ["calendar_events", "out", "person_ids", { title: "Meeting with somebody since erased", note: null, next_step: null, location: null }, { title: "Meeting", note: null, next_step: null, location: null }],
  ["insight_outcomes", "out", "donor_ids", { reason: null }, { reason: null }],
  ["email_log", "out", "donor_ids", { donor_ids: [], subject: null }, { subject: null }],
  ["events_outbox", "keep", "donor_ids", { payload: "$strip" }, { payload: "$strip" }],
  ["print_names", "skip", "person_ids", { print_as: null }, { print_as: null }],
  // what somebody told Steward, in their own words, about everybody it names (server/atlas/toldWords.js has its other copies)
  ["voice_memos", "keep", "donor_ids", { text: "", read: {}, cards: [] }, { text: "", read: {}, cards: [] }],
];

const quoted = v => `'${(typeof v === "string" ? v : JSON.stringify(v)).replace(/'/g, "''")}'`;
const ONCE = " WHEN (current_setting('steward.looked_once', true) IS DISTINCT FROM 'on')";   // a file's batch: server/erasure/lookedOnce.js
const make = (db, table, columns, words, call, newOnly) => db.query(`CREATE OR REPLACE TRIGGER trg_erased_saves_nothing
  BEFORE INSERT OR UPDATE OF ${[...new Set([...columns.split(","), ...(newOnly ? [] : Object.keys(words))])].join(", ")} ON ${table} FOR EACH ROW${table === "interactions" ? ONCE : ""} EXECUTE FUNCTION ${call}`);

exports.outsideTransaction = true;
exports.run = async db => {
  // A pledge somebody types is refused, as a gift is. One a file, the books, a matching company or an event's page made is kept without its words.
  await db.query(`CREATE OR REPLACE FUNCTION steward_erased_pledge() RETURNS TRIGGER AS $fn$
    DECLARE gone timestamptz; moved boolean := TRUE;
    BEGIN
      IF TG_OP = 'UPDATE' THEN moved := NEW.donor_id IS DISTINCT FROM OLD.donor_id; END IF;
      IF moved THEN SELECT d.erased_at INTO gone FROM donors d WHERE d.id = NEW.donor_id FOR KEY SHARE;
      ELSE SELECT d.erased_at INTO gone FROM donors d WHERE d.id = NEW.donor_id; END IF;
      IF gone IS NULL THEN RETURN NEW; END IF;
      IF TG_OP = 'INSERT' AND NEW.import_id IS NULL AND NEW.matches_gift_id IS NULL AND NEW.created_at = transaction_timestamp()
         AND NEW.created_by IS NOT NULL AND NEW.created_by NOT LIKE 'system:%' AND NEW.created_by NOT LIKE 'key:%' THEN
        RAISE EXCEPTION 'nothing can be added to an erased person''s record' USING ERRCODE = 'ST410', DETAIL = NEW.donor_id;
      END IF;
      RETURN jsonb_populate_record(NEW, steward_erased_words(to_jsonb(NEW), TG_ARGV[2]::jsonb));
    END $fn$ LANGUAGE plpgsql`);
  await make(db, "pledges", "donor_id", { notes: null }, `steward_erased_pledge('pledge', 'donor_id', '{"notes":null}')`);
  for (const [table, rule, columns, words] of [...ONE, ...NEW_ONLY]) {
    const fn = columns === "donor_id" ? "steward_erased_donor_id" : columns === "person_id" ? "steward_erased_person_id" : "steward_erased_named";
    await make(db, table, columns, words, `${fn}('${rule}', '${columns}', ${quoted(words)})`, NEW_ONLY.some(x => x[0] === table));
  }
  for (const [table, rule, column, alone, any] of MANY) {
    await make(db, table, column, alone, `steward_erased_among('${rule}', '${column}', ${quoted(alone)}, ${quoted(any)})`);
  }

  // The log of changes is only ever added to, so a line written by a request that was on its way when somebody was erased says what was
  // done and to which record, and none of the words. Such a request can't be older than a quarter of an hour. The erasure's own line stays.
  // A line can name somebody under any key, in a list, or in its path, so everything in it that has the look of an id is asked about.
  await db.query(`CREATE OR REPLACE FUNCTION steward_erased_audit_line() RETURNS TRIGGER AS $fn$
    DECLARE gone timestamptz;
    BEGIN
      SELECT MAX(p.erased_at) INTO gone FROM (SELECT d.erased_at FROM donors d WHERE d.id = ANY (ARRAY(
          SELECT DISTINCT x FROM regexp_split_to_table(concat_ws(' ', NEW.entity_id, NEW.request_path, NEW.changes, NEW.before_fields, NEW.after_fields), '[^A-Za-z0-9_-]+') x
           WHERE length(x) BETWEEN 3 AND 79 AND x ~ '[0-9_-]')) ORDER BY d.id FOR KEY SHARE) p;
      IF gone IS NULL OR gone < NOW() - INTERVAL '15 minutes' OR NEW.request_path LIKE '%/erase' THEN RETURN NEW; END IF;
      NEW.entity_label := NULL; NEW.summary := NULL;
      NEW.changes := steward_without_words(NEW.changes); NEW.before_fields := steward_without_words(NEW.before_fields); NEW.after_fields := steward_without_words(NEW.after_fields);
      RETURN NEW;
    END $fn$ LANGUAGE plpgsql`);
  await db.query(`CREATE OR REPLACE TRIGGER trg_erased_audit_line BEFORE INSERT ON fin_audit_log FOR EACH ROW EXECUTE FUNCTION steward_erased_audit_line()`);
};
