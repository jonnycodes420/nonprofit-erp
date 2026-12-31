// server/dataHealth/coupleSplit.js · FIX-179. A COUPLE'S RECORD BECOMES TWO PEOPLE, AND BOTH KEEP EVERY NO.
//
// Data health's "Couples written as one name", Fix: the record becomes the first person, and the second is made beside them at
// the same address, in one household (IMPORT-5, FIX-59). The second person used to be added from a typed list of columns with
// no mark in it, so a couple marked do not mail had one of the two back on the mailing list.
//
//   the second person gets      every no the couple had (mergeMarks.js NOS, the one list, so a mark added later comes too), with who
//                               said Never and when; the address, and what is true of it; whether it is sample data
//   and never gets, on purpose  what is one person's: email, phone, a bounce or a wrong number on them, gifts, notes, tags, groups,
//                               owner, board, planned giving, pipeline. "Always send" is one person's own choice too
//   deceased                    not split: nobody can say which of the two died (coupleRows, routes/dataHealth.js)
//
// The marks go in with the INSERT, never an UPDATE after it: a mark set on somebody just added reads as a person's own change
// (server/db/changes/2026-12-28-fix104.js).
"use strict";
const { queryTx, runTx } = require("../../db");
const { newId } = require("../shared/newId");
const { NOS } = require("./mergeMarks");
const { pressedSince } = require("../core/unsubscribed");

const HOME = ["address", "address2", "city", "state", "zip", "country", "county", "address_unmailable_reason", "address_unmailable_at"];
const SAID_NEVER = ["auto_email_by", "auto_email_by_name", "auto_email_at"];
const pick = (d, cols) => Object.fromEntries(cols.map(c => [c, d[c] ?? null]));

// What the second person is given of the couple's record `d`, besides their name and household.
async function given(client, orgId, d) {
  const out = { ...pick(d, HOME), kind: d.kind || null, stage: d.stage || null, status: d.status || "active", person_types: JSON.stringify(d.person_types || []) };
  for (const c of [...Object.keys(NOS), "address_unmailable", "is_sample"]) out[c] = d[c] === true;
  if (out.auto_email_never) Object.assign(out, pick(d, SAID_NEVER));
  // Before FIX-146 the link stopped the address and marked nobody. Nobody can say which of the two pressed it.
  if (!out.do_not_email) out.do_not_email = await pressedSince((s, a) => queryTx(client, s, a), orgId, [d.id], new Date(0));
  return out;
}

// Inside the save: her click, each record held and read here, so a second click at the same moment finds it done and a mark
// being saved is waited for. `couplesIn(people)` answers which of them are couples as they are now.
async function split(client, { orgId, ids, me, batchId, couplesIn }) {
  const people = await queryTx(client, "SELECT * FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL AND erased_at IS NULL ORDER BY id FOR UPDATE", [orgId, ids]);
  const props = new Map((await couplesIn(people)).map(r => [r.donorId, r])), touched = [];
  let applied = 0;
  for (const d of people) {
    const p = props.get(d.id);
    if (!p) continue;
    // FIX-59: a record already in a household keeps it, and the second person is made only when that household doesn't already
    // hold them. One it holds is left as they are: the split takes nothing from their own record.
    let hh = d.household_id || null, madeHh = null, other = null;
    const twin = hh ? (await queryTx(client, "SELECT id FROM donors WHERE org_id=? AND household_id=? AND id<>? AND deleted_at IS NULL AND lower(name)=lower(?) LIMIT 1", [orgId, hh, d.id, p.people[1]]))[0] : null;
    if (!hh) {
      hh = madeHh = newId("hh");
      await runTx(client, "INSERT INTO households (id, org_id, name, primary_donor_id, created_by, created_by_name) VALUES (?,?,?,?,?,?)", [hh, orgId, p.after.slice(0, 200), d.id, me.id, me.name]);
    }
    if (!twin) {
      other = newId("d");
      const row = { id: other, org_id: orgId, name: p.people[1], spouse_name: p.people[0], household_id: hh, ...await given(client, orgId, d), created_by: me.id, created_by_name: me.name }, cols = Object.keys(row);
      await runTx(client, `INSERT INTO donors (${cols.join(", ")}) VALUES (${cols.map(c => (c === "person_types" ? "?::jsonb" : "?")).join(",")})`, Object.values(row));
    }
    await runTx(client, "UPDATE donors SET name=?, spouse_name=?, household_id=?, updated_at=NOW() WHERE id=? AND org_id=?", [p.people[0], p.people[1], hh, d.id, orgId]);
    await runTx(client, `INSERT INTO name_fixes (id, org_id, batch_id, kind, donor_id, before_name, before_spouse_name, before_household_id, after_name, created_donor_id, created_household_id, created_by, created_by_name)
                         VALUES (?,?,?,'comma_couple',?,?,?,?,?,?,?,?,?)`,
      [newId("nf"), orgId, batchId, d.id, d.name, d.spouse_name || null, d.household_id || null, p.people[0], other, madeHh, me.id, me.name]);
    if (other) await require("../core/ownNo").keep((s, a) => queryTx(client, s, a), orgId, [other]);   // FIX-123: what the couple said is theirs too, whatever the first one asks later
    touched.push(d.id, ...(other ? [other] : []));
    applied++;
  }
  return { applied, touched };
}

module.exports = { split };
