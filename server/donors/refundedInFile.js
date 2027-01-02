// server/donors/refundedInFile.js · FIX-272. A GIFT ALREADY IN STEWARD IS REFUNDED IN FULL BY AN IMPORTED FILE.
//
// "Record a refund" stops what the gift started (refundCore.js); a file that brought the refund stopped nothing, and the next morning
// the welcome email went. Nobody is asked about a membership it paid for, so that stays, and the timeline says so.
//
//   stop(db, orgId, giftIds, who)    in the import's transaction, before the gifts are marked → { giftId: { ...kept, lines } }, kept
//                                    with the import (summary_json.giftExtras.startsStopped)
//   goOn(client, orgId, stopped)     the import is undone: what stopped for a gift that stands again goes on, and the lines go
"use strict";
const STARTS = require("../core/giftStarts"), TERM = require("../core/renewalBack"), MANY = require("./manyGifts");
const DB = require("../../db");

async function stop(db, orgId, giftIds, who) {
  const { gifts } = await MANY.holdWithPeople(db.query, orgId, giftIds), ids = gifts.map(g => g.id), out = {};
  if (!ids.length) return out;
  const stopped = await STARTS.stop(db, orgId, ids, who), pays = new Set(await TERM.paying(db, orgId, ids));
  for (const g of gifts) {
    const kept = stopped.byGift.get(g.id), lines = [];
    if (!kept && !pays.has(g.id)) continue;
    const n = k => ((kept || {})[k] || []).length, went = [n("plans") && (n("plans") > 1 ? `${n("plans")} journeys` : "journey"), n("enrollments") && (n("enrollments") > 1 ? `${n("enrollments")} email sequences` : "email sequence")].filter(Boolean);
    const note = [went.length ? `Stopped the ${went.join(" and ")} this gift started, because an imported file says it was refunded in full.` : "", pays.has(g.id) ? await TERM.stillRuns(db, orgId, g.id) : ""].filter(Boolean).join(" ");
    const line = note && g.donor_id && await require("./timelineLine").writeTimelineLine({ on: db, orgId, donorId: g.donor_id, note, actorId: who.id, actorName: who.name, metadata: { via: "refund", removed_gift_id: g.id } });
    if (line && line.id) lines.push(line.id);
    out[g.id] = { ...(kept || {}), lines };
  }
  return out;
}

async function goOn(client, orgId, stopped) {
  const db = require("../effects/writeEffects").onClient(client, DB.queryTx, DB.runTx), ids = Object.keys(stopped || {});
  if (!ids.length) return null;
  const here = new Set((await MANY.holdWithPeople(db.query, orgId, ids)).gifts.filter(g => g.refunded_in_full !== true).map(g => g.id)), back = ids.filter(id => here.has(id));
  if (!back.length) return null;
  await db.run("DELETE FROM interactions WHERE org_id = ? AND id = ANY(?::text[])", [orgId, back.flatMap(id => stopped[id].lines || [])]);
  return STARTS.putBack(db, orgId, STARTS.together(back.map(id => stopped[id])));
}
module.exports = { stop, goOn };
