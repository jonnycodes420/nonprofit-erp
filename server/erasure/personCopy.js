// server/erasure/personCopy.js · FIX-241. WHAT THE COPY OF ONE PERSON'S DATA SAYS OF EACH TABLE.
//
// personTables.js says which group a table goes in, and this says which of its columns, written out one by one: a new column isn't in the
// copy until somebody puts it here. What never goes in:
//   · anything of somebody else's but what they are to this person (personData.js)
//   · a way in: a link's token, a sign-in, a card's id at Stripe
//   · Steward's own ids, except the id of the row itself
// BY_HAND are the groups exportPerson (server/donors/personData.js) writes itself, or a product does (alsoErase.js onExport), and CHANGED_BY says who of the staff did it.
"use strict";

// One column of the row another table's id points at. `col` may be a question about that row in turn.
const name = (table, id, col = "name", row = "t") => `(SELECT ${typeof col === "function" ? col(`${row}_`) : `${row}_.${col}`} FROM ${table} ${row}_ WHERE ${row}_.id = ${row}.${id} AND ${row}_.org_id = ${row}.org_id)`;
// The rows of another table that belong to this one, as a list: what each holds, as jsonb_build_object's arguments.
const each = (table, id, holds, order = "created_at") => `(SELECT COALESCE(jsonb_agg(jsonb_build_object(${holds}) ORDER BY n.${order}), '[]'::jsonb) FROM ${table} n WHERE n.${id} = t.id AND n.org_id = t.org_id)`;
const ours = "created_at, created_by_name";
const COPY = {
  interaction_attachments: `id, filename, mime, bytes, ${ours}`,
  tasks: `id, title, notes, type, due, done, completed_at, outcome, closed_reason, voided_reason, snooze_reason, checklist, assigned_to_name, ${ours}`,
  threads: `id, next_step_label, next_step_type, due_date, draft_note, followon_label, followon_due, close_kind, close_reason, closed_at, owner_name, ${ours}`,
  thank_you_drafts: "id, body, amount_note, created_at, sent_at, skipped_at, archived_at",
  milestone_drafts: `id, milestone_key, subject, body, status, sent_at, ${ours}`,
  agent_drafts: "id, purpose, subject, body, status, skip_reason, created_at, sent_at, dismissed_at",
  note_reminders: "id, milestone_key, talking_points, status, created_at, sent_at",
  moves: "id, from_stage, to_stage, description, officer_name, created_at",
  donor_materials: "id, file_name, file_type, file_url, notes, uploaded_at",
  campaign_recipients: `id, ${name("campaigns", "campaign_id")} AS campaign, ${name("campaigns", "campaign_id", "subject")} AS subject, email, sent_at, opened_at, failure_reason`,
  email_marketing_activity: `id, ${name("email_marketing_campaigns", "campaign_id")} AS campaign, email, opened, clicked, clicked_label, unsubscribed, occurred_at`,
  tribute_notices: "id, tribute_type, honouree_name, notify_name AS told, status, created_at, sent_at",
  opportunities: `id, name, status, proposal_stage, target_amount, gift_amount, probability, expected_close, notes, decline_reason, declined_on, closed_at, officer_name, ${ours}`,
  planned_gifts: `id, type, estimated_value, date_indicated, notes, ${ours}`,
  portfolio_members: `id, ${name("portfolio_lists", "list_id")} AS list, rank, added_at`,
  care_plans: `id, goal, template_name, ask_cents, ask_by, ${ours}`,
  donor_designations: "id, kind, created_at",
  cultivation_plans: `id, template_name, status, trigger_event, applied_on, closed_at, end_reason, replaced_reason, owner_name,
    ${each("cultivation_plan_steps", "plan_id", "'step', n.label, 'skipped_because', n.skip_reason, 'note', n.done_note", "id")} AS steps, ${ours}`,
  reconnect_sends: "id, sent_at, historical_amount, historical_interval, reconnected_at, reconnected_amount",
  sequence_enrollments: `id, ${name("sequences", "sequence_id")} AS sequence, status, current_step, enrolled_at, completed_at, stop_reason`,
  sequence_sends: `id, ${name("sequences", "sequence_id")} AS sequence, subject, step_order, status, sent_at`,
  donor_account_links: "id, via_email, created_at, unlinked_at",
  portal_audit_log: "id, action, email, ip, created_at",
  donor_address_history: `id, before, after, source, ${ours}`,
  ncoa_moves: `id, old_address, new_address, move_date, move_type, status, ${ours}`,
  name_fixes: "id, before_name, after_name, before_spouse_name, before_notes, created_at, undone_at",
  deceased_marks: `id, died_on, before_date, undone_at, ${ours}`,
  public_filings: "name, ein, tax_year, form, revenue_cents, income_cents, total_assets_cents, grants_paid_cents, filing_url, fetched_at",
  video_thanks: `id, duration_seconds, view_count, first_viewed_at, ${ours}`,
  recurring_proposals: "id, kind, proposed_amount, proposed_interval, status, created_at, completed_at, expires_at",
  home_week_five: "id, week_of, rank, state, outcome, called_on, created_at",
  journey_start_skips: "id, on_day, sentence, reason, created_at",
  mail_blocked: `id, what, subject, held_reason, sent_at, ${ours}`,
  group_members: `${name("audiences", "group_id")} AS "group", added_at, added_by_name`,
  volunteer_notes: `id, note_date, kind, body, ${ours}`,
  volunteer_signups: `id, ${name("volunteer_slots", "slot_id", s => name("volunteer_opportunities", "opportunity_id", "name", s))} AS opportunity, ${name("volunteer_slots", "slot_id")} AS shift, ${name("volunteer_slots", "slot_id", "date")} AS shift_date, ${name("volunteer_slots", "slot_id", "start_time")} AS shift_starts,
    status, note, checked_in_at, checked_out_at, cancelled_at, created_at`,
  volunteer_group_members: `id, ${name("volunteer_groups", "group_id")} AS "group", created_at`,
  volunteer_credentials: `id, kind, reference, signature_name, signed_on, expires_on, ${ours}`,
  volunteer_qualifications: `id, name, kind, expires_on, ${ours}`,
  volunteer_records: `id, status, status_on, roles, availability, hours_per_week, ${ours}`,
  volunteer_page_signups: "id, interests, availability, answers, group_size, created_at",
  event_attendees: `id, ${name("events", "event_id")} AS event, name, email, dietary, notes, recognition, guest_of, COALESCE(table_label, ${name("event_tables", "table_id", "label")}) AS "table", created_at`,
  volunteers: `id, name, email, hours, skills, employer, notes, last_active, ${ours}`,
  volunteer_applications: "id, name, email, phone, roles, availability, hours_per_week, answers, status, submitted_at, decided_at",
  atlas_actions: "id, line, question, state, created_at, undone_at",
  donor_scores: "band, reason, engagement, generosity, last_touch, computed_at",
  donor_rhythm: "rhythm, cadence_days, expected_next, giving_this_year, giving_last_year, largest_gift, drift_state, computed_at",
  custom_field_events: `id, event, detail, ${ours}`,
  payment_recovery_events: "id, type, detail, created_at",
  pos_sales: "id, occurred_on, location_name, total_cents, gift_cents, event_cents, other_cents, buyer_name, buyer_email, buyer_phone, lines",
  gift_duplicate_questions: "id, occurred_at, amount_cents, sentence, status, created_at, resolved_at",
  gift_starts: "id, form_name, first_name, last_name, email, amount, picked_amount, frequency, started_at, closed_at, closed_reason, declined_at, decline_reason",
  auction_bidders: `id, ${name("auctions", "auction_id", "title")} AS auction, name, email, phone, bidder_number, created_at,
    ${each("auction_bids", "bidder_id", `'item', ${name("auction_items", "item_id", "title", "n")}, 'amount', n.amount, 'at', n.created_at`)} AS bids`,
  auction_refund_flags: "id, payer_name, payer_email, amount, created_at, resolved_at",
  auction_items: `id, ${name("auctions", "auction_id", "title")} AS auction, title, description, fmv, created_at`,
  offline_recurring_plans: `id, amount, frequency, method, status, start_date, end_date, canceled_at, notes, ${ours}`,
  recurring_subscriptions: "id, amount, interval, status, card_brand, card_last4, card_exp_month, card_exp_year, cover_fee_amount, created_at, current_period_end, paused_at, resume_at, canceled_at",
  giving_recurring: "id, provider, amount_cents, interval, status, first_gift_on, last_gift_on, expected_next, gift_count",
  recurring_change_log: "id, kind, old_amount, new_amount, sub_interval, actor, created_at",
  qbo_read_lines: "id, txn_date, txn_type, cents, customer_name, memo, check_number, method, reason",
  bookkeeping_customers: "id, vendor, customer_name, created_at",
  capture_items: `id, kind, file_name, content_type, headline, sentence, read, status, received_at, ${ours}`,
  peer_fundraisers: "id, name, email, story, personal_goal_amount, status, created_at",
  grants: `id, program, status, amount, amount_requested, amount_awarded, deadline, awarded_at, officer, notes, history, description, requirements, outcomes, decline_reason, ${ours}`,
  grant_sends: `id, what, direction, subject, sent_to_name, sent_to_email, sent_on, ${ours}`,
  auto_mail_sent: "id, kind, type_key, subject, html, sent_at",
  journey_sends: "id, subject, status, send_on, sent_at, reason, created_at",
  workflow_runs: "id, trigger, recipe_key, created_at",
  memberships: `id, ${name("membership_levels", "level_id")} AS level, status, joined_on, starts_on, expires_on, cancelled_at, payment_method, ${ours}`,
  gift_soft_credits: `id, role, amount, pct, (SELECT g.date FROM gifts g WHERE g.id = t.gift_id AND g.org_id = t.org_id) AS gift_date, ${ours}`,
  insight_outcomes: `id, kind, state, CASE WHEN cardinality(donor_ids) = 1 THEN reason END AS reason, ${ours}`,
  email_log: "id, kind, subject, status, created_at",
  import_person_changes: "before, after, created_at, donor_id, import_id",
  person_signals: "id, kind, occurred_at",
  voice_memos: `id, CASE WHEN donor_ids <@ ~ids THEN text ELSE 'This one is also about somebody else, so its words are not here.' END AS text, status, ${ours}`,
};
// Found by an address and not by an id.
const BY_ADDRESS = {
  event_waitlist: `id, ${name("events", "event_id")} AS event, name, email, qty, created_at, offered_at, taken_at, removed_at`,
  inbound_email_unmatched: "id, from_email, subject, body, message_date, created_at",
};
const BY_HAND = ["donors", "donor_merges", "gifts", "pledges", "receipts", "interactions", "calendar_events", "volunteer_shifts", "custom_field_values", "person_changes", "screening_results",
  "donor_relationships", "print_names", "email_said_no", "email_asked_again", "survey_responses", "households", "email_suppressions", "kept_address_marks"];
// Of the record itself: pointers at a card or a plan at Stripe, and at a stored picture.
const NOT_OF_THE_RECORD = ["org_id", "express_pm_id", "stripe_customer_id", "stripe_subscription_id", "photo_asset_id", "geocode_key"];

// { group: rows } for these people. `rows(sql, args)` reads with $1..; a table not on this database is an empty part.
// `lent`: what an undone merge wrote in their history of somebody else (lent.js told()).
async function copyOf(rows, orgId, ids, emails, lent = new Map()) {
  const T = require("./personTables"), out = {};
  const put = (group, table, list) => { (out[group] = out[group] || []).push(...list.map(r => (groups.get(group) > 1 ? { from: table, ...r } : r))); };
  const groups = new Map();
  for (const [t, p] of Object.entries(T.PEOPLE)) if (COPY[t]) groups.set(p[2], (groups.get(p[2]) || 0) + 1);
  for (const [t, [, by, group]] of Object.entries(T.PEOPLE)) {
    if (!COPY[t]) continue;
    const list = await rows(`SELECT ${COPY[t].replace("~ids", "to_jsonb($2::text[])")} FROM ${t} t WHERE t.org_id = $1 AND ${T.theirs(by, 2, "t")}`, [orgId, ids]);
    put(group, t, list.map(({ org_id, donor_id, import_id, ...r }) => ({ ...r, ...(import_id ? lent.get(`${t} ${import_id} ${donor_id}`) : {}) })));
  }
  for (const [t, cols] of Object.entries(BY_ADDRESS)) {
    const [col, , , group] = T.ADDRESS[t];
    out[group] = emails.length ? await rows(`SELECT ${cols} FROM ${t} t WHERE t.org_id = $1 AND lower(t.${col}) = ANY($2::text[])`, [orgId, emails.map(e => e.toLowerCase())]) : [];
  }
  return out;
}
module.exports = { COPY, BY_ADDRESS, BY_HAND, NOT_OF_THE_RECORD, copyOf };
