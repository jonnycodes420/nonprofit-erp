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
// FIX-75 item 1: a "Not a duplicate" answer covers the question it was asked. Two records that each hold the same gift (the
// same amount, day and method, neither a refund) are asked again unless that answer was given WITH the gift in front of her:
// the dismiss route then writes a `pair_gift` answer too (routes/dataHealth.js). Staging's F8 records were answered "not a
// duplicate" by an automated check on 20 Dec at 16:53 UTC (undismiss then dismiss, three pairs inside a second), which
// dropped them from Data health and released all three thank-you drafts ($340 thanked for $140).
const PAIR_KEY = (a, b) => `LEAST(${a}.id COLLATE "C", ${b}.id COLLATE "C") || '|' || GREATEST(${a}.id COLLATE "C", ${b}.id COLLATE "C")`;
const ANSWERED = (a, b, kind) => `EXISTS (SELECT 1 FROM data_health_dismissals nd WHERE nd.org_id = ${a}.org_id AND nd.kind = '${kind}' AND nd.key = ${PAIR_KEY(a, b)})`;
const SAME_GIFT_ON_BOTH = (a, b) => `EXISTS (SELECT 1 FROM gifts sga JOIN gifts sgb ON sgb.org_id = sga.org_id AND sgb.donor_id = ${b}.id AND sgb.amount = sga.amount
    AND LEFT(sgb.date, 10) = LEFT(sga.date, 10) AND COALESCE(sgb.payment_method, '') = COALESCE(sga.payment_method, '') AND sgb.refund_of IS NULL
   WHERE sga.org_id = ${a}.org_id AND sga.donor_id = ${a}.id AND sga.refund_of IS NULL AND ${require("./money").KEPT("sga")})`;
// FIX-75 item 1: records of one name that each hold the same gift (amount, day, method) are a likely duplicate (Data health,
// routes/dataHealth.js), and a "Not a duplicate" given before the gift was in front of her does not hide them.
// pair key -> { cents, date, method }.
async function sameGiftPairs(query, orgId) {
  // Names held by more than one record first, then their gifts matched by equality (hash joins): a pair-by-pair join on
  // the name ran for most of an hour on a 15,000-gift import (CI, FIX-75).
  const rows = await query(
    `WITH named AS (SELECT id, LOWER(TRIM(name)) AS n FROM donors
                     WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND TRIM(COALESCE(name, '')) <> ''
                       AND COALESCE(kind, 'person') <> 'anonymous'),
          shared AS (SELECT n FROM named GROUP BY n HAVING COUNT(*) BETWEEN 2 AND 10),   -- a name on more than 10 records is no one person
          held AS (SELECT p.n, p.id AS did, ROUND(g.amount * 100)::int AS cents, LEFT(g.date, 10) AS d, COALESCE(g.payment_method, '') AS m
                     FROM named p JOIN shared USING (n)
                     JOIN gifts g ON g.org_id = ? AND g.donor_id = p.id AND g.refund_of IS NULL AND ${require("./money").KEPT("g")})
     SELECT DISTINCT ON (k) k, cents, date, method FROM (
       SELECT LEAST(a.did COLLATE "C", b.did COLLATE "C") || '|' || GREATEST(a.did COLLATE "C", b.did COLLATE "C") AS k,
              a.cents, a.d AS date, NULLIF(TRIM(a.m), '') AS method
         FROM held a JOIN held b ON b.n = a.n AND b.cents = a.cents AND b.d = a.d AND b.m = a.m AND b.did <> a.did) x
      ORDER BY k, date DESC`, [orgId, orgId]);
  return new Map(rows.map(r => [r.k, { cents: r.cents, date: r.date, method: r.method }]));
}
// SQL: donor rows `a` and `b` look like one person. (COLLATE "C": server/dataHealth/dataHealth.js pairKey sorts by code unit.)
const LOOKALIKE = (a, b) => `(${b}.org_id = ${a}.org_id AND ${b}.id <> ${a}.id AND ${b}.deleted_at IS NULL AND ${b}.erased_at IS NULL
    AND COALESCE(${a}.kind, 'person') <> 'anonymous' AND COALESCE(${b}.kind, 'person') <> 'anonymous'
    AND TRIM(COALESCE(${a}.name, '')) <> '' AND ${same(a, b, "name")} AND ${same(a, b, "email")} AND ${noClash(a, b, "phone")} AND ${noClash(a, b, "address")}
    AND NOT ${ANSWERED(a, b, "pair_gift")}
    AND (NOT ${ANSWERED(a, b, "pair")} OR ${SAME_GIFT_ON_BOTH(a, b)}))`;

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
  return new Map(rows.map(r => [r.id, { ids: r.others, name: r.name, email: r.email || null, sentence: sentence(r.others.length, r.name, !!r.email),
    // FIX-75 item 1: the line at the top of the draft, Merge first: "This may be the same person as F8 Duplicate Person (2). Merge first?"
    question: question(r.name, r.others.length) }]));
}
// The records named so they can be told apart: the same name gets its place, (2), (3), after this one.
function question(name, n) {
  const others = Array.from({ length: n }, (_, k) => `${name} (${k + 2})`);
  const list = others.length > 1 ? `${others.slice(0, -1).join(", ")} and ${others[others.length - 1]}` : others[0];
  return `This may be the same person as ${list}. Merge first?`;
}
const N = ["", "Another", "Two other", "Three other", "Four other", "Five other"];
function sentence(n, name, hasEmail) {
  const why = hasEmail ? "the same name and email" : "the same name, and no email on any of them";
  return `${N[n] || n.toLocaleString("en-US") + " other"} ${n === 1 ? "record looks" : "records look"} like ${name}: ${why}. `
    + "If they are one person, merge them first. Until then a gift that is on both records gets one thank-you, not two.";
}

module.exports = { LOOKALIKE, HELD, lookalikes, sentence, question, SAME_GIFT_ON_BOTH, PAIR_KEY, sameGiftPairs };
