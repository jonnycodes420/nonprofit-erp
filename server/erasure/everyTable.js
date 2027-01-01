// server/erasure/everyTable.js · FIX-283. EVERY TABLE THAT NAMES A PERSON, AND WHAT IT KEEPS OF SOMEBODY ERASED.
//
// A save can land while somebody is being erased, or after. What the database does with it is decided here, table by table, and kept by
// a trigger on the table (server/db/changes/*-fix283*.js, trg_erased_saves_nothing), so an import, a webhook, a nightly job
// and a route nobody has written yet all follow it:
//
//   blank   saved, without words: a record that has to exist, such as money that moved
//   skip    not saved
//   money   saved without words when it belongs to a gift, not saved otherwise
//   refuse  a person typing it is told no (ST410, server/erasure/refused.js); one that came from anywhere else is `blank`
//   out     the row names several people: they are taken out of it and it stays
//   keep    the same, but their id stays, as other work needs it
//
// A NEW TABLE THAT NAMES A PERSON GOES ON THIS LIST, with its rule and a trigger, or under NO_RULE with the reason.
// missing() reads the database and says what isn't on it; tests/trust2-erase.test.js fails on any answer.
"use strict";

const TRIGGER = "trg_erased_saves_nothing";
const RULES = {
  gifts: ["refuse", "donor_id", "a typed gift is refused; money that moved stays on the books"],
  pledges: ["refuse", "donor_id", "a typed pledge is refused; one from a file, the books or a match is kept"],
  interactions: ["money", "donor_id", "the timeline: only the line that belongs to a gift stays"],

  tasks: ["blank", "donor_id", "stored done, so whatever asked for it still finds it"],
  threads: ["blank", "donor_id", "stored closed, for the same reason"],
  thank_you_drafts: ["blank", "donor_id", "stored skipped, for the same reason"],
  milestone_drafts: ["blank", "donor_id", "stored archived, for the same reason"],
  cultivation_plans: ["blank", "donor_id", "stored ended, for the same reason"],

  fin_transactions: ["blank", "donor_id", "the ledger line of a real gift"],
  receipts: ["blank", "donor_id", "a receipt that was issued has its number for good"],
  payment_recovery_events: ["blank", "donor_id", "what Stripe said about a charge"],
  pos_sales: ["blank", "person_id", "a sale that happened"],
  gift_duplicate_questions: ["blank", "donor_id", "a gift that waits for an answer is money, so the question stays"],
  gift_starts: ["blank", "donor_id", "a checkout that was started; the payment is matched to it"],
  auction_refund_flags: ["blank", "donor_id", "money to give back"],
  qbo_read_lines: ["blank", "donor_id", "a line read from the books, which has to foot"],
  insight_reviews: ["blank", "donor_id", "a decision about a gift, kept for its Undo"],
  capture_items: ["blank", "donor_id", "a check that was photographed"],
  gift_bookkeeping_syncs: ["blank", "sent_donor_id", "the gift's row in QuickBooks, so nothing is sent twice; the customer's name on it goes"],
  bookkeeping_customers: ["blank", "donor_id", "which customer they are in QuickBooks, so nothing is sent twice"],
  auction_bidders: ["blank", "donor_id", "a bid that was made"],
  event_attendees: ["blank", "donor_id", "a seat at an event, which is counted"],
  peer_fundraisers: ["blank", "person_id", "a page other people gave through"],
  offline_recurring_plans: ["skip", "donor_id", "a plan somebody types"],
  recurring_proposals: ["skip", "donor_id", "an invitation to them"],

  journey_sends: ["blank", "donor_id", "that something was sent, and when"],
  auto_mail_sent: ["blank", "donor_id", "that something was sent, and when"],
  campaign_recipients: ["skip", "donor_id", "nobody writes to them, so there is no row to send"],
  mail_blocked: ["skip", "donor_id", "an email that waits for a yes; it would never go"],
  agent_drafts: ["skip", "donor_id", "a draft to them"],
  note_reminders: ["skip", "donor_id", "a draft to them"],
  tribute_notices: ["skip", "donor_id", "a letter about their gift"],
  video_thanks: ["skip", "donor_id", "a video for them"],
  sequence_enrollments: ["skip", "donor_id", "nobody writes to them"],
  sequence_sends: ["skip", "donor_id", "nobody writes to them; with no row to claim, nothing goes"],
  journey_start_skips: ["skip", "donor_id", "a sentence about them"],
  grant_sends: ["blank", "funder_donor_id", "that a report was sent to a funder, and when"],

  person_changes: ["skip", "donor_id", "their details, before and after"],
  import_person_changes: ["skip", "donor_id", "their details, before and after"],
  import_merges: ["skip", "donor_id", "a copy of their record"],
  custom_field_values: ["skip", "donor_id", "a fact about them"],
  donor_address_history: ["skip", "donor_id", "where they lived"],
  ncoa_moves: ["skip", "donor_id", "where they lived"],
  name_fixes: ["skip", "donor_id", "their name, before and after"],
  deceased_marks: ["skip", "donor_id", "a fact about them"],
  donor_relationships: ["skip", "donor_id_a,donor_id_b", "who they are to somebody"],
  donor_materials: ["skip", "donor_id", "a file about them"],
  interaction_attachments: ["skip", "donor_id", "a file about them"],
  donor_designations: ["skip", "donor_id", "a fact about them"],
  donor_account_links: ["skip", "donor_id", "their address and their sign-in"],
  screening_results: ["skip", "donor_id", "facts bought about them"],
  public_filings: ["skip", "donor_id", "facts found about them"],
  person_signals: ["skip", "person_id", "what happened with them; erasing deletes these"],
  survey_responses: ["skip", "donor_id", "their answers"],
  email_marketing_activity: ["skip", "donor_id", "what they opened"],
  portal_audit_log: ["skip", "donor_id", "their address"],
  group_members: ["skip", "donor_id", "a list they are on"],
  portfolio_members: ["skip", "donor_id", "a list they are on"],
  care_plans: ["skip", "donor_id", "a plan about them"],
  opportunities: ["skip", "donor_id", "a plan about them"],
  planned_gifts: ["skip", "donor_id", "what is in their will"],
  moves: ["skip", "donor_id", "a note about them"],
  home_week_five: ["skip", "donor_id", "a suggestion to call them"],
  agent_writes: ["blank", "entity_id", "what Atlas did, kept for its Undo"],
  write_effects: ["blank", "donor_id", "what a change did, kept for its Undo"],
  workflow_runs: ["blank", "donor_id", "that a rule ran, so it doesn't run again"],
  client_email_removals: ["blank", "donor_id", "that emails were taken off, and how many"],
  atlas_actions: ["blank", "donor_id", "that Atlas did something, and when"],
  meeting_effects: ["blank", "donor_id", "what a meeting did, kept for its Undo"],

  volunteers: ["blank", "donor_id", "an old sheet's row, which its import counts"],
  volunteer_records: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_notes: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_shifts: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_signups: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_group_members: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_page_signups: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_qualifications: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_credentials: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_applications: ["skip", "person_id", "volunteering isn't kept"],
  volunteer_magic_links: ["skip", "person_id", "a way in for them"],
  supporter_links: ["skip", "person_id", "a way in for them"],
  supporter_sessions: ["skip", "person_id", "a way in for them"],

  email_asked_again: ["skip", "donor_id", "that they asked for email again; the \"do not email\" list keeps the address"],
  email_said_no: ["skip", "donor_id", "that they said no themselves; the \"do not email\" list keeps the address"],
  households: ["blank", "primary_donor_id", "the others in it stay; a name typed for a new one goes"],
  grants: ["blank", "funder_donor_id", "a grant has its own deadlines and money; its funder's name goes"],

  calendar_events: ["out", "person_ids", "a meeting keeps its time and the others in it"],
  insight_outcomes: ["out", "donor_ids", "a suggestion answered for several people"],
  email_log: ["out", "donor_ids", "that an email left, and when"],
  events_outbox: ["keep", "donor_ids", "the work that follows a gift finds them by it, and closes itself"],
  print_names: ["skip", "person_ids", "how a name is printed"],
  voice_memos: ["keep", "donor_ids", "what somebody told Steward about them; the ids stay, for its Undo"],
};

// A table with no rule: what it holds of a person is an id beside a count, an amount, a date or a word from Steward's own list.
const NO_RULE = {
  donors: "the person's own row: trg_erased_row_stays_blank keeps it as the erasure left it, whichever column is written",
  erasure_records: "the proof that somebody was erased; it is only ever added to",
  donor_gift_summary: "amounts, worked out from the gifts by their own trigger",
  gift_summary_fixes: "amounts, before and after a check",
  gift_soft_credits: "an amount of a gift that is kept, and a role from a fixed list",
  donor_drift: "worked out from the gifts each day; no words, and erasing deletes it",
  donor_rhythm: "worked out from the gifts each day; no words",
  donor_scores: "two numbers and a sentence Steward writes from counts, worked out again each day without anybody erased",
  giving_recurring: "an amount, its dates and the company's own reference",
  recurring_subscriptions: "a plan at Stripe: amounts, dates and references, needed to stop it",
  recurring_change_log: "two amounts, and which of the staff changed them",
  reconnect_sends: "an amount and two dates",
  memberships: "a level, its dates and the gift that paid for it",
  auction_items: "the thing being sold, in words about the thing",
  onboard_snapshots: "a state and an amount on one day",
  client_marks: "ids, for its Undo",
  privacy_holds: "ids and a kind from a fixed list",
  group_crossings: "ids and a date",
  group_sweep_seen: "ids and a date",
  insight_shown: "ids and a date",
  mail_reply_steps: "ids",
  mail_skips: "ids and a date",
  readout_events: "ids and what was pressed",
  journey_batches: "ids and counts of one press, for its Undo; the template's name is the organization's",
  volunteer_groups: "the group's own name; the contact is an id",
  import_file_rows: "the lines of a file as counted; a line matched to a person has no name in it, and the person's row is read for it",
};

// The columns that name a person: by name, or by a foreign key to donors.
const NAMES = "(^|_)(donor|person)_ids?(_[ab])?$";
async function missing(q) {
  const cols = await q(`SELECT c.relname AS t, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
       AND (a.attname ~ '${NAMES}' OR EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype = 'f' AND k.conrelid = c.oid AND k.confrelid = 'donors'::regclass AND k.confdeltype <> 'n' AND a.attnum = ANY (k.conkey)))
     ORDER BY 1, 2`);
  const triggers = new Map((await q(`SELECT c.relname AS t, encode(g.tgargs, 'escape') AS args FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
     WHERE g.tgname = '${TRIGGER}' AND g.tgenabled <> 'D'`)).map(r => [r.t, r.args.split("\\000")]));
  const out = [];
  for (const t of new Set(cols.map(c => c.t))) if (!RULES[t] && !NO_RULE[t]) out.push(`${t} names a person (${cols.filter(c => c.t === t).map(c => c.col).join(", ")}) and is not on the list in server/erasure/everyTable.js`);
  for (const [t, [rule, col]] of Object.entries(RULES)) {
    const has = triggers.get(t);
    if (!has) { out.push(`${t} is on the list as "${rule}" and has no ${TRIGGER}`); continue; }
    if (rule !== "refuse" && has[0] !== rule) out.push(`${t} is on the list as "${rule}" and its trigger says "${has[0]}"`);
    if (has[1] !== col) out.push(`${t} is on the list for ${col} and its trigger looks at ${has[1]}`);
  }
  for (const t of triggers.keys()) if (!RULES[t]) out.push(`${t} has a ${TRIGGER} and no rule on the list`);
  return out;
}

module.exports = { RULES, NO_RULE, TRIGGER, missing };
