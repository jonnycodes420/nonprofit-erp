// shared/numbers/sameThanks.js · FIX-73 item 1. ONE GIFT, ONE THANK-YOU, EVEN WHEN THE PERSON IS ON FILE TWICE.
//
// The fleet (19 to 20 Dec): three records of one person, each with the same $100 gift, put three drafts in the queue:
// "Sending all three thanks $340 for $140 of gifts. No draft, queue row, or profile warns." A draft is keyed to the gifts
// it covers. Two records LOOK LIKE the same person when the name and the email are the same (no email on either counts as
// the same), nothing else on them says otherwise (two different phones or addresses), and nobody has pressed "Not a
// duplicate" on the pair (Data health). A gift of the same amount on the same day on such a record is a COPY, and a draft
// whose every gift is a copy of one that another draft thanks for (or thanked for) is HELD: it is not in any list, so it
// can't be sent beside the other. Nothing is written: merging the records, or saying they are two people, settles it.
"use strict";

const same = (a, b, col) => `LOWER(TRIM(COALESCE(${b}.${col}, ''))) = LOWER(TRIM(COALESCE(${a}.${col}, '')))`;
const noClash = (a, b, col) => `(COALESCE(TRIM(${a}.${col}), '') = '' OR COALESCE(TRIM(${b}.${col}), '') = '' OR ${same(a, b, col)})`;
// SQL: donor rows `a` and `b` look like one person. (COLLATE "C": server/dataHealth/dataHealth.js pairKey sorts by code unit.)
const LOOKALIKE = (a, b) => `(${b}.org_id = ${a}.org_id AND ${b}.id <> ${a}.id AND ${b}.deleted_at IS NULL AND ${b}.erased_at IS NULL
    AND COALESCE(${a}.kind, 'person') <> 'anonymous' AND COALESCE(${b}.kind, 'person') <> 'anonymous'
    AND TRIM(COALESCE(${a}.name, '')) <> '' AND ${same(a, b, "name")} AND ${same(a, b, "email")} AND ${noClash(a, b, "phone")} AND ${noClash(a, b, "address")}
    AND NOT EXISTS (SELECT 1 FROM data_health_dismissals nd WHERE nd.org_id = ${a}.org_id AND nd.kind = 'pair'
                     AND nd.key = LEAST(${a}.id COLLATE "C", ${b}.id COLLATE "C") || '|' || GREATEST(${a}.id COLLATE "C", ${b}.id COLLATE "C")))`;

const ALSO = t => `COALESCE(${t}.also_gift_ids, ARRAY[]::text[])`;
const OF = (t, g) => `unnest(${t}.gift_id || ${ALSO(t)}) AS ${g}_one(id) JOIN gifts ${g} ON ${g}.id = ${g}_one.id AND ${g}.org_id = ${t}.org_id`;
const DONE = t => `(${t}.sent_at IS NOT NULL OR ${t}.retired_reason IS NOT DISTINCT FROM 'thanked_elsewhere')`;

// SQL: draft `t` (its gift read as `g`, its person `d`, as thankBacklog.js OF_DRAFT joins them) is held: draft `ht`, on a
// record that looks like the same person, covers a copy of every gift it thanks for. One draft of the set always stays:
// the one already sent, else the one that thanks for the most gifts, else the oldest.
const HELD = (t = "td", g = "g", d = "d") => `EXISTS (
  SELECT 1 FROM gifts hg JOIN donors hd ON hd.id = hg.donor_id AND hd.org_id = hg.org_id
    JOIN thank_you_drafts ht ON ht.org_id = hg.org_id AND ht.donor_id = hd.id AND (ht.gift_id = hg.id OR hg.id = ANY(${ALSO("ht")}))
   WHERE hg.org_id = ${g}.org_id AND hg.date = ${g}.date AND hg.amount = ${g}.amount AND hg.donor_id <> ${g}.donor_id
     AND ${LOOKALIKE(d, "hd")} AND hd.deceased IS NOT TRUE AND hd.do_not_contact IS NOT TRUE
     AND (${DONE("ht")} OR ht.skipped_at IS NULL)
     AND (${DONE("ht")}::int, CARDINALITY(${ALSO("ht")}), ${t}.created_at, ${t}.id) > (0, CARDINALITY(${ALSO(t)}), ht.created_at, ht.id)
     AND (CARDINALITY(${ALSO(t)}) = 0 OR NOT EXISTS (
           SELECT 1 FROM ${OF(t, "mg")}
            WHERE (SELECT COUNT(*) FROM ${OF(t, "m2")} WHERE m2.date = mg.date AND m2.amount = mg.amount)
                > (SELECT COUNT(*) FROM ${OF("ht", "h2")} WHERE h2.date = mg.date AND h2.amount = mg.amount))))`;

// The other records that look like each of these people: Map donorId -> { ids, name, email, gifts } (`gifts`: the amounts on
// those records that are copies of this person's own).
async function lookalikes(query, orgId, donorIds) {
  const ids = [...new Set((donorIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await query(
    `SELECT a.id, a.name, NULLIF(TRIM(a.email), '') AS email, ARRAY_AGG(b.id ORDER BY b.created_at, b.id) AS others
       FROM donors a JOIN donors b ON ${LOOKALIKE("a", "b")}
      WHERE a.org_id = ? AND a.id = ANY(?::text[]) GROUP BY a.id, a.name, a.email`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, { ids: r.others, name: r.name, email: r.email || null, sentence: sentence(r.others.length, r.name, !!r.email) }]));
}
const N = ["", "Another", "Two other", "Three other", "Four other", "Five other"];
function sentence(n, name, hasEmail) {
  const why = hasEmail ? "the same name and email" : "the same name, and no email on any of them";
  return `${N[n] || n.toLocaleString("en-US") + " other"} ${n === 1 ? "record looks" : "records look"} like ${name}: ${why}. `
    + "If they are one person, merge them first. Until then a gift that is on both records gets one thank-you, not two.";
}

module.exports = { LOOKALIKE, HELD, lookalikes, sentence };
