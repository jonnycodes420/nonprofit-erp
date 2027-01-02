// server/shared/followMerges.js · FIX-209. WHAT A MERGED CAMPAIGN IS NOW.
//
// (A fund is server/core/splitFunds.js throughMerges: a gift can be split between funds, so an id is not enough.)
// A merge moves the rows that name a campaign when it is pressed. A row put back later (an Undo) still names the
// one merged away, and nothing would ever move it. Two steps, both inside the caller's transaction:
//   follow(...)  the one kept, for each id, following merges that still stand (not undone), one after another. Any other id
//                comes back as it was: one that was retired and not merged is left alone, since there is no other to guess.
//   join(...)    the rows just put back join the merge's own list, so undoing the merge takes them back with the rest.
"use strict";
const CAMPAIGN = { merges: "campaign_merges", kept: "keep_id", things: "campaigns", doc: "detail" };

// Map id -> { to, merge }: the last standing merge that took each one away. Always inside one organization.
async function standing(query, orgId, K) {
  const rows = await query(`SELECT m.id AS merge, m.${K.kept} AS "to", t.id AS "from" FROM ${K.merges} m
                              JOIN ${K.things} t ON t.org_id = m.org_id AND t.retired_at IS NOT NULL AND m.merged_ids @> to_jsonb(t.id)
                             WHERE m.org_id = ? AND m.undone_at IS NULL ORDER BY m.created_at`, [orgId]);
  return new Map(rows.map(r => [r.from, r]));
}
// The merges between `id` and the one kept, in order.
function hops(next, id) {
  const out = [], seen = new Set();
  for (let at = id; next.has(at) && !seen.has(at); at = next.get(at).to) { seen.add(at); out.push(next.get(at)); }
  return out;
}

async function follow(query, orgId, K, ids) {
  const out = new Map((ids || []).filter(Boolean).map(i => [String(i), String(i)]));
  if (!out.size) return out;
  const next = await standing(query, orgId, K);
  for (const id of out.keys()) { const h = hops(next, id); if (h.length) out.set(id, h[h.length - 1].to); }
  return out;
}

// `pairs`: [[row id, the campaign it named]] in `table`.
async function join(query, run, orgId, K, table, pairs) {
  const named = pairs.filter(p => p[1]);
  if (!named.length) return;
  const next = await standing(query, orgId, K), add = new Map();
  for (const [key, was] of named) for (const h of hops(next, was)) {
    if (!add.has(h.merge)) add.set(h.merge, []);
    add.get(h.merge).push([h.from, key]);
  }
  for (const [merge, list] of [...add].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [m] = await query(`SELECT ${K.doc} AS doc FROM ${K.merges} WHERE id = ? AND org_id = ? AND undone_at IS NULL FOR UPDATE`, [merge, orgId]);
    if (!m) continue;
    const split = m.doc.split || (m.doc.split = {}), t = split[table] || (split[table] = {});
    const by = new Map();   // each list read once, however many rows join it: a merge of 30,000 gifts was read again for every one
    for (const [from, key] of list) (by.get(from) || by.set(from, new Set(t[from] || [])).get(from)).add(key);
    for (const [from, keys] of by) t[from] = [...keys];
    await run(`UPDATE ${K.merges} SET ${K.doc} = ?::jsonb WHERE id = ? AND org_id = ?`, [JSON.stringify(m.doc), merge, orgId]);
  }
}
// FIX-323: the campaign a Stripe charge names, as it is now: this organization's own, or the one it was merged into. Null when
// there is none. One that was retired and not merged still stands: the money was given for it.
async function campaignNow(query, orgId, id, K = CAMPAIGN) {
  if (!id) return null;
  const at = (await follow(query, orgId, K, [id])).get(String(id));
  const [c] = await query(`SELECT id FROM ${K.things} WHERE id = ? AND org_id = ?`, [at, orgId]);
  return c ? c.id : null;
}
module.exports = { CAMPAIGN, follow, join, campaignNow };
