// server/erasure/personTables.js · FIX-241. WHERE A PERSON IS, AND WHAT ERASING AND EXPORTING DO ABOUT IT. ONE LIST.
//
// Both halves of server/donors/personData.js read this file: erasePerson does what it says, and exportPerson puts what it says in the
// copy of somebody's data. So the two can't disagree about where a person is.
//
//   PEOPLE   every table with a column that points at a person: [erasing, column, the copy, why]
//     erasing  delete   their rows go, in the order of this list
//              clear    the row stays and its words go: the table's own trigger says which (everyTable.js, trg_erased_saves_nothing), and
//                       ALSO below names what the trigger doesn't look at
//              own      a step of its own: where it is, is the reason
//              keep     it stays, with the reason: nothing but ids, amounts and dates
//     column   "a|b" either of two; "x[]" a list of people; "x{}" a list kept as JSON; "x:table" only on rows about a person
//     the copy the group it is in (personCopy.js), or "no: " and the reason
//   ADDRESS  tables that know somebody by an address and not by an id: their rows go by it
//   STAY     rows of a "delete" table that stay without a word of theirs, and why
//   UNDER    tables with no organization of their own, known by the row above them, with words in them
//   WORDS    where somebody else's row may name them in words: the name and the addresses become "an erased person" (eraseWords.js)
//   NOBODY   tables with an email, a phone or a name that isn't a donor's, and whose it is
//   OURS     columns of the tables above whose words are Steward's or the organization's own, never the person's
//
// A NEW TABLE THAT CAN NAME A PERSON GOES ON THIS LIST IN THE SAME PULL REQUEST. missing() reads the database and says what isn't on it, or
// is on it and gone; tests/trust2-erase.test.js fails on any answer, and puts one made-up person in every table here to see them leave.
"use strict";

const ERASED = require("../../shared/numbers/giftPerson").STORED_ERASED_NAME;
const UNDO = "no: a second copy, kept for Undo, of what is listed in its own place";
const SAME = "no: worked out from what is listed already";
const IDS = "only ids, amounts and dates";

const PEOPLE = {
  // ── gone. Tasks before threads: a next step's delete takes its mirrored task with it, and the record of the erasure counts both ──
  interaction_attachments: ["delete", "donor_id", "files"],
  interactions: ["delete", "donor_id", "notesEmailsAndMeetingsLogged"],
  tasks: ["delete", "donor_id", "tasks"],
  threads: ["delete", "donor_id", "nextSteps"],
  thank_you_drafts: ["delete", "donor_id", "thankYous"],
  milestone_drafts: ["delete", "donor_id", "milestoneLetters"],
  agent_drafts: ["delete", "donor_id", "draftedEmails"],
  note_reminders: ["delete", "donor_id", "noteReminders"],
  moves: ["delete", "donor_id", "moves"],
  custom_field_values: ["delete", "donor_id", "customFields"],
  donor_materials: ["delete", "donor_id", "filesOnTheRecord"],
  campaign_recipients: ["delete", "donor_id", "campaignEmails"],
  email_marketing_activity: ["delete", "donor_id", "emailToolActivity"],
  tribute_notices: ["delete", "donor_id", "tributeLetters"],
  opportunities: ["delete", "donor_id", "asks"],
  planned_gifts: ["delete", "donor_id", "plannedGifts"],
  portfolio_members: ["delete", "donor_id", "lists"],
  care_plans: ["delete", "donor_id", "plansOfCare"],
  donor_designations: ["delete", "donor_id", "designations"],
  cultivation_plans: ["delete", "donor_id", "journeys"],
  reconnect_sends: ["delete", "donor_id", "reconnectEmails"],
  sequence_enrollments: ["delete", "donor_id", "sequences"],
  sequence_sends: ["delete", "donor_id", "sequenceEmails"],
  import_merges: ["delete", "donor_id", UNDO],
  donor_account_links: ["delete", "donor_id", "givingAccount"],
  portal_audit_log: ["delete", "donor_id", "givingAccountVisits"],
  donor_address_history: ["delete", "donor_id", "addressesBefore"],
  ncoa_moves: ["delete", "donor_id", "addressesFromThePostOffice"],
  deceased_marks: ["delete", "donor_id", "deceasedMarks"],
  screening_results: ["delete", "donor_id", "screeningResults"],
  public_filings: ["delete", "donor_id", "publicFilings"],
  video_thanks: ["delete", "donor_id", "videoThankYous"],
  recurring_proposals: ["delete", "donor_id", "changesOffered"],
  home_week_five: ["delete", "donor_id", "suggestedCalls"],
  journey_start_skips: ["delete", "donor_id", "journeysNotStarted"],
  email_asked_again: ["delete", "donor_id", "optOuts"],
  email_said_no: ["delete", "donor_id", "optOuts"],
  mail_blocked: ["delete", "donor_id", "emailsHeld"],
  group_members: ["delete", "donor_id", "groups"],
  donor_relationships: ["delete", "donor_id_a|donor_id_b", "relationships"],
  volunteer_notes: ["delete", "person_id", "volunteerNotes"],
  volunteer_signups: ["delete", "person_id", "volunteerSignUps"],
  volunteer_group_members: ["delete", "person_id", "volunteerGroups"],
  volunteer_credentials: ["delete", "person_id", "volunteerCredentials"],
  volunteer_qualifications: ["delete", "person_id", "volunteerQualifications"],
  volunteer_magic_links: ["delete", "person_id", "no: a way in for them"],
  supporter_links: ["delete", "person_id", "no: a way in for them"],
  supporter_sessions: ["delete", "person_id", "no: a way in for them"],
  volunteer_records: ["delete", "person_id", "volunteerRecord"],
  volunteer_page_signups: ["delete", "person_id", "volunteerPageAnswers"],
  volunteers: ["delete", "donor_id", "volunteerListFromAFile"],
  atlas_actions: ["delete", "donor_id", "whatStewardDid"],
  write_effects: ["delete", "donor_id", UNDO],
  client_email_removals: ["delete", "donor_id", UNDO],
  agent_writes: ["delete", "entity_id", UNDO],
  custom_field_events: ["delete", "entity_id", "changesToCustomFields"],
  donor_scores: ["delete", "donor_id", "scores"],
  donor_rhythm: ["delete", "donor_id", "givingRhythm"],
  donor_drift: ["delete", "donor_id", SAME],

  // ── the money, and what has to stay beside it: without a word of theirs ──
  gifts: ["clear", "donor_id", "gifts"],
  pledges: ["clear", "donor_id", "pledges"],
  fin_transactions: ["clear", "donor_id", "no: the ledger line of a gift that is listed"],
  receipts: ["clear", "donor_id", "receipts"],
  payment_recovery_events: ["clear", "donor_id", "failedPayments"],
  pos_sales: ["clear", "person_id", "salesAtTheRegister"],
  gift_duplicate_questions: ["clear", "donor_id", "paymentsAskedAbout"],
  gift_starts: ["clear", "donor_id", "giftsStarted"],
  auction_bidders: ["clear", "donor_id", "auctionBids"],
  auction_refund_flags: ["clear", "donor_id", "auctionRefunds"],
  offline_recurring_plans: ["clear", "donor_id", "plansPaidByCheck"],
  qbo_read_lines: ["clear", "donor_id", "linesReadFromTheBooks"],
  bookkeeping_customers: ["clear", "donor_id", "nameInTheBooks"],
  insight_reviews: ["clear", "donor_id", UNDO],
  capture_items: ["clear", "donor_id", "checksAndPapersScanned"],
  event_attendees: ["clear", "donor_id", "events"],
  peer_fundraisers: ["clear", "person_id", "fundraisingPages"],
  grants: ["clear", "funder_donor_id", "grants"],
  grant_sends: ["clear", "funder_donor_id", "sentToThemForAGrant"],
  volunteer_shifts: ["clear", "person_id", "volunteerHours"],
  auto_mail_sent: ["clear", "donor_id", "automaticEmails"],
  workflow_runs: ["clear", "donor_id", "rulesThatRan"],
  meeting_effects: ["clear", "donor_id", UNDO],
  recurring_subscriptions: ["clear", "donor_id", "recurringGifts"],
  name_fixes: ["clear", "donor_id", "namesBefore"],   // the row stays, so an Undo of the batch says one of them is left as it is now
  volunteer_groups: ["clear", "contact_person_id", "no: the group's own name; that they are its contact is in volunteerGroups when they are in it"],

  // ── rows that name several people ──
  insight_outcomes: ["clear", "donor_ids[]", "suggestionsAnswered"],
  email_log: ["clear", "donor_ids[]", "emailsSent"],
  events_outbox: ["clear", "donor_ids[]", "no: work waiting to follow a change that is listed; it goes a week after it is done"],
  calendar_events: ["own", "person_ids[]", "meetingsFromCalendars", "personData.js: they leave the meeting, and one with nobody else in it goes"],
  voice_memos: ["own", "donor_ids{}", "voiceMemos", "server/atlas/erase.js: one only about them goes; one about others too keeps the others"],
  print_names: ["own", "person_ids[]", "printedInTheAnnualReport", "server/reports/printNames.js"],

  // ── a step of its own ──
  donors: ["own", "id", "profile", "personData.js: the name becomes the one an erased record has, and DONOR_BLANK below is emptied"],
  donor_merges: ["own", "kept_id|merged_id", "recordsMergedIntoTheirs", "server/erasure/family.js: the two ids and the list of rows moved stay"],
  person_changes: ["own", "donor_id", "changesToTheRecord", "personData.js: after the last write to the record, so nothing follows it in"],
  import_person_changes: ["own", "donor_id", "changesFromAFile", "personData.js: the same"],
  person_signals: ["own", "person_id", "whatHappened", "server/core/signals.js"],
  survey_responses: ["own", "donor_id", "surveyAnswers", "server/outreach/surveyErase.js: theirs, and one typed with their address"],
  volunteer_applications: ["own", "person_id", "volunteerApplications", "personData.js: theirs, and one sent from their address"],
  journey_sends: ["own", "donor_id", "journeyEmails", "personData.js: one not sent yet goes; a sent one keeps its day"],
  households: ["own", "primary_donor_id", "household", "server/erasure/home.js: named after whoever stays"],
  gift_bookkeeping_syncs: ["own", "sent_donor_id", "no: the copy of a gift that went to QuickBooks or Xero", "server/qbo/erase.js: by their gifts, as a refused one has no person on it"],
  import_file_rows: ["own", "donor_id", "no: which line of a file a listed gift came from", "server/imports/migrations/ledger.js"],

  // ── nothing of theirs but an id ──
  erasure_records: ["keep", "person_id", "no: there is one only once they are erased", "the proof that somebody was erased: numbers, a day and who of the staff"],
  donor_gift_summary: ["keep", "donor_id", SAME, IDS],
  gift_summary_fixes: ["keep", "donor_id", SAME, "two amounts, before and after a check"],
  gift_soft_credits: ["keep", "donor_id", "softCredits", "an amount of a gift that is kept, and a role from a fixed list"],
  giving_recurring: ["keep", "donor_id", "recurringGiftsElsewhere", "an amount, its dates and the company's own reference"],
  recurring_change_log: ["keep", "donor_id", "recurringGiftChanges", "two amounts, and which of the staff changed them"],
  memberships: ["keep", "donor_id", "memberships", "a level, its dates and the gift that paid for it"],
  auction_items: ["keep", "donor_id", "auctionItemsGiven", "the thing being sold; its words are about the thing, and their name is taken out of them (WORDS)"],
  onboard_snapshots: ["keep", "donor_id", SAME, "a state and an amount on one day"],
  client_marks: ["keep", "donor_ids{}", "no: ids, for Undo", "ids, for Undo"],
  privacy_holds: ["keep", "donor_id", "no: that a note was held back, which staff decide", "ids and a kind from a fixed list"],
  group_crossings: ["keep", "donor_id", "no: ids, so a group isn't counted twice", "ids and a date"],
  group_sweep_seen: ["keep", "donor_id", "no: ids, so a group isn't counted twice", "ids and a date"],
  insight_shown: ["keep", "donor_ids[]", "no: that a suggestion was on a screen", "ids and a date"],
  reengage_snapshots: ["keep", "people{}", "no: who was on a list on one day", "ids and a date"],
  mail_reply_steps: ["keep", "donor_id", "no: ids, so a reply isn't answered twice", "ids"],
  mail_skips: ["keep", "donor_id", "no: ids, so an email isn't offered twice", "ids and a date"],
  readout_events: ["keep", "donor_id", "no: what staff pressed in a reading", "ids and what was pressed"],
  campaign_sends: ["keep", "people{}", "no: who a campaign goes to, so one that was cut off goes on to the rest", "ids, and a reason from a fixed list; the words are the organization's own"],
  journey_batches: ["keep", "donor_ids{}", "no: ids of one press, for its Undo", "ids and counts; the template's name is the organization's"],
};

// A second column of a table above that points at a person too. "table.column": what an erasure does about somebody it names.
const SECOND = {
  "gifts.tribute_donor_id": "somebody else's gift in honor of them: the id stays, and their name leaves its words",
  "gifts.match_employer_id": "the employer that matches somebody else's gift: an id",
  "campaign_recipients.greeted_donor_id": "who an email to somebody else greeted: an id",
  "name_fixes.created_donor_id": "the record made when a couple's was split: an id, and their name leaves the other's words",
  "calendar_events.candidate_ids": "who a meeting might have been with: ids",
  "print_names.told_person_ids": "server/reports/printNames.js", "print_names.speaks_for_person_ids": "server/reports/printNames.js",
};

// What "clear" does besides the table's own trigger. SQL, for the rows that are theirs.
const ALSO = {
  event_attendees: "guest_of = NULL, table_label = NULL, transferred_from = NULL",
  auction_bidders: "token_hash = 'erased-' || id",
  peer_fundraisers: "slug = 'page-' || substr(md5(random()::text || id), 1, 12), edit_token = NULL, edit_token_hash = NULL",
  capture_items: "file_name = NULL, ai = NULL, skip_reason = NULL, asset_id = NULL",
  grants: `funder = '${ERASED}', officer = NULL`,
  pos_sales: "lines = steward_without_words(lines)",
  name_fixes: `before_name = '${ERASED}', after_name = '${ERASED}', before_spouse_name = NULL, before_notes = NULL`,
  volunteer_groups: "contact_person_id = NULL",
  // A plan that is still charging needs its card's four figures for whoever stops it (FIX-161). One that is over doesn't.
  recurring_subscriptions: "card_payment_method_id = CASE WHEN ~over THEN NULL ELSE card_payment_method_id END, card_brand = CASE WHEN ~over THEN NULL ELSE card_brand END, card_last4 = CASE WHEN ~over THEN NULL ELSE card_last4 END"
    .replace(/~over/g, "(canceled_at IS NOT NULL OR status IN ('canceled', 'cancelled', 'ended', 'incomplete_expired'))"),
  insight_reviews: "roles_prev = steward_without_words(roles_prev)",
};

// The column "clear" writes back as it is, so the table's trigger looks at the row. A word of the row and not the id where other work starts
// from a changed id.
const TOUCH = { gifts: "notes", pledges: "notes", fin_transactions: "notes", receipts: "sent_to" };
const touch = t => { const c = TOUCH[t] || listOf(PEOPLE[t][1])[0]; return new RegExp(`(^|, )${c} =`).test(ALSO[t] || "") ? null : `${c} = ${c}`; };

// The donors columns that describe the person: emptied. Every other column of that table is in DONOR_KEPT with its reason, or the check fails.
const DONOR_BLANK = ["file_name_as_written", "email", "email2", "phone", "mobile", "address", "address2", "city", "state", "zip", "country", "county",
  "notes", "about_them", "employer", "middle_name", "suffix", "salutation", "spouse_name", "contact_name", "latitude", "longitude",
  "geocode_key", "geocoded_at", "geocode_status", "geocode_provider", "photo_asset_id", "photo_source_url",
  "photo_fetch_status", "photo_fetch_error", "score_rationale", "wealth_screen_source", "wealth_screen_rating",
  "wealth_screen_capacity", "wealth_screen_date", "wealth_rating", "wealth_rating_set_at", "wealth_rating_set_by", "wealth_rating_set_by_name",
  "birth_month", "birth_day", "birth_year", "deceased_date", "deceased_note", "funder_ein", "funder_interests", "funder_notes", "external_donor_id",
  "external_household_id", "email_unreachable_reason", "address_unmailable_reason", "phone_unreachable_reason", "marks_kept", "marks_kept_at",   // FIX-104
  // GIVE-2 §4: the saved card goes too. It is not a card number, but it points at one: with it, anybody who knows the address could ask
  // for a one-tap link and charge it. The card itself is on the organization's own Stripe account and is theirs to remove there.
  "express_pm_id", "express_pm_brand", "express_pm_last4", "express_pm_saved_at"];
const DONOR_KEPT = {
  "set by the erasure": ["name", "tags", "custom_fields", "external_donor_ids", "erased_at"],
  "ids": ["id", "org_id", "household_id", "created_import_id", "imported_import_id", "staged_import_id", "volunteer_import_id"],
  "counted from the gifts": ["total_giving", "last_gift_amount", "last_gift_date", "gift_count", "first_gift_date", "wealth_score", "capacity_tier", "score_confidence", "score_last_updated", "suggested_stage"],
  "giving from before Steward, counted in the books": ["imported_total", "imported_gift_count", "imported_first_gift_date", "imported_last_gift_date", "imported_last_gift_amount", "imported_through",
    "imported_source", "imported_on", "imported_sustainer", "imported_sustainer_amount", "imported_sustainer_last_gift"],
  "a plan still running at Stripe, needed to stop it": ["stripe_customer_id", "stripe_subscription_id", "stripe_subscription_status"],
  "a word from Steward's own list, a yes or no, or a number": ["list_marks", "status", "stage", "kind", "donor_type", "person_types", "in_pipeline", "is_sample", "deceased", "deceased_remind", "deceased_marked_at", "planned_giving", "board_member", "is_client",
    "do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call", "email_unreachable", "email_unreachable_at", "address_unmailable", "address_unmailable_at", "phone_unreachable",
    "auto_email", "auto_email_at", "auto_email_never", "volunteer_milestone_hours", "funder_type", "funder_award_min", "funder_award_max", "funder_cycle", "funder_due_months"],
  "which of the staff, and when": ["list_marks_at", "created_at", "updated_at", "created_by", "created_by_name", "deleted_at", "archived_at", "archived_by", "assigned_to", "assigned_to_name", "assigned_by", "assigned_by_name", "assigned_at",
    "pending_assignee_invite_id", "pending_assignee_name", "auto_email_by", "auto_email_by_name", "deceased_marked_by", "deceased_marked_by_name", "your_page_sent_at", "your_page_opened_at", "notes_at"],
};

// table: [the address, the name beside it if there is one, erasing, the copy]. A row goes when its address is theirs alone, or is theirs and has
// their name: an address two people share is the other one's too.
const ADDRESS = {
  event_waitlist: ["email", "name", "delete", "waitingLists"],
  event_seat_holds: ["email", null, "delete", "no: a seat held for a few minutes while somebody pays"],
  portal_sessions: ["email", null, "delete", "no: a way in for them"],
  portal_magic_links: ["email", null, "delete", "no: a way in for them"],
  inbound_email_unmatched: ["from_email", null, "delete", "emailsNotMatched"],
  notification_failures: ["recipient_email", null, "delete", "no: an email to staff that didn't go"],
  mailbox_never_log: ["pattern", null, "delete", "no: a rule of one of the staff about their own mailbox"],
  email_suppressions: ["email", null, "keep: the \"do not email\" list has to outlast them, or they would be emailed again", "optOuts"],
  // FIX-189: what a "do not" list said about an address. One that said no email, or no contact at all, has to outlast them for the same reason, and only that (keepNo in family.js).
  kept_address_marks: ["email", null, "delete", "optOuts", "do_not_email IS NOT TRUE AND do_not_contact IS NOT TRUE"],
  email_tool_tags: ["email", null, "own: server/finance/emailTags.js", "no: a group's name, kept to send it to the email tool"],
  gift_starts: ["email", null, "delete", "giftsStarted"],
  stripe_unrecorded: ["payer_email", "payer_name", "clear: payer_name = NULL, payer_email = NULL", "no: a payment that is on nobody's record"],
  // Rows of the tables above that were never tied to a record, only typed with their address.
  event_attendees: ["email", "name", `clear: name = '${ERASED}', email = NULL, notes = NULL, dietary = NULL, recognition = NULL, guest_of = NULL, table_label = NULL`, "no: not tied to them", "donor_id IS NULL"],
  auction_bidders: ["email", "name", `clear: name = '${ERASED}', email = '', phone = NULL, token_hash = 'erased-' || id`, "no: not tied to them", "donor_id IS NULL"],
  auction_refund_flags: ["payer_email", "payer_name", "clear: payer_name = NULL, payer_email = NULL", "no: not tied to them", "donor_id IS NULL"],
  pos_sales: ["buyer_email", "buyer_name", "clear: buyer_name = NULL, buyer_email = NULL, buyer_phone = NULL", "no: not tied to them", "person_id IS NULL"],
  peer_fundraisers: ["email", "name", `clear: name = '${ERASED}', email = '', story = NULL, image_url = NULL, image_meta = NULL, edit_token = NULL, edit_token_hash = NULL`, "no: not tied to them", "person_id IS NULL"],
  volunteers: ["email", "name", "delete", "no: not tied to them", "donor_id IS NULL"],
  portal_audit_log: ["email", null, "delete", "no: not tied to them", "donor_id IS NULL"],
};

// table: [columns of text, columns of JSON, whose]. `whose` names a column that says who the row's own person is, and the column that points at
// that person: it is never changed on the row of somebody staying (eraseWords.js write()). The donors line is first: changing it writes History, which comes after it.
const WORDS = {
  donors: [["notes", "about_them", "contact_name", "salutation", "deceased_note", "funder_notes"], [], { salutation: "id|id" }],
  person_changes: [[], ["before", "after"], { before: "donor_id", after: "donor_id" }],
  import_person_changes: [[], ["before", "after", "theirs"], { before: "donor_id", after: "donor_id" }],
  tasks: [["title", "notes", "outcome", "snooze_reason", "reassign_note", "closed_reason", "voided_reason"], ["checklist"]],
  threads: [["next_step_label", "draft_note", "followon_label", "close_reason"], []],
  interactions: [["note"], ["metadata"]],
  interaction_attachments: [["filename"], []],
  imports: [["flag_note", "accept_reason"], ["undo_state", "undo_carry", "summary_json"]],   // FIX-95: what an Undo said names who it kept, or who stayed
  custom_field_values: [["value"], []],
  custom_field_events: [[], ["detail"]],
  donor_relationships: [["notes"], []],
  donor_materials: [["file_name", "notes"], []],
  name_fixes: [["before_name", "after_name", "before_spouse_name", "before_notes"], [], { before_name: "donor_id|created_donor_id", after_name: "donor_id|created_donor_id" }],
  opportunities: [["name", "notes", "decline_reason"], []],
  planned_gifts: [["notes"], []],
  moves: [["description"], []],
  care_plans: [["goal"], []],
  cultivation_plan_steps: [["label", "skip_reason", "done_note", "moved_reason"], []],
  calendar_events: [["title", "note", "next_step", "location"], []],
  calendar_pushes: [["title"], []],
  touch_batches: [["title", "note"], []],
  deleted_records: [[], ["row_data"]],
  households: [["name"], []],
  // money
  gifts: [["notes", "memo", "tribute_name", "quid_pro_quo_desc", "refund_reason", "property_description"], ["custom_fields"]],
  fin_transactions: [["description", "vendor_donor", "notes"], [], { vendor_donor: "donor_id" }],
  pledges: [["notes", "reminder_error"], []],
  offline_recurring_plans: [["notes"], []],
  pos_sales: [["buyer_name"], ["lines"], { buyer_name: "person_id" }],
  stripe_unrecorded: [["payer_name"], []],
  gift_duplicate_questions: [["sentence"], ["candidate"]],
  gift_bookkeeping_syncs: [["error", "sent_customer", "sent_body"], ["sent_lines", "change_try", "ask_customer"], { sent_customer: "sent_donor_id" }],
  bookkeeping_entries: [["error", "sent_body"], ["sent_lines", "ask_customer"]],
  bookkeeping_deposits: [["refusal", "last_error"], ["lines"]],
  bookkeeping_customers: [["customer_name"], [], { customer_name: "donor_id" }],
  books_check_rows: [["name", "memo", "reason"], []],
  qbo_read_lines: [["customer_name", "memo", "reason"], ["candidates"], { customer_name: "donor_id" }],
  processor_payouts: [[], ["lines"]],
  insight_reviews: [[], ["row_data", "fin_prev"]],
  // events, volunteers, grants
  event_attendees: [["guest_of", "notes", "table_label", "recognition"], []],
  event_tables: [["label", "sponsor_name"], []],
  events: [["notes"], []],
  volunteer_slots: [["notes"], []],
  campaigns: [["briefing", "approval_asked_why"], []],
  auction_items: [["title", "description"], []],
  auction_bidders: [["name"], [], { name: "donor_id" }],
  auction_refund_flags: [["payer_name"], [], { payer_name: "donor_id" }],
  p2p_teams: [["name"], []],
  peer_fundraisers: [["name", "story"], [], { name: "person_id" }],
  volunteer_groups: [["name"], []],
  volunteer_notes: [["body"], []],
  volunteer_shifts: [["note"], []],
  volunteer_signups: [["note"], []],
  volunteer_applications: [[], ["answers"]],
  volunteer_page_signups: [[], ["answers"]],
  survey_responses: [["respondent_name"], ["answers"], { respondent_name: "donor_id" }],
  grants: [["funder", "officer", "notes", "history", "description", "requirements", "outcomes", "decline_reason"], [], { funder: "funder_donor_id" }],
  grant_interactions: [["note"], []],
  grant_milestones: [["notes", "label"], []],
  grant_reports: [["title", "asked_for", "submitted_to_name", "submitted_to_email"], ["sections"]],
  grant_documents: [["file_name", "notes", "sent_to_name", "sent_to_email"], []],
  grant_spend: [["description"], []],
  grant_sends: [["subject", "sent_to_name", "sent_to_email"], []],
  // written for somebody, or sent
  thank_you_drafts: [["body", "amount_note"], []],
  milestone_drafts: [["subject", "body"], []],
  agent_drafts: [["subject", "body"], ["cites"]],
  note_reminders: [[], ["talking_points"]],
  tribute_notices: [["honouree_name", "notify_name", "notify_email", "body"], []],
  mail_blocked: [["what", "subject"], ["payload"]],
  auto_mail_sent: [["subject", "html"], []],
  journey_sends: [["subject", "reason", "error"], []],
  journey_start_skips: [["sentence"], []],
  sequence_sends: [["subject", "error"], []],
  email_log: [["subject", "error"], []],
  inbound_email_unmatched: [["subject", "body"], ["candidates"]],
  notification_failures: [["subject", "body_html", "last_error"], []],
  digest_sends: [[], ["meta"]],
  send_confirms: [["recipient", "what", "about"], []],
  send_plans: [[], ["items", "refused", "result"]],
  email_comments: [["body"], []],
  // files coming in
  sheet_import_jobs: [["error"], ["result"]],
  import_finish: [["left_over"], []],
  import_owed_credits: [[], ["credit"]],
  import_recent_work: [[], ["gift"]],
  import_recent_jobs: [[], ["thanks", "errors", "touched"]],
  kept_address_marks: [["file_name"], []],
  import_file_rows: [["who", "words", "reason"], [], { who: "donor_id" }],
  import_merges: [[], ["folded"]],
  source_message_gifts: [["reason", "problem", "who"], ["detail", "answer"]],
  source_waiting: [["donor_name"], []],
  merge_proposals: [["reason"], []],
  screening_imports: [[], ["unmatched"]],
  statement_runs: [["error"], ["failed", "result"]],
  capture_items: [["headline", "sentence", "file_name"], ["read", "proposal", "applied"]],
  // Steward's assistant, and what it wrote down
  voice_memos: [["text"], ["read", "cards"]],
  agent_instructions: [["text"], ["plan"]],
  agent_runs: [["read_summary", "withheld_reason", "error"], ["plan", "actions"]],
  agent_writes: [[], ["before_row", "after_row", "cites"]],
  atlas_actions: [["line", "question"], ["link"]],
  atlas_fixes: [[], ["card", "plan", "result", "undo"]],
  write_effects: [["sentence"], ["before", "after", "undo"]],
  workflow_runs: [[], ["actions_taken"]],
  ask_pins: [["question"], ["plan"]],
  question_log: [["question", "topic"], []],
  setup_runs: [["error"], ["site", "files_read", "plan", "answers", "steps", "readout"]],
  readouts: [["title", "headline"], ["lines"]],
  insight_outcomes: [["reason"], []],
  support_tickets: [["subject"], []],
  webhook_deliveries: [["error"], ["payload"]],
  events_outbox: [[], ["payload"]],
  job_queue: [["last_error"], ["payload"]],
};

// Under a row of the organization's, with no organization written on them: [the table above, the column that points at it, columns of text, columns of JSON].
const UNDER = {
  support_ticket_messages: ["support_tickets", "ticket_id", ["body"], []],
  sequence_steps: ["sequences", "sequence_id", ["subject", "body"], []],
};
// Rows of a table that is "delete" which stay: [which, what becomes of them]. That somebody took a gift off by hand is how the payment behind it is known to be
// accounted for (server/core/unrecordedCharges.js, server/core/giftsByKey.js, server/connections/takenOut.js). The gift's ids, amount and day stay; no word does, and no Undo.
const STAY = {
  write_effects: ["parent_kind = 'gift_delete' AND kind = 'write' AND undone_at IS NULL", "before = NULL, after = jsonb_build_object('gift', steward_without_words(after -> 'gift')), undo = NULL, sentence = NULL"],
};
const gone = t => (STAY[t] ? ` AND NOT (${STAY[t][0]})` : "");

// Kept, and where what is theirs in them is dealt with.
const ELSEWHERE = {
  ai_log: "server/atlas/erase.js: what was asked of the model and answered about them is emptied; that something was asked stays, as it is counted",
  dispute_reversals: "server/finance/disputeErase.js: a gift kept to be put back if the bank returns it, without its words",
  gift_day_holds: "server/erasure/ownRows.js: what waits for a gift's day, without its words",
  fin_audit_log: "eraseWords.js: the log is only ever added to, and is read through redacted copies",
  stored_sheets: "server/erasure/uploads.js",
  setup_files: "server/erasure/uploads.js",
  onboard_concierge_jobs: "server/imports/eraseJobs.js",
};

// Where a stored file (portal_assets) of theirs is named: [whose row it is, the file]. Any row that still names a file keeps it.
const FILES = {
  interaction_attachments: ["donor_id", "asset_id"], gifts: ["donor_id", "cheque_asset_id"], capture_items: ["donor_id", "asset_id"], video_thanks: ["donor_id", "asset_id"],
  peer_fundraisers: ["person_id", "substring(image_url FROM 'pa_[a-f0-9]{24}')"], stored_sheets: [null, "asset_id"],
};

const list = s => s.trim().split(/\s+/);
// Not a donor: a table with a name, an email or a phone that is somebody else's or something else's, and whose.
const NOBODY = {
  "the name of an import from another system": ["migrations"],
  "the name of a thing the organization made": list(`accounts ack_letter_templates api_keys appeals audiences care_templates cultivation_templates custom_field_defs custom_fields donor_list_views email_marketing_campaigns email_saved_blocks
    email_templates event_levels fin_funds funds impact_metrics matching_employers membership_levels org_yearly_events portfolio_lists programs saved_dashboards saved_reports sequences statement_mappings template_folders volunteer_opportunities
    volunteer_slot_roles workflows push_devices pos_item_mappings report_schedules portal_settings`),
  "the organization's own staff and board, and whoever signs for it": list(`board_members invites invite_sends setup_invites users gmail_connections mailbox_connections email_editor_presence email_review_links support_sessions terms_acceptances
    report_schedule_unsubs report_schedule_sends start_signatures start_links order_signatures migration_signatures close_links sample_data_audit asset_pointer_history org_memberships`),
};

// Of the tables in PEOPLE that keep a row: columns whose words are Steward's, the organization's or a company's reference, never the person's.
// Any other column of words on those rows has to be empty of them after an erasure.
const OURS = {
  auction_items: "category photos", bookkeeping_customers: "vendor", capture_items: "stakes content_type source_ref", donor_gift_summary: "as_of money_next kept_last kept_next", donor_merges: "moved confidence", email_log: "recipient_domain gate",
  fin_transactions: "receipt_url", gift_duplicate_questions: "door", gift_summary_fixes: "col stored fresh",
  gifts: "campaign stripe_payment_link payment_method dispute_status utm_source utm_medium utm_campaign also_external_ids provider_recurring_ref tribute_type acknowledged_via check_number deposit_ref read_from_vendor processor_fee_source gift_type refund_of stock_ticker source_refunds api_sent",
  giving_recurring: "interval confidence recurring_ref expected_next missed_for", grant_sends: "what direction", grants: "program deadline attachments restriction restricted_from restricted_until cycle_name renewal_of", group_crossings: "door",
  import_file_rows: "sheet fund campaign was_fund", campaign_sends: "left_out words stopped_why", insight_reviews: "decision as_type", journey_batches: "template_name skip_counts plan_ids error came_from", memberships: "payment_method renewed_from renewal_thread_for cancelled_from",
  offline_recurring_plans: "frequency method", peer_fundraisers: "thanked", pledges: "frequency gift_type", pos_sales: "location_name", qbo_read_lines: "txn_type account_name method check_number bucket", readout_events: "line_kind event action_kind",
  receipts: "receipt_number void_reason send_claim", recurring_change_log: "sub_interval actor actor_name", recurring_subscriptions: "interval card_expiry_notified_for pending_change", volunteer_shifts: "via start_time end_time role", workflow_runs: "trigger entity_type",
  gift_soft_credits: "role", stripe_unrecorded: "payment_intent", gift_bookkeeping_syncs: "vendor txn_type error_code netted_refunds send_step",
};

const listOf = spec => spec.split("|").map(c => c.replace(/(\[\]|\{\}|:.*)$/, ""));
// The rows that are theirs: `ids` is the number of the placeholder that holds them.
function theirs(spec, n = 2, alias = "") {
  const a = alias ? `${alias}.` : "";
  const one = c => c.endsWith("[]") ? `${a}${c.slice(0, -2)} && $${n}::text[]` : c.endsWith("{}") ? `jsonb_exists_any(${a}${c.slice(0, -2)}, $${n}::text[])` : `${a}${c} = ANY($${n}::text[])`;
  const all = spec.split("|").map(one);
  return all.length > 1 ? `(${all.join(" OR ")})` : all[0];
}

// The ids of what is theirs in a table on the list: for another product's step that has rows beside it (server/qbo/erase.js).
const idsIn = async (step, orgId, t, ids) => (await step(`SELECT id FROM ${t} WHERE org_id = $1 AND ${theirs(PEOPLE[t][1])}`, [orgId, ids])).rows.map(r => r.id);

// The columns that point at a person: by their name, by a foreign key to donors, or because a merge moves them (MERGE_REFS in
// routes/dataHealth.js, `moved`). And the columns of an organization's own table that hold an email, a phone or a name.
const POINTS = /(^|_)(donor|person)_ids?(_[ab])?$|^people$|^(kept|merged)_id$/;
const NAMES = /(^|_)(email|phone|mobile)s?$|(^|_)(person|donor|payer|buyer|customer|contact|respondent|first|last|notify|honou?ree|signer|recipient|spouse)_name$|^name$|^sent_to$/;
const BESIDES = new Set(["donors", "orgs", "donor_accounts"]);   // the record itself, the organization, and a donor's own sign-in, which isn't the organization's
async function missing(q, moved = []) {
  const cols = await q(`SELECT c.relname AS t, a.attname AS col, format_type(a.atttypid, NULL) AS type,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype = 'f' AND k.conrelid = c.oid AND k.confrelid = 'donors'::regclass AND k.conkey = ARRAY[a.attnum]) AS fk
     FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1, 2`);
  const has = new Map(); for (const c of cols) (has.get(c.t) || has.set(c.t, new Map()).get(c.t)).set(c.col, c);
  const out = [], where = "the list in server/erasure/personTables.js", nobody = new Map(Object.entries(NOBODY).flatMap(([why, ts]) => ts.map(t => [t, why])));
  const merge = new Set(moved.map(([t, c]) => `${t}.${c}`)), text = c => /^(text|json|character)/.test(c.type);
  const listed = (t, c) => (PEOPLE[t] && listOf(PEOPLE[t][1]).includes(c)) || `${t}.${c}` in SECOND;
  for (const { t, col, type, fk } of cols) if (t !== "donors" && !/^sales_/.test(t) && !/^(int|bool|big)/.test(type) && (POINTS.test(col) || fk || merge.has(`${t}.${col}`)) && !listed(t, col)) out.push(`${t}.${col} points at a person and is not on ${where}`);
  for (const [t, cs] of has) {
    if (!cs.has("org_id") || BESIDES.has(t) || PEOPLE[t] || ADDRESS[t] || WORDS[t] || ELSEWHERE[t] || nobody.has(t)) continue;
    const named = [...cs.values()].filter(c => text(c) && NAMES.test(c.col)).map(c => c.col);
    if (named.length) out.push(`${t} may name a person (${named.join(", ")}) and is not on ${where}. If it never holds a donor's, put it in NOBODY with whose it is`);
  }
  const off = (t, cs, which) => { if (!has.has(t)) out.push(`${t} is on ${which} and is not in the database any more`); else for (const c of cs) if (!has.get(t).has(c)) out.push(`${t}.${c} is on ${which} and is not in the database any more`); };
  // A table under one of the organization's, with words in it and no organization on it, would be passed over by everything above.
  const under = await q(`SELECT k.conrelid::regclass::text AS t, k.confrelid::regclass::text AS up FROM pg_constraint k WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace`);
  for (const { t, up } of under) if (has.has(t) && !has.get(t).has("org_id") && has.has(up) && has.get(up).has("org_id") && !/^sales_/.test(up) && !UNDER[t] && !nobody.has(t)
    && [...has.get(t).values()].some(c => text(c) && !/(^|_)(id|by|kind|type|key|status)$|_by_name$/.test(c.col))) out.push(`${t} is under ${up}, has words in it and is not on ${where} (UNDER)`);
  for (const [t, [up, by, a, b]] of Object.entries(UNDER)) { off(t, [by, ...a, ...b], "UNDER"); off(up, [], "UNDER"); }
  const record = new Set([...DONOR_BLANK, ...Object.values(DONOR_KEPT).flat()]);
  for (const c of (has.get("donors") || new Map()).keys()) if (!record.has(c)) out.push(`donors.${c} is neither emptied nor kept with a reason on ${where}`);
  const COPY = require("./personCopy");
  for (const [t, [rule, by, copy, why]] of Object.entries(PEOPLE)) {
    off(t, listOf(by), "PEOPLE");
    if (["keep", "own"].includes(rule) && !why) out.push(`${t} is on PEOPLE as "${rule}" with no reason`);
    if (!copy || /^no: *$/.test(copy)) out.push(`${t} doesn't say which part of a person's copy it is in, or why it is in none`);
    if (!/^no: /.test(copy) && !COPY.COPY[t] && !COPY.BY_HAND.includes(t)) out.push(`${t} belongs in a person's copy and has no columns in server/erasure/personCopy.js`);
  }
  for (const k of Object.keys(SECOND)) off(k.split(".")[0], [k.split(".")[1]], "SECOND");
  for (const [t, [col, name]] of Object.entries(ADDRESS)) off(t, [col, name].filter(Boolean), "ADDRESS");
  for (const [t, [a, b]] of Object.entries(WORDS)) off(t, [...a, ...b], "WORDS");
  for (const [t, cs] of Object.entries(OURS)) off(t, list(cs), "OURS");
  for (const t of [...Object.keys(ELSEWHERE), ...nobody.keys()]) off(t, [], "ELSEWHERE or NOBODY");
  off("donors", [...record], "DONOR_BLANK or DONOR_KEPT");
  return out;
}

module.exports = { missing, UNDER, STAY, gone, idsIn, FILES, SECOND, PEOPLE, ALSO, ADDRESS, WORDS, ELSEWHERE, NOBODY, OURS, DONOR_BLANK, DONOR_KEPT, theirs, listOf, touch };
