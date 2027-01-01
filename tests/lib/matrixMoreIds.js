// REDTEAM-1 — the rows the tenant matrix needs for the routes it could not
// see until the inventory read every route module (85 of them). One row per
// table, per org, with the `<prefix>_<org>` id shape, so §3 aims org A's token
// at org B's REAL row and §8 can fill each write path with org A's twin.
// Org B's rows carry the private marker (ZZMARKB) wherever there is text, so a
// body that hands any of it to org A is caught by the leak scan.
//
//   seed(q, o, tag)            insert this org's rows (called from seedOrg)
//   resolve(routePath, param, B)  org B's id for one path param, or undefined
//                                 when this module does not own that param
const { civilDay, testNow } = require("../clock");

const colsOf = new Map();
async function cols(q, table) {
  if (!colsOf.has(table)) {
    const rows = await q(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table]);
    colsOf.set(table, new Set(rows.map(r => r.column_name)));
  }
  return colsOf.get(table);
}
// One row. Columns the table does not have are dropped (a schema that moves
// on does not break the seed), the actor stamp is added where the table keeps
// one, and a failure is printed with its table, never swallowed silently.
async function ins(q, table, row) {
  const have = await cols(q, table);
  const r = { ...row };
  if (have.has("created_by") && r.created_by === undefined) r.created_by = "system:test";
  if (have.has("created_by_name") && r.created_by_name === undefined) r.created_by_name = "test";
  const keys = Object.keys(r).filter(k => have.has(k));
  const vals = keys.map(k => (r[k] !== null && typeof r[k] === "object" && !(r[k] instanceof Date)) ? JSON.stringify(r[k]) : r[k]);
  await q(`INSERT INTO "${table}" (${keys.join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")}) ON CONFLICT DO NOTHING`, vals)
    .catch(e => console.error(`matrixMoreIds seed ${table}:`, e.message));
}

async function seed(q, o, tag) {
  const mark = tag === "b" ? "ZZMARKB" : "Plain";
  const today = civilDay();
  const d = `d_${o}`, admin = `u_${o}_admin`;
  // FIX-86: a Stripe charge of this org's that is no gift yet, so recording or dismissing one aims at org B's real row.
  await ins(q, "stripe_unrecorded", { id: `sun_${o}`, org_id: o, payment_intent: `pi_sun_${o}`, charge_id: `ch_sun_${o}`, cents: 2500, charged_on: today, payer_name: `${mark} Payer`, payer_email: `payer_${o}@test.local` });
  // ERASE-3 — one erasure record (no name in it, by design), so /privacy/erasures/:ref probes aim at org B's real record.
  await ins(q, "erasure_records", { id: `er_${o}`, org_id: o, person_id: `d_er_${o}`, number: `ER-2026-${tag === "b" ? "0902" : "0901"}`, year: 2026,
    seq: tag === "b" ? 902 : 901, erased_at: new Date(`${today}T12:00:00Z`), erased_on: today, erased_by: admin, erased_by_name: "test",
    erased_by_role: "Admin", asked_by: "donor_email", gifts_kept: 0, gifts_kept_cents: 0, after_the_fact: false });
  // MAIL-TYPES — one automatic email sent, and one held for a person to send.
  await ins(q, "auto_mail_sent", { id: `ams_${o}`, org_id: o, type_key: "thank_you", kind: "supporter", donor_id: d,
    subject: `${mark} sent subject`, html: `<p>${mark} sent body</p>` });
  await ins(q, "mail_blocked", { id: `mblk_${o}`, org_id: o, donor_id: d, kind: "supporter", what: `${mark} held`,
    subject: `${mark} held subject`, payload: { to: `held-${tag}@mx.local`, subject: `${mark} held subject`, html: `<p>${mark} held body</p>` },
    dedupe_key: `mblk_${o}`, held_reason: "org_mail_off" });
  // SURVEYS — a survey with one answer.
  await ins(q, "surveys", { id: `svy_${o}`, org_id: o, slug: `svy-${tag}`, title: `${mark} Survey`, intro: `${mark} intro`,
    sections: [], status: "draft" });
  await ins(q, "survey_responses", { id: `svr_${o}`, org_id: o, survey_id: `svy_${o}`, anonymous: false, donor_id: d,
    respondent_name: `${mark} Respondent`, answers: { q1: `${mark} answer` } });
  // ASK — a question pinned by this org's admin (the matrix's own token is the admin).
  await ins(q, "ask_pins", { id: `apin_${o}`, org_id: o, user_id: admin, question: `${mark} pinned question`, plan: {} });
  // DATA HEALTH — an import's duplicate notice, and a merge (already undone, so
  // org A's own twin under §8 is refused rather than rewriting two people).
  await ins(q, "data_health_runs", { id: `dhr_${o}`, org_id: o, trigger: "import", counts: {}, new_duplicates: 9 });
  await ins(q, "donor_merges", { id: `dmg_${o}`, org_id: o, kept_id: d, merged_id: `ds_${o}`, kept_name: `${mark} Donor`,
    merged_name: "Shared Person", kept_before: {}, merged_before: {}, moved: {}, undone_at: new Date(testNow()).toISOString() });
  // LEDGER-3 — a Post to the books batch (already undone, so org A's own twin
  // under §8 is refused rather than taking ledger rows off the books).
  await ins(q, "ledger_post_batches", { id: `lpb_${o}`, org_id: o, groups: [], gift_count: 0, cents: 0, created_by: admin,
    created_by_name: `${mark} Admin`, undone_at: new Date(testNow()).toISOString() });
  // LETTERS-1 — a campaign merge (already undone, so org A's own twin under §8 is refused
  // rather than moving gifts between campaigns).
  await ins(q, "campaign_merges", { id: `cmg_${o}`, org_id: o, keep_id: `c_${o}`, merged_ids: [], detail: {}, moved: {},
    created_by: admin, created_by_name: `${mark} Admin`, undone_at: new Date(testNow()).toISOString() });
  // GRANTS — a funder contact, a checklist task, a library piece and its
  // version, a send and a report, all on this org's grant.
  await ins(q, "donor_relationships", { id: `drc_${o}`, org_id: o, donor_id_a: d, donor_id_b: `ds_${o}`, relationship_type: "program_officer" });
  await ins(q, "tasks", { id: `tgc_${o}`, org_id: o, title: `${mark} checklist item`, due: today, priority: "normal", done: 0, grant_id: `gr_${o}` });
  // TOUCH-1 — an org's own kind of touch.
  await ins(q, "org_touch_types", { id: `ttp_${o}`, org_id: o, label: `${mark} Birthday card` });
  await ins(q, "touch_batches", { id: `tb_${o}`, org_id: o, touch_kind: "email", title: `${mark} Impact report`, date: today, people: 0 });   // EDIT-2
  await ins(q, "grant_library", { id: `glib_${o}`, org_id: o, kind: "mission", title: `${mark} Mission`, body: `${mark} library text`, version: 1 });
  await ins(q, "grant_library_versions", { id: `glv_${o}`, org_id: o, piece_id: `glib_${o}`, version: 1, title: `${mark} Mission`, body: `${mark} library text` });
  await ins(q, "grant_reports", { id: `grpt_${o}`, org_id: o, grant_id: `gr_${o}`, title: `${mark} Grant report`, status: "draft",
    sections: [], figures: {}, version: 1 });
  await ins(q, "grant_sends", { id: `gsnd_${o}`, org_id: o, grant_id: `gr_${o}`, funder_donor_id: d, what: "other", subject: `${mark} send`,
    sent_on: today, source: "manual" });
  // SHEETS — a kept grant-import file. Its grant list is empty, so the undo
  // under §8 takes nothing of org A's off.
  await ins(q, "stored_sheets", { id: `sht_${o}`, org_id: o, kind: "grant_import", title: `${mark} Sheet`, file_name: `${mark}.csv`,
    content_type: "text/csv", bytes: 10, headers: ["a"], rows: [[`${mark} cell`]], grant_ids: [] });
  // MIGRATE-1 — a move with its signed sheet: org A can't read, change, sign or download org B's.
  await ins(q, "migrations", { id: `mig_${o}`, org_id: o, system: "other", name: `${mark} move` });
  await ins(q, "migration_signatures", { id: `msg_${o}`, org_id: o, migration_id: `mig_${o}`, signer_name: `${mark} signer`, signer_title: "Director",
    signed_at: new Date(testNow()).toISOString(), sheet: {}, state_key: "x", gift_state: "", pdf: "\\x25504446", pdf_sha256: "x", build_sha: "x" });
  // EMAILS SENT — a sequence step 1, and a journey email that went.
  await ins(q, "sequence_steps", { id: `sqs_${o}`, sequence_id: `sq_${o}`, step_order: 1, delay_days: 0, subject: `${mark} step`, body: `${mark} step body` });
  await ins(q, "milestone_drafts", { id: `mds_${o}`, org_id: o, donor_id: d, milestone_key: "threshold_500", subject: `${mark} sent journey`,
    body: `${mark} sent journey body`, status: "sent", sent_at: new Date(testNow()).toISOString() });
  // CAPTURE — a scanned item waiting, low stakes.
  await ins(q, "capture_items", { id: `cap_${o}`, org_id: o, kind: "letter", stakes: "low", status: "waiting", source: "upload", asset_id: `asset_${o}`,
    headline: `${mark} capture`, sentence: `${mark} capture sentence` });
  // SETUP — a file on this org's setup run.
  await ins(q, "setup_files", { id: `sf_${o}`, org_id: o, run_id: `sr_${o}`, name: `${mark}.txt`, body: JSON.stringify({ text: `${mark} setup file` }), bytes: 10 });
  // VOICE / ATLAS — one Atlas request (a voice_memos row; /voice/memos reads
  // the same table) with one card already decided, and one action on it.
  await ins(q, "voice_memos", { id: `vm_${o}`, org_id: o, text: `${mark} memo`, source: "atlas", status: "done", donor_ids: [d],
    read: {}, cards: [{ id: "card1", state: "done", kind: "note", line: `${mark} card` }], run_ids: [] });
  await ins(q, "atlas_actions", { id: `aact_${o}`, org_id: o, request_id: `vm_${o}`, card_id: "card1", kind: "note", state: "done",
    line: `${mark} action`, donor_id: d, undoable: false, actor_id: "system:test", actor_name: "test" });
  // ATLAS-14 — one card Atlas proposed and nobody approved: org A approving, undoing or discarding it gets nothing.
  await ins(q, "atlas_fixes", { id: `afx_${o}`, org_id: o, request_id: `vm_${o}`, kind: "move_gift", card: { title: `${mark} fix`, rows: [] },
    plan: [{ method: "PUT", path: `/gifts/g_${o}`, body: {} }], undo: [], state: "proposed" });
  // PRIVACY — a client mark and an email removal, each with nothing to put back.
  await ins(q, "client_marks", { id: `cmk_${o}`, org_id: o, source: "manual", donor_ids: [] });
  await ins(q, "client_email_removals", { id: `cer_${o}`, org_id: o, donor_id: d, count: 0, rows: [] });
  // EMAIL TEMPLATES — one template. The route refuses any id not shaped
  // `et_<12 hex>` before it looks, so this id cannot carry the org name and §8
  // probes org B's own id here rather than org A's twin.
  await ins(q, "email_templates", { id: `et_${tag}0000000000${tag}`, org_id: o, name: `${mark} Template`, purpose: "thank_you", subject: `${mark} subject`,
    blocks: [{ type: "text", text: `${mark} block` }] });
  // BUILDER-2A — one saved email block. The route refuses any id not shaped
  // `esb_<20 hex>` before it looks, so, like the template, the id is hex.
  await ins(q, "email_saved_blocks", { id: `esb_${tag}${"0".repeat(18)}${tag}`, org_id: o, name: `${mark} Saved block`,
    blocks: [{ type: "richtext", blocks: [{ type: "p", text: `${mark} saved words` }] }], preview_html: `<p>${mark} preview</p>` });
  // BUILDER-3 — a comment on the template, a mention of the admin in it, and an in-org review link.
  await ins(q, "email_comments", { id: `ecm_${o}`, org_id: o, template_id: `et_${tag}0000000000${tag}`, block_id: "p0", body: `${mark} comment`, author_name: `${mark} Author` });
  await ins(q, "email_comment_mentions", { id: `ecmn_${o}`, org_id: o, comment_id: `ecm_${o}`, user_id: admin });
  await ins(q, "email_review_links", { id: `erl_${o}`, org_id: o, template_id: `et_${tag}0000000000${tag}`, audience: "org", expires_at: new Date(Number(new Date(testNow())) + 7 * 864e5) });
  // INSIGHTS — a review of this org's gift ("it is a gift", nothing to restore).
  await ins(q, "insight_reviews", { org_id: o, gift_id: `g_${o}`, decision: "gift", donor_id: d });
  // READOUTS — one readout.
  await ins(q, "readouts", { id: `rdo_${o}`, org_id: o, source_kind: "manual", title: `${mark} Readout`, headline: `${mark} headline`,
    lines: [{ kind: "new_donors", sentence: `${mark} line`, rows: [] }], for_date: today });
  // SHEET IMPORT — a saved column mapping and a finished job.
  await ins(q, "import_shape_mappings", { id: `ism_${o}`, org_id: o, shape_key: `shape_${o}`, headers: ["Name"], mapping: { Name: "name" }, kind: "sheet" });
  await ins(q, "sheet_import_jobs", { id: `sij_${o}`, org_id: o, request_key: `rk_${o}`, status: "done", phase: "done", done: 1, total: 1,
    file_name: `${mark}.csv`, result: { note: `${mark} result` } });
  // AUCTIONS — a refund flag on this org's item.
  await ins(q, "auction_refund_flags", { id: `arf_${o}`, org_id: o, auction_id: `auc_${o}`, item_id: `aui_${o}`, stripe_payment_id: `pi_${o}`,
    amount: 10, payer_name: `${mark} Payer`, payer_email: `payer-${tag}@mx.local`, donor_id: d });
  // ONBOARD-4 — the file this org's admin attached when booking the call (no org_id: it is
  // the org's by its admin's email), and a "Send it to us" job.
  await ins(q, "sales_bookings", { id: `sbk_${o}`, name: `${mark} Booker`, org_name: `${mark} Org`, email: `admin-${tag}@mx.local`,
    file_name: `${mark}.csv`, file_type: "text/csv", file_size: 7, file_data: "\\x" + Buffer.from(mark).toString("hex") });
  await ins(q, "onboard_concierge_jobs", { id: `ocj_${o}`, org_id: o, file_name: `${mark}.csv`, file_size: 7 });
  // REPORTS-6 — a report sent on a schedule to named people, and one "do something with these people" press.
  await ins(q, "report_schedules", { id: `rsc_${o}`, org_id: o, target: "board-deck", target_name: `${mark} deck`, frequency: "monthly",
    day: 5, hour: 7, recipients: [`board-${tag}@mx.local`], enabled: true });
  await ins(q, "report_action_batches", { id: `rpb_${o}`, org_id: o, kind: "mailing", report: `${mark} report`, count: 1, made: { groupId: `grp_${o}`, campaignId: `c_${o}` } });
  // DONOR-1 — a saved folder of templates. Org A renaming, filling or deleting it would
  // change what org B's team reaches for.
  await ins(q, "template_folders", { id: `tpf_${o}`, org_id: o, name: `${mark} folder`, items: ["look:evening"] });
}

// org B's id for one param. Paths are matched by prefix; a param this module
// does not own returns undefined, and bResolver goes on as before.
function resolve(p, n, B) {
  const R = [
    [/^\/going-out\/sent\//, { id: `ams_${B}` }],
    [/^\/privacy\/erasures\/:ref\//, { ref: `er_${B}` }],   // ERASE-3: org B's erasure record (its certificate, JSON and PDF)
    [/^\/report-schedules\/:id/, { id: `rsc_${B}` }],   // REPORTS-6: org B's schedule
    [/^\/public-pages\/website\/:id/, { id: `gp_${B}` }],   // FIX-322: org B's giving page, and the line that puts it on a website
    [/^\/public-pages\/folders\/:id/, { id: `tpf_${B}` }],   // DONOR-1: org B's saved template folder
    [/^\/report-people\/batches\//, { id: `rpb_${B}` }],   // REPORTS-6: org B's mailing-draft press
    [/^\/onboarding\/(concierge\/booking|booking-file)\//, { id: `sbk_${B}` }],   // ONBOARD-4: org B's booking file
    [/^\/going-out\/held\//, { id: `mblk_${B}` }],
    [/^\/donors\/:id\/blocked-mail\/:bid/, { bid: `mblk_${B}` }],
    [/^\/donors\/:id\/emails-received\/:kind\/:ref/, { kind: "journey", ref: `mds_${B}` }],
    [/^\/surveys\//, { id: `svy_${B}` }],
    [/^\/pictures\//, { kind: "event_level", id: `evl_${B}` }],
    [/^\/ask\/pins\//, { id: `apin_${B}` }],
    [/^\/data-health\/notice\//, { id: `dhr_${B}` }],
    [/^\/data-health\/merges\//, { id: `dmg_${B}` }],
    [/^\/finance\/unrecorded-charges\//, { id: `sun_${B}` }],   // FIX-86
    [/^\/finance\/ledger-post\//, { id: `lpb_${B}` }],   // LEDGER-3: undo a posting batch
    [/^\/campaign-tidy\/merge\//, { id: `cmg_${B}` }],   // LETTERS-1: undo a campaign merge
    [/^\/grant-funders\/contacts\//, { relId: `drc_${B}` }],
    [/^\/grant-funders\//, { id: `d_${B}` }],
    [/^\/grants\/checklist\//, { taskId: `tgc_${B}` }],
    [/^\/grant-library\//, { id: `glib_${B}` }],
    [/^\/grant-sends\//, { id: `gsnd_${B}` }],
    [/^\/grant-reports\//, { id: `grpt_${B}` }],
    [/^\/funders\/:id\//, { id: `d_${B}` }],
    [/^\/sheets\//, { id: `sht_${B}` }],
    [/^\/migrations\/:id/, { id: `mig_${B}`, sid: `msg_${B}` }],   // MIGRATE-1
    [/^\/sequences\/:id\/steps\/:order/, { order: "1" }],
    [/^\/emails\/journey\//, { draftId: `mds_${B}` }],
    [/^\/capture\/:id\/(?!settled)/, { id: `cap_${B}` }],
    [/^\/setup\/runs\/:id\/files\//, { fileId: `sf_${B}` }],
    [/^\/voice\/memos\//, { id: `vm_${B}`, cardId: "card1" }],
    [/^\/atlas\/actions\//, { id: `aact_${B}` }],
    [/^\/atlas\/fixes\//, { id: `afx_${B}` }],   // ATLAS-14: a card Atlas proposed
    [/^\/atlas\/:id/, { id: `vm_${B}` }],
    [/^\/privacy\/marks\//, { id: `cmk_${B}` }],
    [/^\/privacy\/removals\//, { id: `cer_${B}` }],
    [/^\/email-templates\//, { id: `et_${B.slice(-1)}0000000000${B.slice(-1)}` }],
    [/^\/communications\/picture\//, { of: "campaign", id: `c_${B}` }],   // COMMS-4: org B's email, drawn for its card
    [/^\/email-blocks\/(?!ready\/)/, { id: `esb_${B.slice(-1)}${"0".repeat(18)}${B.slice(-1)}` }],   // BUILDER-2A
    [/^\/email-comments\//, { id: `ecm_${B}` }],            // BUILDER-3
    [/^\/email-comment-mentions\//, { id: `ecmn_${B}` }],   // BUILDER-3
    [/^\/email-review-links\//, { id: `erl_${B}` }],        // BUILDER-3
    [/^\/email-reviews\//, { id: `erl_${B}` }],             // BUILDER-3
    [/^\/insights\/donor\//, { id: `d_${B}` }],
    [/^\/insights\/review\//, { giftId: `g_${B}` }],
    [/^\/readouts\//, { id: `rdo_${B}`, kind: "new_donors" }],
    [/^\/import-mappings\//, { id: `ism_${B}` }],
    [/^\/sheet-import\/jobs\//, { id: `sij_${B}` }],
    [/^\/auction-refund-flags\//, { id: `arf_${B}` }],
    // A removal names a KIND from removal.js's registry and that kind's row.
    [/^\/removals\/:kind/, { kind: "membership_level", id: `mbl_${B}` }],
    [/^\/volunteer-hub\/removals\/:kind/, { kind: "shift", id: `vslot_${B}` }],
    [/^\/org\/invites\//, { id: `inv_${B}` }],
    [/^\/touch-types\//, { id: `ttp_${B}` }],   // TOUCH-1
    [/^\/touch-batches\/:id\/undo/, { id: `tb_${B}` }],   // EDIT-2: org A can't undo org B's batch
    [/^\/donors\/:id\/care-plan\/touches\/:taskId/, { id: `d_${B}`, taskId: `t_${B}` }],   // TOUCH-1: a planned touch's kind or day
  ];
  for (const [re, map] of R) if (re.test(p)) return map[n];
  return undefined;
}

module.exports = { seed, resolve };
