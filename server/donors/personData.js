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
const T = require("../erasure/personTables"), FAMILY = require("../erasure/family"), WHOSE = require("../core/whoseAddress"), EW = require("../erasure/eraseWords");

// FIX-241: the parts written here, and every other table of the list (server/erasure/personTables.js), each with the columns
// server/erasure/personCopy.js says. For the person and every record merged into them, which is the same person.
async function exportPerson(orgId, donorId) {
  // FIX-128: a table this database doesn't have is an empty part. A column it doesn't have is a wrong question, and the copy
  // fails rather than leave a part out: this file says it is everything.
  const one = async (sql, args) => { try { return await query(sql, args); } catch (e) { if (e.code === "42P01") return []; throw e; } };
  const rows = (sql, args) => one(sql.replace(/\$(\d+)/g, "?"), [...sql.matchAll(/\$(\d+)/g)].map(m => args[m[1] - 1]));
  const [donor] = await one(`SELECT * FROM donors WHERE id=? AND org_id=?`, [donorId, orgId]);
  if (!donor) return null;
  const COPY = require("../erasure/personCopy");
  const strip = r => Object.fromEntries(Object.entries(r).filter(([k]) => !COPY.NOT_OF_THE_RECORD.includes(k)));
  const under = (await require("../erasure/family").under(query, orgId, donorId)).map(r => r.id);
  const ids = [donorId, ...new Set(under)], on = [orgId, ids];
  const merged = under.length ? await one(`SELECT * FROM donors WHERE org_id=? AND id = ANY(?::text[])`, [orgId, under]) : [];
  const emails = [...new Set([donor, ...merged].flatMap(d => [d.email, d.email2]).filter(Boolean).map(e => String(e).trim()))];
  const owners = emails.length ? await WHOSE.whose(query, orgId, emails.map(e => e.toLowerCase())) : new Map();
  const alone = emails.filter(e => !(owners.get(e.toLowerCase()) || []).some(id => !ids.includes(id)));   // an address two people share finds the other one's rows too
  const lent = await require("../erasure/lent").told(one, orgId, ids);   // somebody else's details, from a merge that was undone
  const listed = await COPY.copyOf(rows, orgId, ids, alone, lent);
  const [home] = donor.household_id ? await one(`SELECT name FROM households WHERE id=? AND org_id=?`, [donor.household_id, orgId]) : [];
  const out = {
    exportedAt: new Date().toISOString(),
    about: "Everything this organisation's Steward holds about one person. Gifts and money records are included with their amounts; staff-only scoring fields are included because they are about this person.",
    profile: strip(donor),
    recordsMergedIntoTheirs: merged.map(strip),
    gifts: (await one(`SELECT g.id, g.date, g.amount, g.type, g.payment_method, g.check_number, f.name AS fund, g.notes, g.memo, g.tribute_type, g.tribute_name, g.property_description, g.refund_reason, g.custom_fields, COALESCE(${require("../core/campaignName").nameSql("g")}, g.campaign) AS campaign
                         FROM gifts g LEFT JOIN fin_funds f ON f.id=g.fund_id WHERE g.org_id=? AND g.donor_id = ANY(?::text[]) ORDER BY g.date`, on)),
    pledges: await one(`SELECT id, amount, due_date, status, notes FROM pledges WHERE org_id=? AND donor_id = ANY(?::text[])`, on),
    receipts: await one(`SELECT id, created_at, receipt_number, type, sent_to, CASE WHEN type <> 'household_year_end' THEN snapshot END AS snapshot FROM receipts WHERE org_id=? AND donor_id = ANY(?::text[])`, on),   // a household's paper says what the others gave
    // SECURE-3: a person's own export holds what was written to and from them, so a synced email opens here.
    notesEmailsAndMeetingsLogged: (await one(`SELECT id, org_id, type, date, note, body_sealed, body_key_id, metadata FROM interactions WHERE org_id=? AND donor_id = ANY(?::text[]) ORDER BY date`, on))
      .map(r => { const { org_id, body_unreadable, ...o } = SEALED_MAIL.openInteraction(r); return body_unreadable ? { ...o, unreadable: true } : o; }),
    meetingsFromCalendars: await one(`SELECT id, title, starts_at, ends_at, location, note FROM calendar_events WHERE org_id=? AND person_ids && ?::text[]`, on),
    volunteerHours: await one(`SELECT id, date, hours, role, note FROM volunteer_shifts WHERE org_id=? AND person_id = ANY(?::text[])`, on),
    customFields: await one(`SELECT v.field_id, d.label AS field, v.value FROM custom_field_values v LEFT JOIN custom_field_defs d ON d.id=v.field_id AND d.org_id=v.org_id WHERE v.org_id=? AND v.donor_id = ANY(?::text[])`, on),
    changesToTheRecord: (await one(`SELECT id, created_at, created_by_name, before, after FROM person_changes WHERE org_id=? AND donor_id = ANY(?::text[]) ORDER BY created_at`, on)).map(({ id, ...r }) => ({ ...r, ...lent.get(`person_changes ${id}`) })).filter(r => !r.gone),   // FIX-71
    // PROSPECT-1: what a screening provider returned about them, with the provider and the date, so a request for their data covers it.
    screeningResults: await one(`SELECT provider, screened_on, capacity_low_cents, capacity_high_cents, real_estate_low_cents, real_estate_high_cents,
                                   other_gifts, foundation_ties, business_affiliations, created_at FROM screening_results WHERE org_id=? AND donor_id = ANY(?::text[]) ORDER BY screened_on`, on),
    // Somebody else's record is an id here and what they are to this person, and a household a count: the copy is for one person.
    relationships: await one(`SELECT r.id, r.donor_id_a, r.donor_id_b, r.relationship_type AS relationship, r.notes FROM donor_relationships r
                               WHERE r.org_id=? AND (r.donor_id_a = ANY(?::text[]) OR r.donor_id_b = ANY(?::text[]))`, [orgId, ids, ids]),
    household: home ? { name: home.name, others: (await one(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=? AND household_id=? AND id <> ALL(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL`, [orgId, donor.household_id, ids]))[0].n } : null,
    printedInTheAnnualReport: await one(`SELECT print_as, off AS not_printed, created_at, created_by_name FROM print_names WHERE org_id=? AND person_ids && ?::text[] ORDER BY created_at`, on),   // FIX-200
    ...listed,
    optOuts: {
      flags: { do_not_contact: donor.do_not_contact, do_not_solicit: donor.do_not_solicit, do_not_mail: donor.do_not_mail, do_not_email: donor.do_not_email, do_not_call: donor.do_not_call },
      emailSuppressions: emails.length ? await one(`SELECT email, reason, created_at FROM email_suppressions WHERE org_id=? AND lower(email) = ANY(?::text[]) ORDER BY created_at`, [orgId, emails.map(e => e.toLowerCase())]) : [],
      listsThatSaidDoNot: emails.length ? await one(`SELECT email, do_not_contact, do_not_solicit, do_not_mail, do_not_email, do_not_call, file_name, created_at FROM kept_address_marks WHERE org_id=? AND email = ANY(?::text[]) ORDER BY created_at`, [orgId, emails.map(e => e.trim().toLowerCase())]) : [],   // FIX-189
      saidNoToEmail: await one(`SELECT kind, at, said_from, tool, day::text AS day FROM email_said_no WHERE org_id=? AND donor_id = ANY(?::text[]) ORDER BY at`, on),   // FIX-123
      askedForEmailAgain: await one(`SELECT emails, how, day::text AS day, note, created_at, created_by_name FROM email_asked_again WHERE org_id=? AND donor_id = ANY(?::text[]) ORDER BY created_at`, on),   // FIX-123
    },
    ...(await require("../erasure/alsoErase").gather({ orgId, donorId, ids, name: donor.name, emails, alone: alone.map(e => e.toLowerCase()), rows })),   // FIX-111: what other products keep
  };
  return out;
}

// One statement in a savepoint of its own. A table not on this database is passed over; a missing column undoes it all (FIX-128).
function stepsOf(client) {
  let rows = 0;
  const step = async (sql, args) => {
    await client.query("SAVEPOINT s");
    try { const r = await client.query(sql, args); await client.query("RELEASE SAVEPOINT s"); rows += r.rowCount || 0; return r; }
    catch (e) {
      await client.query("ROLLBACK TO SAVEPOINT s");
      if (e.code === "42P01") return { rows: [], rowCount: 0 };
      throw e;
    }
  };
  return { step, touched: () => rows };
}
// Every table of a rule, with its column.
const which = rule => Object.entries(T.PEOPLE).filter(([, p]) => p[0] === rule).map(([t, p]) => [t, p[1]]);

// EVERY ROW OF AN ERASED PERSON, IN ORDER, INSIDE ONE TRANSACTION.
// What happens to each table is in personTables.js. This is the order, and why:
//   1. what needs the name while it is known: receipts, statements, other products' own steps, the household, the trash, uploaded files
//   2. the rows that go
//   3. the name in everybody else's words. The record's own line of that list is first, as changing it writes History
//   4. rows found by address, then the record itself: blank, and erased
//   5. the rows that stay, which the database empties once the record says erased (everyTable.js)
//   6. what History kept of them, after the last write to the record
// scripts/ops/fix241-erase-again.js calls it too, for somebody erased earlier, without a name (`whole` is false).
async function eraseRows(client, step, orgId, about, { whole = true } = {}) {
  const ALSO = require("../erasure/alsoErase");
  const { ids, known, names, emails } = about;
  const files = await FAMILY.filesOf(client, orgId, about);

  await step(`UPDATE receipts SET sent_to=NULL, pdf_data=NULL,
                snapshot = CASE WHEN snapshot IS NULL THEN NULL ELSE jsonb_set(snapshot - 'donorAddress' - 'donorEmail' - 'customMessage' - 'printAs', '{donorName}', to_jsonb($3::text)) END
              WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids, ERASED_NAME]);
  for (const p of known) await require("../receipts/statementErase").eraseFromStatements({ client, step, orgId, donorId: p.id, name: p.name, household: p.household_id, erasedName: ERASED_NAME });   // YEAREND-1
  for (const p of known) await ALSO.run({ step, orgId, donorId: p.id, name: p.name, emails });   // MIGRATE-1: names other products keep
  const more = await ALSO.family({ step, orgId, about, whole });
  files.push(...more.files);

  const gone = {};   // ERASE-3: what each delete took, for the record
  for (const [t, by] of which("delete")) gone[t] = (await step(`DELETE FROM ${t} WHERE org_id=$1 AND ${T.theirs(by)}${T.gone(t)}`, [orgId, ids])).rowCount || 0;
  for (const [t, [these, without]] of Object.entries(T.STAY)) await step(`UPDATE ${t} SET ${without} WHERE org_id=$1 AND ${T.theirs(T.PEOPLE[t][1])} AND ${these}`, [orgId, ids]);
  const who = { ...about, names: [...names, ...more.names], id: ids };
  // FIX-65 item 1: their name, typed into somebody else's row, and into the audit log (through a redacted copy: the log itself is
  // append-only), reads "an erased person". Done while the name is known.
  await EW.takeOut(step, orgId, who);
  await require("../erasure/sealedWords").swapSealed(step, orgId, ids, EW.finder(who), SEALED_MAIL);   // and in somebody else's synced email, which is sealed
  // VOL-3 item 3: every application that is theirs, or nobody's and sent from one of their addresses.
  await step(`DELETE FROM volunteer_applications WHERE org_id=$1 AND (person_id = ANY($2::text[]) OR (person_id IS NULL AND lower(email) = ANY($3::text[])))`, [orgId, ids, emails]);
  await FAMILY.clear(client, orgId, ids, ERASED_NAME);   // what each merge kept for its Undo: the records as they were, a gift's notes
  // SAFE-7 item 5: a journey email still waiting to go is closed; one already sent keeps its row, without its words.
  await step(`DELETE FROM journey_sends WHERE org_id=$1 AND donor_id = ANY($2::text[]) AND sent_at IS NULL`, [orgId, ids]);
  await step(`UPDATE journey_sends SET subject=NULL, reason=NULL, error=NULL WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
  // Meetings: they leave every meeting; a meeting with nobody else in it goes.
  await step(`UPDATE calendar_events SET person_ids=ARRAY(SELECT x FROM UNNEST(person_ids) WITH ORDINALITY AS u(x, i) WHERE x <> ALL($2::text[]) ORDER BY i), title='Meeting', note=NULL, next_step=NULL, location=NULL
              WHERE org_id=$1 AND person_ids && $2::text[] AND NOT person_ids <@ $2::text[]`, [orgId, ids]);
  await step(`DELETE FROM calendar_events WHERE org_id=$1 AND person_ids <> '{}' AND person_ids <@ $2::text[]`, [orgId, ids]);
  await byAddress(client, step, orgId, about);

  // The record itself: a name that says what happened, and nothing else.
  await step(`UPDATE donors SET ${T.DONOR_BLANK.map(c => `${c}=NULL`).join(", ")} WHERE org_id=$1 AND id = ANY($2::text[])`, [orgId, ids]);
  await step(`UPDATE donors SET name=$3, tags='[]', custom_fields='{}'::jsonb, external_donor_ids=NULL, erased_at=COALESCE(erased_at, NOW()) WHERE org_id=$1 AND id = ANY($2::text[])`, [orgId, ids, ERASED_NAME]);

  for (const [t, by] of which("clear")) await step(`UPDATE ${t} SET ${[T.touch(t), T.ALSO[t]].filter(Boolean).join(", ")} WHERE org_id=$1 AND ${T.theirs(by)}`, [orgId, ids]);
  const drop = await FAMILY.dropFiles(client, orgId, [...new Set(files)]);

  // FIX-71 item 6: what History kept of their old details, and what an import saved of them (FIX-95).
  await step(`DELETE FROM person_changes WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
  await step(`DELETE FROM import_person_changes WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [orgId, ids]);
  return { gone, drop };
}

// Rows that know them by an address. One that somebody else here has too takes only what is surely theirs: a row with their name on it, and
// what a payment or a bounced email left (ALWAYS), as the erasure always did.
const ALWAYS = new Set(["inbound_email_unmatched", "notification_failures", "gift_starts", "stripe_unrecorded"]);
async function byAddress(client, step, orgId, { ids, names, emails, near }) {
  if (!emails.length) return;
  const owners = await WHOSE.whose((s, a) => queryTx(client, s, a), orgId, emails);
  const alone = emails.filter(e => !(owners.get(e.trim()) || owners.get(e) || []).some(id => !ids.includes(id)));
  const p = EW.pattern({ names, near }, { as: "name" });
  for (const [t, [col, name, rule, , also]] of Object.entries(T.ADDRESS)) {
    if (/^(keep|own)/.test(rule)) continue;
    const args = [orgId, emails, ALWAYS.has(t) ? emails : alone, ...(name && p ? [p] : [])];
    const found = `org_id=$1 AND lower(${col}) = ANY($2::text[]) AND (lower(${col}) = ANY($3::text[])${name && p ? ` OR ${name} ~* $4` : ""})${also ? ` AND ${also}` : ""}`;
    await step(rule === "delete" ? `DELETE FROM ${t} WHERE ${found}` : `UPDATE ${t} SET ${rule.replace(/^clear: /, "")} WHERE ${found}`, args);
  }
  // SAFE-7 item 5: a one-tap giving or portal link sent to an address two people share stops working.
  await step(`UPDATE portal_magic_links SET superseded_at=NOW() WHERE org_id=$1 AND lower(email) = ANY($2::text[]) AND used_at IS NULL AND superseded_at IS NULL`, [orgId, emails]);
}

// ERASE-3: `opts.asked` is who asked and how (a key of server/erasure/records.js ASKED); `who.role` the eraser's role.
async function erasePerson(orgId, donorId, who, opts = {}) {
  const RECORDS = require("../erasure/records");
  const ERASE = require("../erasure/storedAnswers");   // FIX-62
  const forgetInsights = async step => {
    await step(`DELETE FROM stored_insights WHERE org_id=$1`, [orgId]);
    await step(`DELETE FROM stored_insights_parts WHERE org_id=$1`, [orgId]);   // LOAD-2: the same answer, cut up by person
  };
  const out = await withTransaction(async client => {
    const { step, touched } = stepsOf(client);
    // FIX-241: everything below is for them and for every record merged into them.
    const about = await FAMILY.take(client, orgId, donorId);
    if (!about || about.mergedAway || about.already) return about;
    const { ids } = about;
    // FIX-161: a card that can still be charged is said first, and she chooses. The erasure never cancels the plan itself.
    const left = await require("./trashHolds").planLeft((sql, args) => queryTx(client, sql, args), orgId, ids);
    if (left && !opts.planStays) return { planLeft: left };
    const before = await RECORDS.take(client, orgId, ids);   // ERASE-3: what is about to go, counted before it does
    await require("../core/ownNo").keepSplit((sql, args) => queryTx(client, sql, args), orgId, ids);   // FIX-123: the other half of a couple's record keeps their own no
    await FAMILY.keepNo(client, orgId, about);   // whoever said no to email isn't written to once nobody is left to carry the mark

    // Every row that is theirs or names them: what happens to each table is in server/erasure/personTables.js (FIX-241).
    const { gone, drop } = await eraseRows(client, step, orgId, about);
    // SIGNALS-1: their signals go, and the one that says a person was erased names nobody.
    await require("../core/signals").erasePerson(client, orgId, ids, who);
    // SCALE-2: stored answers. A stored Home or Drift answer can carry the name (the Drift list, the top donors); the writes above already
    // make every one of them unservable, and these take the bytes away too. Each recomputes on its next read.
    await step(`DELETE FROM org_summary WHERE org_key=$1`, [orgId]);
    // INSIGHTS-2: the org's stored Insights carry names too; the worker rebuilds them.
    await forgetInsights(step);
    await ERASE.noteErase(client, orgId);   // FIX-62: an answer being worked out now is not stored after this
    // ERASE-3: the one permanent record of it, in the same transaction: numbers, days and the staff member, never the person.
    const record = await RECORDS.write(client, orgId, donorId, { ids, who, asked: opts.asked, before: { ...RECORDS.counts(before, gone), plans_left: left ? left.plans.length || 1 : 0 } });
    return { erased: true, rowsTouched: touched(), record, drop, plansLeft: left ? left.plans.length || 1 : 0 };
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

module.exports = { exportPerson, erasePerson, eraseRows, stepsOf, ERASED_NAME };
