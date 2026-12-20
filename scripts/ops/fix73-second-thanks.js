#!/usr/bin/env node
// scripts/ops/fix73-second-thanks.js · FIX-73 items 1, 2 and 5. THE DRAFTS AND GIFTS FROM BEFORE THE FIX.
//
//   node scripts/ops/fix73-second-thanks.js                   DRY RUN: prints what it finds, writes nothing
//   node scripts/ops/fix73-second-thanks.js --org <id>        the same, for one organization
//   node scripts/ops/fix73-second-thanks.js --apply           sets the found drafts aside (Skipped, with the reason), through
//                                                             prodGuard.writerDbUrl (a remote database also needs
//                                                             --i-know-this-is-prod). Jonathan runs it.
//
// It finds:
//   1. SECOND DRAFTS: a waiting thank-you for a gift that a draft on a look-alike record already thanks for
//      (shared/numbers/sameThanks.js HELD). Since FIX-73 no list or count shows one, so --apply is only tidying: the row
//      is set aside for good, where today merging the records, or "They are different people", brings it back.
//   2. DRAFTS TO SOMEONE MARKED DO NOT CONTACT. The same: hidden already; --apply sets them aside.
//   3. THANK-YOU STEPS OF SOMEONE MARKED DO NOT CONTACT before the mark closed them. --apply closes them, as the mark
//      does now (server/donors/doNotContact.js); taking the mark off opens them again.
//   4. SOFT CREDITS THAT LANDED AS MONEY: an import of one gift whose file says it is a soft credit. Steward kept no copy
//      of the file's soft credit column, so this is a guess from the file's name and it is ONLY LISTED: undo that import
//      in Import history if it is one.
// Never runs at deploy. It prints ids, never a person's name.
"use strict";

const apply = process.argv.includes("--apply");
const org = process.argv.includes("--org") ? process.argv[process.argv.indexOf("--org") + 1] : null;
if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();

async function find(query, orgId = null) {
  const T = require("../../shared/numbers/thankBacklog");
  const { HELD } = require("../../shared/numbers/sameThanks");
  const orgs = orgId ? [{ id: orgId }]
    : await query(`SELECT DISTINCT org_id AS id FROM thank_you_drafts WHERE sent_at IS NULL AND skipped_at IS NULL ORDER BY 1`);
  const drafts = [];
  for (const o of orgs) {
    drafts.push(...await query(
      `SELECT td.id, td.org_id, td.donor_id, td.gift_id, (d.do_not_contact IS TRUE) AS dnc
         FROM thank_you_drafts td ${T.OF_DRAFT("td", "g", "d")}
        WHERE td.org_id = ? AND td.sent_at IS NULL AND td.skipped_at IS NULL
          AND (d.do_not_contact IS TRUE OR ${HELD("td", "g", "d")}) ORDER BY td.created_at, td.id`, [o.id]));
  }
  const credits = await query(
    `SELECT g.org_id, g.id AS gift_id, i.id AS import_id, ROUND(g.amount * 100)::bigint AS cents, g.date
       FROM imports i JOIN gifts g ON g.import_id = i.id AND g.org_id = i.org_id
      WHERE i.gifts_created = 1 AND COALESCE(i.source_filename, i.name) ~* 'soft[ _-]*credit' ${orgId ? "AND i.org_id = ?" : ""}
      ORDER BY g.org_id, g.id`, orgId ? [orgId] : []);
  const steps = await query(
    `SELECT t.id, t.org_id, t.donor_id, t.opening_gift_id AS gift_id FROM threads t JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
      WHERE d.do_not_contact IS TRUE AND d.deleted_at IS NULL AND ${require("../../server/donors/doNotContact").GIFT_THANK_STEP("t")} ${orgId ? "AND t.org_id = ?" : ""}
      ORDER BY t.org_id, t.id`, [require("../../server/shared/thankYouOnce").THANK_TYPES, ...(orgId ? [orgId] : [])]);
  return { drafts, credits, steps };
}

async function main() {
  const { query, run } = require("../../db");
  const { drafts, credits, steps } = await find(query, org);
  const dnc = drafts.filter(d => d.dnc).length, second = drafts.length - dnc;
  console.log(`[fix73-second-thanks] ${apply ? "APPLY" : "DRY RUN"} · ${second} second draft(s), ${dnc} draft(s) to someone marked do not contact, ${steps.length} open thank-you step(s) of theirs, ${credits.length} possible soft credit(s) that landed as money`);
  for (const d of drafts) console.log(`  ${d.org_id}  draft ${d.id}  gift ${d.gift_id}  person ${d.donor_id}  ${d.dnc ? "do not contact" : "a copy on a look-alike record"}`);
  for (const t of steps) console.log(`  ${t.org_id}  step ${t.id}  gift ${t.gift_id}  person ${t.donor_id}  do not contact`);
  for (const c of credits) console.log(`  ${c.org_id}  gift ${c.gift_id}  $${(Number(c.cents) / 100).toFixed(2)} on ${c.date}  import ${c.import_id}  look at it, then undo that import`);
  if (!apply) { console.log("  Nothing written. Run with --apply to set the drafts aside and close the steps."); return; }
  let n = 0;
  for (const d of drafts) {
    const r = await run(`UPDATE thank_you_drafts SET skipped_at=NOW(), skipped_by='system:fix73-second-thanks', skipped_by_name='Steward', retired_reason=?
                          WHERE id=? AND org_id=? AND sent_at IS NULL AND skipped_at IS NULL`, [d.dnc ? "do_not_contact" : "second_copy", d.id, d.org_id]);
    n += Number(r.changes) || 0;
  }
  const DNC = require("../../server/donors/doNotContact"); let closed = 0;
  for (const t of steps) closed += (await DNC.onMark({ run }, { orgId: t.org_id, donorId: t.donor_id, on: true, who: { name: "Steward" } })).steps;
  console.log(`  Set ${n} draft(s) aside and closed ${closed} step(s). No gift was changed.`);
}

if (require.main === module) main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
module.exports = { find };
