// personData.js — TRUST-2 Part 4. ONE PERSON'S DATA: EXPORT IT, OR ERASE IT.
//
// A donor writes and asks what you hold about them, or asks you to forget
// them. Both answers come from here, so "everything about this person" is one
// list, kept in one place, rather than two lists that drift apart.
//
// ERASE KEEPS THE MONEY AND LOSES THE PERSON. Every gift, pledge, receipt and
// ledger line stays, with its amount, date and fund, attached to a record now
// called "Erased person" with nothing else on it. The books keep the money, on
// Finance's erased line and in no total (FIX-66). What goes:
// the name, every contact detail, notes, tags, custom fields, the photo, every
// logged email, meeting and conversation, drafts, tasks and every free-text
// field that could name them, here and in the copies of their name the money
// record keeps (the ledger description, the receipt snapshot and its PDF, the
// cheque photo).
//
// THE RECORDS MERGED INTO THEM ARE THE SAME PERSON, so they go too, and those merges stay done (FIX-241,
// server/erasure/family.js). So do the survey answers they sent and the files on their notes.
//
// WHAT IS KEPT, AND SAID SO ON THE PRIVACY PAGE:
//   · their address on the do-not-email list, if they asked not to be mailed or were marked so,
//     so they are never mailed again by accident
//   · the audit history, which is append-only by design; it records that the
//     erasure happened, and never what was erased
//
// Everything runs in ONE transaction. A table that does not exist on an older
// database is skipped; any other failure undoes the whole erasure.
"use strict";
const { query, withTransaction, queryTx } = require("../../db");
const SEALED_MAIL = require("../mail/sealedMail");

const ERASED_NAME = require("../../shared/numbers/giftPerson").STORED_ERASED_NAME;

// The donors columns that describe the person. Set to NULL, except the few
// with NOT NULL or JSON shapes, which get an empty value.
const DONOR_PII_NULL = ["file_name_as_written", "email", "email2", "phone", "mobile", "address", "address2", "city", "state", "zip", "country",
  "notes", "about_them", "employer", "middle_name", "suffix", "salutation", "spouse_name", "contact_name", "latitude", "longitude",
  "geocode_key", "geocoded_at", "geocode_status", "geocode_provider", "photo_asset_id", "photo_source_url",
  "photo_fetch_status", "photo_fetch_error", "score_rationale", "wealth_screen_source", "wealth_screen_rating",
  "wealth_screen_capacity", "wealth_screen_date", "deceased_date", "funder_ein", "external_donor_id",
  "external_household_id", "email_unreachable_reason", "marks_kept", "marks_kept_at",   // FIX-104
  // GIVE-2 §4 — THE SAVED CARD GOES WHEN THEY ASK TO BE FORGOTTEN. These are
  // not a card number, but they are a pointer at one: with them, anybody who
  // knows the address could ask for a one-tap link and charge it. A person who
  // has asked to be forgotten has withdrawn exactly that permission. The card
  // itself lives on the organisation's own Stripe account and is theirs to
  // remove there; Steward stops being able to reach it here.
  "express_pm_id", "express_pm_brand", "express_pm_last4", "express_pm_saved_at"];

// Rows that are about the person and nothing else: removed.
// ERASE-3: tasks go before threads. A Thread step's delete takes its mirrored task with it (trg_thread_task_sync), and the
// erasure record counts the tasks by what this delete took, so the same rows go and all of them are counted.
const DELETE_BY_DONOR = ["interaction_attachments", "interactions", "tasks", "threads", "thank_you_drafts", "milestone_drafts", "agent_drafts", "note_reminders",
  "moves", "custom_field_values", "donor_materials", "campaign_recipients", "email_marketing_activity",
  "tribute_notices", "opportunities", "planned_gifts", "portfolio_members", "care_plans", "donor_designations", "cultivation_plans", "reconnect_sends",
  "sequence_enrollments", "sequence_sends", "gift_duplicate_questions", "import_merges", "donor_account_links",
  "portal_audit_log",
  // FIX-71 item 6: an erased person's old addresses stayed here; field history's own comment said they went.
  "donor_address_history",
  // PROSPECT-1 — screening results and a public filing looked up for them.
  "screening_results", "public_filings",
  // SAFE-7 item 5 — what was still waiting to reach them or point at them: a video thank-you and its public link,
  // a give or change-card link not yet used, this week's five, and a journey's "skipped" line that names them.
  "video_thanks", "recurring_proposals", "home_week_five", "journey_start_skips",
  "email_asked_again", "email_said_no"];   // FIX-123: when and how they asked for email again, and when they said no

async function exportPerson(orgId, donorId) {
  // FIX-128: a table this database doesn't have is an empty part. A column it doesn't have is a wrong question, and the copy
  // fails rather than leave a part out: this file says it is everything.
  const one = async (sql, args) => { try { return await query(sql, args); } catch (e) { if (e.code === "42P01") return []; throw e; } };
  const [donor] = await one(`SELECT * FROM donors WHERE id=? AND org_id=?`, [donorId, orgId]);
  if (!donor) return null;
  const strip = r => { const o = { ...r }; delete o.org_id; return o; };
  const out = {
    exportedAt: new Date().toISOString(),
    about: "Everything this organisation's Steward holds about one person. Gifts and money records are included with their amounts; staff-only scoring fields are included because they are about this person.",
    profile: strip(donor),
    gifts: (await one(`SELECT g.id, g.date, g.amount, g.type, g.payment_method, f.name AS fund, g.notes, g.tribute_name, g.campaign
                         FROM gifts g LEFT JOIN fin_funds f ON f.id=g.fund_id WHERE g.org_id=? AND g.donor_id=? ORDER BY g.date`, [orgId, donorId])),
    pledges: await one(`SELECT id, amount, due_date, status, notes FROM pledges WHERE org_id=? AND donor_id=?`, [orgId, donorId]),
    receipts: await one(`SELECT id, created_at, sent_to, snapshot FROM receipts WHERE org_id=? AND donor_id=?`, [orgId, donorId]),
    // SECURE-3: a person's own export holds what was written to and from them, so a synced email opens here.
    notesEmailsAndMeetingsLogged: (await one(`SELECT id, org_id, type, date, note, body_sealed, body_key_id, metadata FROM interactions WHERE org_id=? AND donor_id=? ORDER BY date`, [orgId, donorId]))
      .map(r => { const { org_id, body_unreadable, ...o } = SEALED_MAIL.openInteraction(r); return body_unreadable ? { ...o, unreadable: true } : o; }),
    meetingsFromCalendars: await one(`SELECT id, title, starts_at, ends_at, location, note FROM calendar_events WHERE org_id=? AND ?=ANY(person_ids)`, [orgId, donorId]),
    events: await one(`SELECT a.id, e.name AS event, a.name, a.email, a.dietary, a.notes, a.created_at FROM event_attendees a
                         LEFT JOIN events e ON e.id=a.event_id WHERE a.org_id=? AND a.donor_id=?`, [orgId, donorId]),
    volunteerHours: await one(`SELECT id, date, hours, note FROM volunteer_shifts WHERE org_id=? AND person_id=?`, [orgId, donorId]),
    customFields: await one(`SELECT field_id, value FROM custom_field_values WHERE org_id=? AND donor_id=?`, [orgId, donorId]),
    changesToTheRecord: await one(`SELECT created_at, created_by_name, before, after FROM person_changes WHERE org_id=? AND donor_id=? ORDER BY created_at`, [orgId, donorId]),   // FIX-71
    // PROSPECT-1 — what a screening provider returned about them, with the
    // provider and the date, so a request for their data covers it.
    screeningResults: await one(`SELECT provider, screened_on, capacity_low_cents, capacity_high_cents, real_estate_low_cents, real_estate_high_cents,
                                   other_gifts, foundation_ties, business_affiliations, created_at FROM screening_results WHERE org_id=? AND donor_id=? ORDER BY screened_on`, [orgId, donorId]),
    relationships: await one(`SELECT id, donor_id_a, donor_id_b, relationship_type AS relationship, notes FROM donor_relationships WHERE org_id=? AND (donor_id_a=? OR donor_id_b=?)`, [orgId, donorId, donorId]),
    printedInTheAnnualReport: await one(`SELECT print_as, off AS not_printed, created_at, created_by_name FROM print_names WHERE org_id=? AND ?=ANY(person_ids) ORDER BY created_at`, [orgId, donorId]),   // FIX-200
    optOuts: {
      flags: { do_not_contact: donor.do_not_contact, do_not_solicit: donor.do_not_solicit, do_not_mail: donor.do_not_mail, do_not_email: donor.do_not_email, do_not_call: donor.do_not_call },
      emailSuppressions: donor.email ? await one(`SELECT email, reason, created_at FROM email_suppressions WHERE org_id=? AND lower(email)=lower(?)`, [orgId, donor.email]) : [],
      listsThatSaidDoNot: (donor.email || donor.email2) ? await one(`SELECT email, do_not_contact, do_not_solicit, do_not_mail, do_not_email, do_not_call, file_name, created_at FROM kept_address_marks WHERE org_id=? AND email = ANY(?::text[]) ORDER BY created_at`, [orgId, [donor.email, donor.email2].filter(Boolean).map(e => String(e).trim().toLowerCase())]) : [],   // FIX-189
      saidNoToEmail: await one(`SELECT kind, at, said_from, tool, day::text AS day FROM email_said_no WHERE org_id=? AND donor_id=? ORDER BY at`, [orgId, donorId]),   // FIX-123
      askedForEmailAgain: await one(`SELECT emails, how, day::text AS day, note, created_at, created_by_name FROM email_asked_again WHERE org_id=? AND donor_id=? ORDER BY created_at`, [orgId, donorId]),   // FIX-123
    },
    ...(await require("../erasure/alsoErase").gather({ orgId, donorId, name: donor.name, emails: [donor.email, donor.email2].filter(Boolean),   // FIX-111: what other products keep
      rows: (sql, args) => one(sql.replace(/\$(\d+)/g, "?"), [...sql.matchAll(/\$(\d+)/g)].map(m => args[m[1] - 1])) })),
  };
  return out;
}

// ERASE-3: `opts.asked` is who asked and how (a key of server/erasure/records.js ASKED); `who.role` the eraser's role.
async function erasePerson(orgId, donorId, who, opts = {}) {
  const RECORDS = require("../erasure/records");
  const ERASE = require("../erasure/storedAnswers");   // FIX-62
  const FAMILY = require("../erasure/family");   // FIX-241
  const forgetInsights = async step => {
    await step(`DELETE FROM stored_insights WHERE org_id=$1`, [orgId]);
    await step(`DELETE FROM stored_insights_parts WHERE org_id=$1`, [orgId]);   // LOAD-2: the same answer, cut up by person
  };
  const out = await withTransaction(async client => {
    let n = 0;
    const step = async (sql, args) => {
      await client.query("SAVEPOINT s");
      try { const r = await client.query(sql, args); await client.query("RELEASE SAVEPOINT s"); n += r.rowCount || 0; return r; }
      catch (e) {
        await client.query("ROLLBACK TO SAVEPOINT s");
        if (e.code === "42P01") return { rows: [], rowCount: 0 };   // a table not on this database; a missing column undoes it all (FIX-128)
        throw e;
      }
    };
    // FIX-241: everything below is for them and for every record merged into them.
    const about = await FAMILY.take(client, orgId, donorId);
    if (!about || about.mergedAway || about.already) return about;
    const { ids, known, names, emails } = about;
    // FIX-161: a card that can still be charged is said first, and she chooses. The erasure never cancels the plan itself.
    const left = await require("./trashHolds").planLeft((sql, args) => queryTx(client, sql, args), orgId, ids);
    if (left && !opts.planStays) return { planLeft: left };
    const before = await RECORDS.take(client, orgId, ids);   // ERASE-3: what is about to go, counted before it does
    const files = await FAMILY.filesOf(client, orgId, about);
    await require("../core/ownNo").keepSplit((sql, args) => queryTx(client, sql, args), orgId, ids);   // FIX-123: the other half of a couple's record keeps their own no
    await FAMILY.keepNo(client, orgId, about);   // whoever said no to email isn't written to once nobody is left to carry the mark

    // The money record: kept, with every copy of the name taken out.
    await step(`UPDATE gifts SET notes=NULL, tribute_name=NULL, quid_pro_quo_desc=NULL, custom_fields='{}'::jsonb, cheque_asset_id=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
    await step(`UPDATE gifts SET notes=NULL, custom_fields='{}'::jsonb WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
    await step(`UPDATE fin_transactions SET description='Gift', vendor_donor=$3, notes=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids, ERASED_NAME]);
    await step(`UPDATE receipts SET sent_to=NULL, pdf_data=NULL,
                  snapshot = CASE WHEN snapshot IS NULL THEN NULL ELSE jsonb_set(snapshot - 'donorAddress' - 'donorEmail' - 'customMessage' - 'printAs', '{donorName}', to_jsonb($3::text)) END
                WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids, ERASED_NAME]);
    for (const p of known) await require("../receipts/statementErase").eraseFromStatements({ client, step, orgId, donorId: p.id, name: p.name, household: p.household_id, erasedName: ERASED_NAME });   // YEAREND-1
    await step(`UPDATE pledges SET notes=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
    for (const p of known) await require("../erasure/alsoErase").run({ step, orgId, donorId: p.id, name: p.name, emails });   // MIGRATE-1: names other products keep
    await step(`UPDATE pos_sales SET buyer_name=NULL, buyer_email=NULL, buyer_phone=NULL WHERE org_id=$1 AND person_id = ANY($2::text[])`, [orgId, ids]);
    await step(`UPDATE payment_recovery_events SET detail=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
    await step(`UPDATE event_attendees SET name=$3, email=NULL, notes=NULL, dietary=NULL, recognition=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids, ERASED_NAME]);
    await step(`UPDATE peer_fundraisers SET name=$3, email='', story=NULL, image_url=NULL WHERE org_id=$1 AND person_id = ANY($2::text[])`, [orgId, ids, ERASED_NAME]);
    await step(`UPDATE volunteer_shifts SET note=NULL WHERE org_id=$1 AND person_id = ANY($2::text[])`, [orgId, ids]);

    // Everything that is only about them: gone.
    const gone = {};   // ERASE-3: what each delete took, for the record
    for (const t of DELETE_BY_DONOR) gone[t] = (await step(`DELETE FROM ${t} WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids])).rowCount || 0;
    await step(`DELETE FROM donor_relationships WHERE org_id=$1 AND (donor_id_a = ANY($2::text[]) OR donor_id_b = ANY($2::text[]))`, [orgId, ids]);
    // FIX-65 item 1: their name, typed into somebody else's task, Thread step or activity line, and into the audit log
    // (through a redacted copy: the log itself is append-only), reads "an erased person". Done while the name is known.
    await require("../erasure/eraseWords").takeOut(step, orgId, { names, emails, id: ids });
    // VOL-3 item 3: their volunteer record, what they sent from the volunteer page, and every
    // application that is theirs (linked to them, or to nobody and sent from one of their addresses) with its
    // answers. An erased person's name must not survive on the Applications list.
    for (const t of ["volunteer_notes", "volunteer_signups", "volunteer_group_members", "volunteer_credentials", "volunteer_magic_links", "supporter_links", "supporter_sessions",
                     "volunteer_records", "volunteer_page_signups"])
      await step(`DELETE FROM ${t} WHERE org_id=$1 AND person_id = ANY($2::text[])`, [orgId, ids]);
    await step(`DELETE FROM volunteer_applications WHERE org_id=$1 AND (person_id = ANY($2::text[]) OR (person_id IS NULL AND lower(email) = ANY($3::text[])))`, [orgId, ids, emails]);
    await step(`DELETE FROM agent_writes WHERE org_id=$1 AND entity_id = ANY($2::text[])`, [orgId, ids]);
    await FAMILY.clear(client, orgId, ids, ERASED_NAME);   // what each merge kept for its Undo: the records as they were, a gift's notes
    // SAFE-7 item 5: a journey email still waiting to go is closed; one already sent keeps its row, without its words.
    await step(`DELETE FROM journey_sends WHERE org_id=$1 AND donor_id = ANY($2::text[]) AND sent_at IS NULL`, [orgId, ids]);
    await step(`UPDATE journey_sends SET subject=NULL, reason=NULL, error=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
    // Meetings: they leave every meeting; a meeting with nobody else in it goes.
    await step(`UPDATE calendar_events SET person_ids=ARRAY(SELECT x FROM UNNEST(person_ids) WITH ORDINALITY AS u(x, i) WHERE x <> ALL($2::text[]) ORDER BY i), title='Meeting', note=NULL, next_step=NULL, location=NULL
                WHERE org_id=$1 AND person_ids && $2::text[] AND NOT person_ids <@ $2::text[]`, [orgId, ids]);
    await step(`DELETE FROM calendar_events WHERE org_id=$1 AND person_ids <> '{}' AND person_ids <@ $2::text[]`, [orgId, ids]);
    if (emails.length) {
      await step(`DELETE FROM inbound_email_unmatched WHERE org_id=$1 AND lower(from_email) = ANY($2)`, [orgId, emails]);
      await step(`DELETE FROM notification_failures WHERE org_id=$1 AND lower(recipient_email) = ANY($2)`, [orgId, emails]);
      // SAFE-7 item 5: a one-tap giving or portal link sent to their address stops working; an unfinished gift is let go.
      await step(`UPDATE portal_magic_links SET superseded_at=NOW() WHERE org_id=$1 AND lower(email) = ANY($2) AND used_at IS NULL AND superseded_at IS NULL`, [orgId, emails]);
      await step(`DELETE FROM gift_starts WHERE org_id=$1 AND lower(email) = ANY($2)`, [orgId, emails]);
      await step(`UPDATE stripe_unrecorded SET payer_name=NULL, payer_email=NULL WHERE org_id=$1 AND lower(payer_email) = ANY($2)`, [orgId, emails]);   // FIX-86
    }

    // The record itself: a name that says what happened, and nothing else.
    const sets = DONOR_PII_NULL.map((c, i) => `${c}=NULL`).join(", ");
    await step(`UPDATE donors SET ${sets} WHERE org_id=$1 AND id = ANY($2::text[])`, [orgId, ids]);
    await step(`UPDATE donors SET name=$3, tags='[]', custom_fields='{}'::jsonb, external_donor_ids=NULL, erased_at=NOW() WHERE org_id=$1 AND id = ANY($2::text[])`,
      [orgId, ids, ERASED_NAME]);
    const drop = await FAMILY.dropFiles(client, orgId, files);
    // SCALE-2: stored answers. A stored Home or Drift answer can carry the
    // name (the Drift list, the top donors); the writes above already make
    // every one of them unservable, and these take the bytes away too. Each
    // recomputes on its next read.
    // FIX-71 item 6: what History kept of their old details. After the last write to the record, so nothing follows it in.
    await step(`DELETE FROM person_changes WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
    await step(`DELETE FROM import_person_changes WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);   // FIX-95: and what an import saved of them
    await step(`DELETE FROM donor_drift WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
    // SIGNALS-1: their signals go, and the one that says a person was erased names nobody.
    await require("../core/signals").erasePerson(client, orgId, ids, who);
    await step(`DELETE FROM org_summary WHERE org_key=$1`, [orgId]);
    // INSIGHTS-2: the org's stored Insights carry names too; the worker rebuilds them.
    await forgetInsights(step);
    await ERASE.noteErase(client, orgId);   // FIX-62: an answer being worked out now is not stored after this
    // ERASE-3: the one permanent record of it, in the same transaction: numbers, days and the staff member, never the person.
    const record = await RECORDS.write(client, orgId, donorId, { ids, who, asked: opts.asked, before: { ...RECORDS.counts(before, gone), plans_left: left ? left.plans.length || 1 : 0 } });
    return { erased: true, rowsTouched: n, record, drop, plansLeft: left ? left.plans.length || 1 : 0 };
  });
  if (!out || !out.erased) return out;
  await ERASE.sweep(withTransaction, orgId, forgetInsights);
  // FIX-80 item 4: the org's Insights were just deleted, so Home's five is gone until they are built
  // again: the rebuild goes now, ahead of everything else for the org (never the deleted answer back).
  // The job is Insights' own (server/insights/store.js handles "handler:insights", key insights:<org>).
  const JQ = require("../jobs/jobQueue");
  await JQ.enqueue({ name: "handler:insights", orgId, key: `insights:${orgId}`, payload: { orgId, asOf: null }, priority: JQ.PRIORITY.NOW, forward: true })
    .catch(e => console.error("[erase] insights rebuild:", e.message));
  // The files themselves, wherever they are stored. One that can't be reached now goes on the worker's next daily pass.
  if (out.drop) await require("../shared/assetStore").purgeExpiredAssets({ orgId }).catch(e => console.error("[erase] files:", e.message));
  return out;
}

module.exports = { exportPerson, erasePerson, ERASED_NAME };
