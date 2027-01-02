// server/dataHealth/mergedMeanwhile.js · FIX-251, part 2. A GIFT OR A PLEDGE SAVED IN THE INSTANT OF A MERGE IS THE KEPT PERSON'S.
//
// middleware/mergedGuard.js looks before a route starts. A merge that ends after that look, and before the save, was missed: the row went on
// the record nobody can see. So the save itself asks. A merge holds both people FOR UPDATE from its first step (mergeFromTrash.js lockPair).
// The save holds its person FOR KEY SHARE, as its foreign key does anyway, so one waits for the other, and Postgres then reads
// the person again as the merge left them:
//   personHere(...)  recordGift's: a piece of the gift's own statement (`who`), one row while the person is on file. Nothing is saved without
//                    it, and an ordinary gift costs no statement more.
//   whoNow(...)      only when it wasn't: who they are now. The row it will save joins the merge's list, so undoing that takes it back too.
//   holdForPledges   writePledges', inside its transaction: one read for all of them.
// A person in the Trash, not merged, is saved on as they always were here: the routes refuse that, and money that arrives by itself must land.
"use strict";
const { query, run } = require("../../db");
const { keptPeople } = require("../donors/manyGifts"), { join } = require("./mergeGiftRows");
const ASKS = 5;

// `typedFor`: the person it was typed for, when that is another by now. They must still be away as it is saved, or the merge was undone.
// `n`: the last placeholder the statement already uses.
function personHere({ orgId, donorId, typedFor = null, asFiled = false }, n) {
  if (asFiled) return { sql: "who AS (SELECT 1 AS here)", params: [] };
  return { sql: `held AS (SELECT id, deleted_at FROM donors WHERE org_id = $${n + 1} AND id = ANY($${n + 2}::text[]) ORDER BY id FOR KEY SHARE),
          who AS (SELECT 1 AS here FROM held HAVING COUNT(*) FILTER (WHERE id = $${n + 3} AND deleted_at IS NULL) = 1 AND COUNT(*) FILTER (WHERE id <> $${n + 3} AND deleted_at IS NULL) = 0)`,
    params: [orgId, typedFor ? [donorId, typedFor] : [donorId], donorId] };
}

// The gift's row as one value. Half an emoji, left by a text that was cut at its length, is the replacement mark, as it always was when each
// value went in by itself: Postgres refuses it inside JSON, and the gift or the refund would not be saved.
const rowOf = (cols, vals) => JSON.stringify(Object.fromEntries(cols.map((c, i) => [c, typeof vals[i] === "string" ? vals[i].toWellFormed() : vals[i]])));

// For what a caller still writes about the gift: whose it is now, when that isn't who it was saved for. null: nothing changed.
async function nowOn(orgId, donorId, saved) {
  if (!saved || !saved.donorId || saved.donorId === donorId) return null;
  return (await query("SELECT id, name, email, stage, gift_count FROM donors WHERE id = ? AND org_id = ?", [saved.donorId, orgId]))[0] || null;
}

// -> what recordGift is asked again with.
const whoNow = (orgId, o, rowId) => require("../core/signals").together(async () => {
  const from = o.typedFor || o.donorId, to = (await keptPeople(query, orgId, [from])).get(from);
  const [d] = await query("SELECT d.deleted_at, d.name, w.name AS was FROM donors d LEFT JOIN donors w ON w.id = ? AND w.org_id = d.org_id WHERE d.id = ? AND d.org_id = ?", [from, to, orgId]);
  const asks = (o.asks || 0) + 1, asFiled = !d || !!d.deleted_at || asks > ASKS;
  if (to === from) return { donorId: from, typedFor: null, savedFor: null, asFiled, asks };
  await join(query, run, orgId, from, "gifts", rowId);
  // a credit to the one who was kept would be a credit on their own gift, which the merge sets aside too
  const extras = o.extras && Array.isArray(o.extras.softCredits) ? { ...o.extras, softCredits: o.extras.softCredits.filter(c => c.donorId !== to) } : o.extras;
  return { donorId: to, typedFor: from, savedFor: d ? { from, to, was: d.was, name: d.name } : null, asFiled, asks, extras };
});

// `prepared`: [{ it, id, ... }]. -> the same list, each pledge with the person it is for now (`it.donorId`), and `savedFor` when that changed.
// `it.typedFor`: who it was typed for, when the request followed a merge. Is that one back on file, the merge was undone and it is theirs.
async function holdForPledges(prepared) {
  const out = prepared.map(p => ({ ...p }));
  for (const orgId of new Set(out.map(p => p.it.orgId))) {
    const mine = out.filter(p => p.it.orgId === orgId), ids = [...new Set(mine.flatMap(p => [p.it.donorId, p.it.typedFor]).filter(Boolean))];
    const held = new Map((await query("SELECT id, name, deleted_at FROM donors WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR KEY SHARE", [orgId, ids])).map(d => [d.id, d]));
    const gone = [...held.values()].filter(d => d.deleted_at).map(d => d.id), now = gone.length ? await keptPeople(query, orgId, gone) : new Map();
    for (const p of mine) {
      const typed = p.it.typedFor && held.get(p.it.typedFor);
      if (typed && !typed.deleted_at) { p.it = { ...p.it, donorId: typed.id }; continue; }
      const from = p.it.donorId, to = now.get(from);
      if (!to || to === from) continue;
      await join(query, run, orgId, from, "pledges", p.id);
      const [d] = await query("SELECT name FROM donors WHERE org_id = ? AND id = ?", [orgId, to]);
      p.it = { ...p.it, donorId: to };
      p.savedFor = { from, to, was: held.get(from).name, name: d ? d.name : null };
    }
  }
  return out;
}

module.exports = { personHere, rowOf, nowOn, whoNow, holdForPledges };
