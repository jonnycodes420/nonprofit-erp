// server/donors/mergeParts.js · FIX-63 item 4. WHAT EACH PRODUCT DOES WHEN TWO RECORDS BECOME ONE.
//
// A merge is Core's (PRODUCTS-1); a receipt is Money's and a thank-you is Outreach's. Each registers its own part once, at
// boot (server/boot/steps-2.js), and the merge (server/dataHealth/mergeGifts.js) asks every part, so it names none of
// their tables. All of it runs inside the merge's own transaction (`client`).
//   about(query, orgId, giftIds)              → { giftId: { receipt } }   facts that decide which copy of a gift may go
//   sourceNames(query, orgId)                 → { sourceId: name }                 the org's giving sources, for the words
//   copyGoing(client, { orgId, gift, who, snap })   one copy of a gift is about to be taken off
//   merging(client, { orgId, keptId, mergedId })  before anything moves: settle what would refuse the merge; answers as `merged` does
//   merged(client, { orgId, keptId, since })  → { undo, words } or null            the two people are one now
//   unmerged(client, { orgId, undo })         the merge was undone: `undo` is what `merged` answered
//   goesBack(client, { orgId, keptId, mergedId, giftIds })  → ids   FIX-249, on the Undo: what was written about these gifts since goes
//                                             with them; answers with the gifts whose waiting words need a new greeting
//   stepsBack(client, { orgId, mergedId, goneIds })  FIX-249, on the Undo: a step that came back for a gift deleted since is closed
//   copiesBack(client, { orgId, keptId, mergedId, gifts, asideGifts, fix })  → Finance line ids   FIX-249, on the Undo: the copies a
//                                             product keeps of gifts that are off file (server/dataHealth/mergeGiftCopies.js); linesBack then takes those Finance lines along
//   lateSteps(client, { orgId, m })          FIX-275, on the Undo: a next step a job opened on the record that was away gives way to the one coming back
//   wordsNow(client, { orgId, keptId }), wordsBack(client, { orgId, keptId, was })   FIX-275: what somebody has written in a letter that
//                                             waits, before newer merges are taken off and made again, and after
"use strict";
const parts = new Map();
const on = (name, part) => { parts.set(name, part); };

async function about(query, orgId, giftIds) {
  const out = {};
  if (giftIds.length) for (const p of parts.values()) if (p.about) for (const [id, f] of Object.entries(await p.about(query, orgId, giftIds))) out[id] = { ...out[id], ...f };
  return out;
}
async function sourceNames(query, orgId) {
  const out = {};
  for (const p of parts.values()) if (p.sourceNames) Object.assign(out, await p.sourceNames(query, orgId));
  return out;
}
async function copyGoing(client, ctx) { for (const p of parts.values()) if (p.copyGoing) await p.copyGoing(client, ctx); }
const each = step => async (client, ctx) => {
  const undo = {}, words = [];
  for (const [name, p] of parts) {
    const r = p[step] ? await p[step](client, ctx) : null;
    if (r) { undo[name] = r.undo; words.push(r.words); }
  }
  return { undo, words };
};
const merging = each("merging"), merged = each("merged");
async function unmerged(client, { orgId, undo }) {
  for (const [name, p] of parts) if (p.unmerged && undo && undo[name]) await p.unmerged(client, { orgId, undo: undo[name] });
}
const gather = step => async (client, ctx) => {
  const out = [];
  for (const p of parts.values()) if (p[step]) out.push(...await p[step](client, ctx));
  return out;
};
const goesBack = gather("goesBack"), copiesBack = gather("copiesBack");
const all = step => async (client, ctx) => { for (const p of parts.values()) if (p[step]) await p[step](client, ctx); };
const stepsBack = all("stepsBack"), linesBack = all("linesBack"), lateSteps = all("lateSteps"), wordsBack = all("wordsBack"), wordsNow = gather("wordsNow");

module.exports = { on, about, sourceNames, copyGoing, merging, merged, goesBack, copiesBack, linesBack, stepsBack, unmerged, lateSteps, wordsNow, wordsBack };
