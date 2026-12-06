// server/donors/restoreWords.js · IMPORT-14 item 2. RESTORE SAYS WHAT COMES BACK.
//
// Round 2: "Restoring Donor 0003 announced 'back, with their gifts, notes and
// links' ... The person returned with $0 and 0 gifts. All 25 gifts are gone."
// An import's Undo removes the import's gifts (an undo is as if the file never
// came) and sends the people it created to the trash; their gifts were never in
// the trash to come back. The copy was written for a person deleted by hand,
// whose gifts stay on them in the trash.
//
// Now:
//   · stampRemoved: when an Undo trashes the people its file created, each trash
//     row keeps what the undo took from them (__giftsRemoved: count, cents, the
//     day), read before the gifts go;
//   · comesBack(rows): per person in the trash, the one sentence of what Restore
//     gives back, counted: "Donor 0003 and 25 gifts, $412.50", or "Donor 0003.
//     Their 25 gifts were removed when you undid the import on Nov 27; import the
//     file again to bring them back." The Trash list, the restore confirm and the
//     restore's own answer read it, so they cannot disagree.
// Money is MONEY_CENTS (shared/numbers/money.js), never a second sum.
"use strict";
const { MONEY_CENTS } = require("../../shared/numbers/money");

const usd = c => "$" + (Number(c || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;
const dayOf = (iso, tz) => { try { return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz || "UTC" }); } catch { return ""; } };

// Before an undo removes its gifts: what each person holds from this import.
async function removedByPerson(query, orgId, importId) {
  const rows = await query(`SELECT g.donor_id, COUNT(*) FILTER (WHERE ${require("../../shared/numbers/money").MONEY("g")})::int AS n, ${MONEY_CENTS("g")} AS cents
                              FROM gifts g WHERE g.org_id=? AND g.import_id=? AND g.donor_id IS NOT NULL GROUP BY g.donor_id`, [orgId, importId]);
  return Object.fromEntries(rows.map(r => [r.donor_id, { n: Number(r.n), cents: Number(r.cents) }]));
}

// After trashCreated: each trash row of this undo keeps what was removed from them.
async function stampRemoved(db, orgId, importId, byPerson, ids) {
  const list = (ids || []).filter(id => byPerson && byPerson[id] && byPerson[id].n > 0);
  if (!list.length) return 0;
  const json = list.map(id => JSON.stringify({ __giftsRemoved: { ...byPerson[id], importId, at: new Date().toISOString() } }));
  const r = await db.query(
    `UPDATE deleted_records r SET row_data = r.row_data || v.j::jsonb FROM unnest(?::text[], ?::text[]) AS v(id, j)
      WHERE r.org_id=? AND r.table_name='donors' AND r.record_id = v.id AND r.restored_at IS NULL AND (r.row_data ->> '__importUndo') = ?
      RETURNING r.id`, [list, json, orgId, importId]);
  return r.length;
}

// What Restore gives back, per person: [{ id, name, gifts, cents, removed, sentence }].
// rows: [{ id, name, row_data }] of people in the trash.
async function comesBack(query, orgId, rows, tz) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const held = new Map((await query(`SELECT g.donor_id, COUNT(*) FILTER (WHERE ${require("../../shared/numbers/money").MONEY("g")})::int AS n, ${MONEY_CENTS("g")} AS cents
                                       FROM gifts g WHERE g.org_id=? AND g.donor_id = ANY(?) GROUP BY g.donor_id`, [orgId, ids])).map(r => [r.donor_id, r]));
  // HONEST-8 item 5: a person's recurring plans (card and offline) go to the Trash with them and come back on Restore.
  const plans = new Map((await query(`SELECT donor_id, COUNT(*)::int AS n FROM (
        SELECT donor_id FROM recurring_subscriptions WHERE org_id=? AND donor_id = ANY(?)
        UNION ALL SELECT donor_id FROM offline_recurring_plans WHERE org_id=? AND donor_id = ANY(?)) p GROUP BY donor_id`, [orgId, ids, orgId, ids])).map(r => [r.donor_id, Number(r.n)]));
  const imps = [...new Set(rows.map(r => dataOf(r).__importUndo).filter(Boolean))];
  const files = new Map(imps.length ? (await query(`SELECT id, COALESCE(NULLIF(source_filename,''), name) AS f, reversed_at AS undone_at FROM imports WHERE org_id=? AND id = ANY(?)`, [orgId, imps])).map(x => [x.id, x]) : []);
  return rows.map(r => {
    const d = dataOf(r), h = held.get(r.id), gifts = h ? Number(h.n) : 0, cents = h ? Number(h.cents) : 0;
    const rem = d.__giftsRemoved || null;
    const imp = d.__importUndo ? files.get(d.__importUndo) : null;
    const when = dayOf((rem && rem.at) || (imp && imp.undone_at) || r.deleted_at, tz);
    const pl = plans.get(r.id) || 0, planWords = pl ? `${n(pl, "recurring plan", "recurring plans")}` : "";
    const what = gifts ? `${r.name} and ${n(gifts, "gift", "gifts")}, ${usd(cents)}${pl ? `, with ${planWords}` : ""}` : pl ? `${r.name}, with ${planWords}` : r.name;
    const tail = rem && rem.n ? `Their ${n(rem.n, "gift", "gifts")} (${usd(rem.cents)}) ${rem.n === 1 ? "was" : "were"} removed when you undid the import${when ? ` on ${when}` : ""}; import the file again to bring them back.`
      : d.__importUndo && d.__created ? `Their gifts from ${imp && imp.f ? imp.f : "that file"} were removed when you undid the import${when ? ` on ${when}` : ""}; import the file again to bring them back.`
      : "";
    return { id: r.id, name: r.name, gifts, cents, plans: pl, removed: rem, lost: !!tail, what, tail,
      sentence: tail ? `${what}. ${tail}` : gifts ? what : pl ? `${r.name}, with no gifts and ${planWords}` : `${r.name}, with no gifts` };
  });
}
function dataOf(r) { const x = r.row_data; if (!x) return {}; if (typeof x === "string") { try { return JSON.parse(x); } catch { return {}; } } return x; }

// The restore's one sentence: before (the confirm) and after (what came back).
function restoreSentence(list, { done = false } = {}) {
  if (!list.length) return done ? "Nobody was restored: they are no longer in the trash." : "Nobody to restore.";
  if (list.length === 1) {
    const x = list[0];
    const plansBack = x.plans ? `${x.gifts ? " and" : ", with"} ${n(x.plans, "recurring plan", "recurring plans")}` : "";   // HONEST-8 item 5
    const head = done ? (x.gifts ? `${x.name} is back, with ${n(x.gifts, "gift", "gifts")}, ${usd(x.cents)}${plansBack}.` : `${x.name} is back${plansBack}.`) : `Restore brings back ${x.what}.`;
    return x.tail ? `${head} ${x.tail}` : head;
  }
  const gifts = list.reduce((a, x) => a + x.gifts, 0), cents = list.reduce((a, x) => a + x.cents, 0);
  const lost = list.filter(x => x.lost), lostGifts = lost.reduce((a, x) => a + ((x.removed && x.removed.n) || 0), 0);
  const plans = list.reduce((a, x) => a + (x.plans || 0), 0);   // HONEST-8 item 5
  const head = `${n(list.length, "person", "people")}${gifts ? ` and ${n(gifts, "gift", "gifts")}, ${usd(cents)}` : ", with no gifts"}${plans ? `, and ${n(plans, "recurring plan", "recurring plans")}` : ""}`;
  const tail = lost.length ? ` ${lost.length === 1 ? "1 of them was" : `${lost.length.toLocaleString("en-US")} of them were`} made by an import you undid${lostGifts ? `, and ${n(lostGifts, "gift", "gifts")} went with that undo` : ""}; import the file again to bring those back.` : "";
  return (done ? `${head} ${list.length === 1 ? "is" : "are"} back.` : `Restore brings back ${head}.`) + tail;
}

module.exports = { removedByPerson, stampRemoved, comesBack, restoreSentence };
