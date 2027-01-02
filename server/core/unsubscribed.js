// server/core/unsubscribed.js · FIX-146. WHAT AN UNSUBSCRIBE SAVES IN ANOTHER PRODUCT'S TABLES.
//
// The list of stopped addresses and the sequences somebody is in are Outreach's. It hands its four answers in here
// (server/outreach/unsubscribeRows.js, loaded by server/boot/signalReaders.js), so the link and the merge never name its tables.
//
//   save(client, orgId, email, from, donorIds, changed)
//                                                the address stopped for this organization, unless a line since `changed` says so
//                                                already, and those people's sequences closed
//   keep(client, orgId, emails, from)            these addresses stopped for this organization, each once (an erased person's: FIX-241)
//   saveEverywhere(email, from, donorIds)        the same with no organization on the link: the address is stopped everywhere
//   stopped(orgId, emails)                       which of these addresses are stopped here already, a file's own line aside
//   since(q, orgId, emails, when)                which of these addresses somebody pressed the link for since then
//   rows(q, orgId, emails)                       every line about these addresses: { e, reason, source, at, ours }, `ours` false for
//                                                one with no organization, newest first (FIX-123: who said it, and when)
//   askedAgain(client, orgId, emails)            they asked for email again: this organization's own unsubscribes for these addresses
//                                                go. Never a bounce, a spam complaint, or a line that isn't this organization's
//   hadTool(q, orgId)                            whether an email tool was ever connected, so a line can be its word
"use strict";
const { queryTx, withTransaction } = require("../../db");
const { whose, everyAddress } = require("./whoseAddress");
let rows = null;
const wire = r => { rows = r; };
const get = () => { if (!rows) require("../boot/signalReaders"); return rows; };

// Did one of these people press the link since then, whichever of their addresses it was sent to? An Undo asks, so it never takes
// back what they said themselves. `q(sql, params)`, as server/core/whoseAddress.js.
async function pressedSince(q, orgId, ids, when) {
  const hit = await get().since(q, orgId, await everyAddress(q, orgId, ids), when);
  return hit.length > 0 && [...(await whose(q, orgId, hit)).values()].some(who => who.some(id => ids.includes(id)));
}

// An Undo gives somebody back the mark they had, unless they have pressed the link since, or a no of theirs is kept (ownNo.js): then it stays on, and this answers false.
// The row is held first, so a press at the same moment is either seen here or comes after.
const giveBack = (orgId, donorId, mark, when) => withTransaction(async client => {
  const q = (s, a) => queryTx(client, s, a);
  await q("SELECT id FROM donors WHERE id=? AND org_id=? FOR UPDATE", [donorId, orgId]);
  if (!mark && (await pressedSince(q, orgId, [donorId], when) || await require("./ownNo").kept(q, orgId, donorId))) return false;
  await q("UPDATE donors SET do_not_email=?, updated_at=NOW() WHERE id=? AND org_id=? RETURNING id", [mark, donorId, orgId]);
  return true;
});

module.exports = {
  wire, pressedSince, giveBack,
  save: (...a) => get().save(...a),
  keep: (...a) => get().keep(...a),
  stopped: (...a) => get().stopped(...a),
  saveEverywhere: (...a) => get().saveEverywhere(...a),
  rows: (...a) => get().rows(...a),
  askedAgain: (...a) => get().askedAgain(...a),
  hadTool: (...a) => get().hadTool(...a),
};
