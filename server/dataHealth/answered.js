// server/dataHealth/answered.js · FIX-307. "NOT A DUPLICATE" IS ABOUT A PERSON, SO IT GOES WITH THEM.
//
// An answer is kept by the two records' ids (data_health_dismissals). When one of the two is merged into a third, the answer is read
// as being about the record they are in now. Read, never rewritten: undo the merge, in any order, and the first answer stands again.
// shared/numbers/sameThanks.js ANSWERED is the same rule inside a statement.
"use strict";
const { pairKey } = require("./dataHealth");
const FOLLOWED = new Set(["pair", "pair_gift", "family"]);   // the kinds whose key is two people

// { keys: the answers' own keys, now: key -> the pair it is about today, or null when both are one record now }
async function answers(query, orgId, kinds) {
  const rows = await query(`SELECT kind, key, NULL::text AS into_id FROM data_health_dismissals WHERE org_id = ? AND kind = ANY(?::text[])
    UNION ALL SELECT NULL, merged_id, kept_id FROM donor_merges WHERE org_id = ? AND undone_at IS NULL`, [orgId, kinds, orgId]);
  const into = new Map(rows.filter(r => r.kind === null).map(r => [r.key, r.into_id]));
  const at = id => { const been = new Set(); while (into.has(id) && !been.has(id)) { been.add(id); id = into.get(id); } return id; };
  const now = key => { const [a, b] = key.split("|").map(at); return a === b ? null : pairKey(a, b); };
  return { keys: [...new Set(rows.filter(r => r.kind !== null).map(r => r.key))], now };
}
// every pair answered: the answers as they were given, and as they stand after the merges in force
async function answeredPairs(query, orgId, kind) {
  const { keys, now } = await answers(query, orgId, [kind]);
  return new Set([...keys, ...keys.map(now).filter(Boolean)]);
}
// the answers that speak for a and b today, by the keys they were given with: what taking a "no" back must remove
async function answersFor(query, orgId, kinds, a, b) {
  const { keys, now } = await answers(query, orgId, kinds), asked = pairKey(a, b);
  return keys.filter(k => k === asked || now(k) === asked);
}
module.exports = { FOLLOWED, answeredPairs, answersFor };
