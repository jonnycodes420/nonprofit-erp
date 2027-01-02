// LIVE-2 · WHICH SCREENS A TABLE'S WRITE REACHES, NAMED ONCE.
//
// The server reads the tables each write request's statements touched
// (server/shared/changedTables.js) and answers them as topics in the
// X-Steward-Changed header. The browser announces those topics (client/src/
// lib/changes.js), and the bell's worker marks (org_changes, per table) are
// mapped by this same list. A topic is one of the browser's KINDS.
//
// SILENT is checked first, then the first matching rule wins. SILENT tables move no figure a person sees (logs,
// sessions, the queue, stored answers derived from watched rows). Every table
// with org_id is named by a rule or by SILENT: tests/tenant-matrix.test.js (tests/lib/changedHeaderGuard.js)
// fails on one that is neither, so a new table is placed on purpose.
// CommonJS (.cjs: shared/ is ES modules): the server requires it, Vite converts it for the browser (client/vite.config.js).
"use strict";

const GIFT = ["gift", "person", "totals", "fund"];
const RULES = [
  // SALES-5: Steward's own sales CRM (/ops → Sales, no org's data): a deal's value, a stage, a quote.
  [/^sales_/, ["sales"]],
  // GATE-1: Jonathan's Approve or Decline of a change to docs/INVARIANTS.md (/ops → Invariant changes, no org's data).
  [/^invariant_decisions$/, ["invariant"]],
  // FIX-67 item 3: this week's five (home_week_five) is a move list like the deck's outcomes. Done, Not now, Doesn't fit and
  // Reopen announce it, so the five and the moves browser re-read each other's clicks (Reopen in one used to need a reload
  // in the other, and an Undo that landed after Home redrew the five changed nothing on screen). Keeping the week's five
  // still says "none" (POST /home/five/start).
  [/^(stored_insights|insight_|home_week_five$)/, ["insights"]],
  // FIX-66 item 6 (Jarvis, 17-18 Dec: "a saved report stayed in the sidebar"): a saved report or dashboard deleted,
  // put back or saved in one tab is in Reports' rail in every tab; they were silent, so only the screen that wrote re-read.
  [/^(saved_reports|saved_dashboards|ask_pins|print_names)$/, ["report"]],   // FIX-200: how a name prints
  [/^data_health_/, ["health"]],   // FIX-71 (Bug 9): "not a duplicate" wrote here and said nothing, so its row and the count stayed
  [/^(imports?|import_|migrations$|migration_|sheet_import_jobs|setup_runs|setup_files|old_report_|screening_imports|statement_mappings|stored_sheets)/, ["import"]],
  [/^(agent_drafts|milestone_drafts|thank_you_drafts|video_thanks|tribute_notices|email_starter_reviews)$/, ["draft", "task"]],
  [/^(pledges?|pledge_|planned_gifts)/, ["pledge", "gift", "person", "totals"]],
  [/^(gifts|gift_|giving_recurring|recurring_|receipts|statement_run|deposit_marks|capture_|stripe_unrecorded|ledger_|fin_transactions|dispute_reversals|payment_recovery_events|offline_recurring_plans|qbo_read_|books_check|bookkeeping_deposits|pos_sales|historical_totals|donations|soft_credits|deposits|checks|batches|auto_mail_sent|reconnect_sends)/, GIFT],
  [/^(grants?|grant_|program_grants|funders?|programs)$|^grant_/, ["grant", "pledge", "totals", "task"]],
  [/^(events?|event_|auction|attendee|guest|ticket|table_)/, ["event", "person"]],
  [/^(tasks|note_reminders|call_snoozes|cultivation_|care_|journey_|sequence_enrollments|sequences|plan_steps|moves)$|^(cultivation_|care_|journey_)/, ["task", "person"]],
  [/^(group_|groups$|audiences|segments)/, ["group", "person"]],
  [/^email_(asked_again|said_no)$/, ["person"]],   // FIX-123: they said no to email, or asked for it again, so what their Contact tab says moves
  [/^person_signals$/, ["person"]],   // SIGNALS-1: what their timeline says; the row it came from is heard through its own table
  [/^volunteer_notes$/, ["note", "volunteer", "person"]],   // LIVE-2 item 3: a note from the Volunteers hub is a note
  [/^(volunteer|shift|hours)/, ["volunteer", "person"]],
  [/^(funds|fin_funds|fund_merges|campaign_merges|financials|budgets|annual_fund_goals|fundraising_goals|campaigns|appeals|campaign_recipients|campaign_sends|campaign_used|impact_metrics|impact_updates)$/, ["fund", "totals"]],
  [/^(interactions|interaction_attachments|threads|notes|voice_memos|inbound_email_drops|inbound_email_unmatched|conversations|meeting_effects|calendar_events|email_log|attachments|donor_materials|survey_responses)$/, ["note", "person"]],
  [/^(donors|donor_|households|relationships|person|deceased_marks|name_fixes|merge_proposals|deleted_records|privacy_holds|custom_field_values|custom_field_events|opportunities|memberships|ncoa_moves|portfolio_|peer_fundraisers|p2p_teams|matching_employers|supporter_links|board_members|screening_results)/, ["person", "totals"]],
  [/^(orgs|org_price_terms|users|invites|org_memberships|org_onboarding|org_mail_types|org_touch_types|brand_kits?|portal_settings|portal_pages|giving_pages|giving_page_versions|giving_sources|membership_levels|custom_field_defs|custom_fields|email_templates|media_items|email_saved_blocks|message_templates|ack_letter_templates|api_keys|webhook_endpoints|workflows|accounts|surveys)$/, ["org"]],
];
// Writes no screen's figure reads. Prefix matches end in "_".
const SILENT = [
  // ONBOARD-5: her yearly events are listed only on the setup page's Funds step, which re-reads them; no figure reads them.
  /^org_yearly_events$/,
  // FIX-71: what changed on a person, written beside the write to donors, which is what announces it.
  /^person_changes$/,
  // FIX-95: what an import changed on a person, written by the database beside that same write.
  /^import_person_changes$/,
  /^kept_address_marks$/,   // FIX-189: written by an import and read by the database as somebody is added; no screen lists it
  // ERASE-3: an erasure's record, written in the erasure's own transaction beside the write to donors, which announces it.
  /^erasure_records$/,
  // FIX-203: when an organization was archived and restored. In no figure; the gifts its catch-up reads announce themselves.
  /^org_sleeps$/,
  // FIX-113: payments a giving source hasn't cleared or that can't be read; they are in no figure, and the card re-reads them.
  /^source_waiting$/,
  // FIX-111: the messages a connected company sends, their fields and its address. In no figure, and the card re-reads them;
  // a gift one makes is written to gifts, which announces it.
  /^source_(addresses|mappings|messages|message_gifts)$/,
  // FIX-113: the payment ids of gifts taken out for good, written in the same transaction that takes the gifts.
  /^gifts_taken_out$/,
  // SPEED-7: Room to give's ranks as the worker last worked them out (server/wealth/roomCache.js), a cache the Donors sort
  // reads by the xmin rule; the rows it is worked out from announce their own changes.
  /^room_rank_store$/,
  /^(audit_log|audit_trail|fin_audit_log|fin_audit_redactions|portal_audit_log|api_call_log|ai_log|ai_usage|ai_fallbacks|question_log|rate_limit_hits)$/,
  /^(job_queue|events_outbox|org_changes|org_changes_floor|org_summary|donor_drift|number_checks|reengage_snapshots|send_plans|write_effects|smart_move_state|smart_move_sweeps)$/,
  /_sessions$|^(oauth_states|mfa_recovery_codes|portal_magic_links|volunteer_magic_links|start_links|start_signatures|order_signatures|close_links|terms_acceptances|support_tickets)$/,
  /^(client_marks|client_email_removals|donor_list_layouts|donor_list_views|donor_list_pins|saved_report_sends|board_reports|home_lead_dismissals|onboard_|metric_snapshots|org_record_months|readouts?|readout_events|form_events|group_sweep_seen|insight_shown)/,
  /^(notification_|digest_sends|board_pack_|mail_|mailbox_|email_suppressions|email_marketing_|gmail_|bookkeeping_connections|bookkeeping_customers|gift_bookkeeping_syncs|bookkeeping_entries|processor_payouts|calendar_pushes|send_confirms|invite_sends|grant_sends|webhook_deliveries|billing_webhook_events|platform_payments|sample_data_audit|asset_|portal_assets|pos_item_mappings|public_filings|ncoa_batches|network_applications|donor_org_follows|donor_account_links|agent_instructions|agent_runs|agent_writes|atlas_actions|atlas_card_decisions|atlas_fixes|workflow_runs|workflow_conversions|touch_batches|support_|connection_asks|connection_checks|connection_firsts)/,
  /^(audiences_seen|journey_start_skips|journey_sends|sequence_sends|privacy_requests|setup_invites|grant_library|grant_library_versions|portfolio_lists)$/,
  // BUILDER-3: who has an email open (a heartbeat), its comments, mentions and review links; the editor re-reads them itself.
  /^email_(editor_presence|comments|comment_mentions|review_links)$/,
  // FIX-160: which tags Steward put on whom in Mailchimp and Constant Contact. No figure or screen reads them.
  /^email_tool_tags$/,
  // REPORTS-6: a report's schedule and its sends, Your dashboard's tiles and a "do something" press; each screen re-reads
  // its own after its own POST, and no figure reads them (the press's group and draft are heard through their own tables).
  /^(report_schedules|report_schedule_sends|report_schedule_unsubs|report_dashboard_tiles|report_action_batches)$/,
  // SAFE-EDIT-1: a create's request key (server/shared/requestKey.js); the row it names is heard through its own table.
  /^request_keys$/,
  // ORDER-3: the staging walk's order runs (snapshot and cleanup); only the walk reads them, on staging.
  /^staging_walk_orders$/,
  // HONOR-1: the gift IDs imports wrote, kept past an undo; only the import preview reads them, and it reads them itself.
  /^import_gift_ids$/,
  // DONOR-1: Templates' saved folders move no figure; only the Templates list shows them, and it updates itself.
  /^template_folders$/,
  // FIX-119: the phones a staff member's alerts go to: only her own Settings card shows them, and it updates itself.
  /^push_devices$/,
  // FIX-181: who an approved email was approved for. No figure or screen reads it; the email it belongs to announces itself.
  /^campaign_yes_people$/,
  // FIX-322: which organizations used approval the day the setting came. Nothing writes to it after that.
  /^campaign_approval_used$/,
];

// The topics a write to `table` reaches: [] for a silent table, ["other"] for
// one no rule names (heard only by the browser's kept lists).
function topicsOfTable(table) {
  const t = String(table || "").toLowerCase();
  if (SILENT.some(re => re.test(t))) return [];
  const rule = RULES.find(([re]) => re.test(t));
  return rule ? rule[1] : ["other"];
}

// The header's value for a set of tables: topics joined by commas, sorted, or
// "none" when nothing a screen shows was written.
function changedHeader(tables) {
  const topics = new Set();
  for (const t of tables || []) for (const k of topicsOfTable(t)) topics.add(k);
  return topics.size ? [...topics].sort().join(",") : "none";
}

module.exports = { topicsOfTable, changedHeader, RULES, SILENT };
