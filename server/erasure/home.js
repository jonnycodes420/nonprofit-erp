// server/erasure/home.js · FIX-241. A HOUSEHOLD IS NAMED AFTER WHOEVER STAYS.
//
// "The Vane-Okafor household" still says who left it. A household whose name holds a word of the erased person's name that nobody staying
// has is named after the one who stays, and so is the line on their timeline that says they joined it. With nobody left it is "Household".
// A last name they share stays, as it is the other person's too. Somebody staying also keeps no spouse's name that was theirs.
"use strict";
const ALSO = require("./alsoErase");
const SMALL = ["the", "and", "jr", "sr", "dr", "mr", "mrs", "ms"];
const words = n => String(n || "").toLowerCase().split(/[\s"(),.&/-]+/).filter(w => w.length > 1 && !SMALL.includes(w));
const last = n => String(n || "").trim().replace(/,?\s+(jr|sr|ii|iii|iv)\.?$/i, "").split(/\s+/).pop();

ALSO.onFamily("household", async ({ step, orgId, about, whole }) => {
  const { ids, people } = about, names = whole ? [...new Set([...about.names, ...people.map(p => p.name).filter(Boolean)])] : [];
  const homes = (await step(`SELECT h.id, h.name FROM households h WHERE h.org_id = $1 AND (h.id = ANY($2::text[]) OR h.primary_donor_id = ANY($3::text[]))`,
    [orgId, people.map(p => p.household_id).filter(Boolean), ids])).rows;
  const more = [];
  for (const h of homes) {
    const stays = (await step(`SELECT id, name, spouse_name, salutation FROM donors WHERE org_id = $1 AND household_id = $2 AND id <> ALL($3::text[]) AND erased_at IS NULL
       ORDER BY deleted_at IS NOT NULL, created_at, id`, [orgId, h.id, ids])).rows;
    const theirs = new Set(stays.flatMap(s => words(s.name))), only = new Set(names.flatMap(words).filter(w => !theirs.has(w)));
    const says = v => words(v).some(w => only.has(w));
    if (!stays.length || says(h.name)) {
      const now = stays.length ? `The ${last(stays[0].name)} household` : "Household";
      await step(`UPDATE households SET name = $3 WHERE org_id = $1 AND id = $2 AND name <> $3`, [orgId, h.id, now]);
      await step(`UPDATE interactions SET note = replace(note, $3, $4) WHERE org_id = $1 AND donor_id = ANY($2::text[]) AND strpos(note, $3) > 0`, [orgId, stays.map(s => s.id), h.name, now]);
      if (says(h.name) && /\s/.test(h.name)) more.push(h.name);
    }
    for (const s of stays) if (says(s.spouse_name) || says(s.salutation)) {
      await step(`UPDATE donors SET spouse_name = CASE WHEN $3::boolean THEN NULL ELSE spouse_name END, salutation = CASE WHEN $4::boolean THEN NULL ELSE salutation END WHERE org_id = $1 AND id = $2`,
        [orgId, s.id, says(s.spouse_name), says(s.salutation)]);
    }
  }
  if (names.length) await step(`UPDATE donors SET spouse_name = NULL WHERE org_id = $1 AND id <> ALL($2::text[]) AND lower(btrim(spouse_name)) = ANY($3::text[])`, [orgId, ids, names.map(n => n.toLowerCase())]);
  return { names: more };
});
