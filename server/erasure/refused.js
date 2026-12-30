// server/erasure/refused.js · FIX-283. WHAT A SAVE ANSWERS WHEN SOMEBODY IT NAMES WAS ERASED BEFORE IT ANSWERED.
//
// The database decides what is kept (server/erasure/everyTable.js). This file decides what is said, in the words erased.js already has:
//   · the save was about them: 410, REFUSAL, and no line in the audit log or the recent changes
//   · it was a press on several people: what was saved, and how many were erased and left out
// middleware/erasedGuard.js asks at the last moment, for the people the request named. A gift or a pledge the database refused (ST410)
// says so itself, wherever it came from: failed() below, called by the server's one error handler.
"use strict";
const ER = require("./erased");
const { query, run, withAmbientTransaction } = require("../../db");

const CODE = "ST410";   // steward_erased_gift, steward_erased_pledge: the detail is the person's id
const isErased = e => !!e && e.code === CODE;

// `more`: one plain sentence after it, for what did happen.
const answer = (day, said = null, more = "") => {
  const sentence = [said || ER.REFUSAL(day), more].filter(Boolean).join(" ");
  return { error: "erased", code: "erased", erased: true, erasedOn: day, message: sentence, sentence };
};
const leftOutSentence = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person was erased and was" : "people were erased and were"} left out.`;

// The day the person in a refused save was erased, or null.
async function dayOf(orgId, err) {
  return isErased(err) && err.detail ? ER.erasedAt(orgId || undefined, String(err.detail)).catch(() => null) : null;
}

// The error handler's: a refused gift or pledge that no route caught. True once it has answered.
async function failed(err, req, res) {
  if (!isErased(err)) return false;
  const day = await dayOf(req.user && req.user.orgId, err);
  if (res.headersSent) return true;
  if (req.audit) req.audit.skip("erased");
  res.status(410).json(answer(day));
  return true;
}

// A route's own: the person it saved for was erased meanwhile, and its row was not saved.
async function gone(req, res, orgId, id, said = null) {
  if (req.audit) req.audit.skip("erased");
  return res.status(410).json(answer(await ER.erasedAt(orgId, id).catch(() => null), said));
}

// Held until an erasure under way is over, and refused if it was theirs: for a save the database keeps, which somebody typed.
async function mustBeHere(orgId, id) {
  const [d] = await query("SELECT erased_at FROM donors WHERE id = ? AND org_id = ? FOR KEY SHARE", [id, orgId]);
  if (d && d.erased_at) throw Object.assign(new Error("nothing can be added to an erased person's record"), { code: CODE, detail: id });
}

// A file this request stored, for a row that was then refused, goes, as the erasure's own do (family.js dropFiles), unless something else
// has it: the same picture is one file, and it may be on somebody else's gift or on a check waiting in To confirm.
async function dropFile(orgId, assetId) {
  if (!assetId) return;
  const { ASSET_RETENTION_DAYS, collectLiveAssetRefs } = require("../shared/assetStore");
  if ((await collectLiveAssetRefs(orgId)).has(assetId)) return;
  await query(`UPDATE portal_assets a SET deleted_at = NOW() - INTERVAL '${Number(ASSET_RETENTION_DAYS) + 1} days' WHERE a.org_id = ? AND a.id = ?
      AND NOT EXISTS (SELECT 1 FROM interaction_attachments i WHERE i.asset_id = a.id)`, [orgId, assetId]);
}

// A route that saved for some of the people picked says who, from the rows the database gave back. Then only the others are "left out":
// somebody saved first and erased a moment later was not.
const saved = (req, ids) => { req.savedForPeople = new Set(ids); };

// A press on many people: those still here, held in id order, and only then the UPDATE, which reads them as they are now. Two statements
// on purpose: one UPDATE that held them itself could still be stopped by another press on the same people while others read them.
// takeTurn is for a caller already in withAmbientTransaction; inTurn opens it and hands the ids over.
async function takeTurn(orgId, ids) {
  return (await query(`SELECT id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL
                        ORDER BY id FOR NO KEY UPDATE`, [orgId, [...new Set(ids)]])).map(r => r.id);
}
const inTurn = (orgId, ids, save) => withAmbientTransaction(async () => save(await takeTurn(orgId, ids)));

// Inside a save for several people: those still here, held until it commits, so an erasure waits for it or it leaves them out.
// In id order, so two saves over the same people wait for each other.
async function stillHere(client, orgId, ids) {
  const { queryTx } = require("../../db");
  const rows = await queryTx(client, `SELECT id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL
                                       ORDER BY id FOR KEY SHARE`, [orgId, [...new Set(ids)]]);
  return new Set(rows.map(r => r.id));
}

// A gift or pledge saved a moment BEFORE the erasure stays on the books (without words), so its answer stands: "nothing was saved"
// would have it typed again. Only one this request made, for these people.
async function moneyStands(body, ids, since, pledgeJustMade) {
  if (!body || typeof body !== "object") return false;
  const made = [body, body.gift, body.pledge, body.extraGift, body.data]   // data: the public API's answer
   .filter(x => x && typeof x === "object").map(x => x.id)
    .concat(body.giftId, body.pledgeId, Array.isArray(body.gifts) ? body.gifts.map(g => g && g.id) : []).filter(x => typeof x === "string");
  if (!made.length) return false;
  const from = new Date(since.getTime() - 5000);   // two machines' clocks
  const gifts = await query("SELECT 1 FROM gifts WHERE id = ANY(?::text[]) AND donor_id = ANY(?::text[]) AND created_at >= ? LIMIT 1", [made, ids, from]);
  return gifts.length > 0 || pledgeJustMade(made, ids, from);
}

// The log of what was asked of the model: these runs' lines, and this person's since `from` that hold one of `words`, keep no words.
const clearAsked = ({ orgId, userId, from, runs, words }) => run(`UPDATE ai_log SET prompt_summary = NULL, prompt_full = NULL, response_full = NULL
    WHERE org_id = ? AND (run_id = ANY(?::text[]) OR (user_id = ? AND created_at >= ? AND EXISTS (SELECT 1 FROM unnest(?::text[]) w WHERE strpos(prompt_full, w) > 0)))`,
  [orgId, runs, userId, from, words]);

module.exports = { clearAsked, CODE, takeTurn, inTurn, isErased, gone, mustBeHere, dropFile, answer, leftOutSentence, dayOf, failed, saved, stillHere, moneyStands };
