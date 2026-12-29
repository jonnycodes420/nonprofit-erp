// server/donors/thankedByLetter.js · FIX-209. WHAT A LETTER MARKED SENT WRITES ON THE PERSON.
//
// Its line on the timeline, holding what each gift said before (outreach/thankYouUnsend.js puts that back), the gifts' mark,
// and the task and step the thanks closes. Call it in the transaction that took the draft (outreach/thankYouSent.js, and
// Steward's own approval in routes/agent.js), so the person is thanked and the draft is sent, or neither.
"use strict";
const { query, run, inAmbientTransaction } = require("../db/query");
const GSIG = require("./giftSignals");
const TH = require("../../shared/numbers/thanks");
const { newId } = require("../shared/newId");

// `d`: the draft row. Answers { interactionId, closed: { tasks, threads, drafts } }.
async function thankedByLetter(orgId, d, { by, today, via }) {
  if (!inAmbientTransaction()) throw new Error("thankedByLetter: call it in the transaction that marks the draft sent");
  const ids = await TH.namedOf(query, orgId, d), interactionId = newId("int");   // FIX-70: every gift the letter names
  const before = await query("SELECT id, acknowledgement_sent, acknowledgement_sent_at, thanked_at FROM gifts WHERE id = ANY(?) AND org_id=? ORDER BY id FOR UPDATE", [ids, orgId]);   // ACK-READ-OK: kept only so Undo can put each mark back
  const previousGifts = Object.fromEntries(before.map(({ id, ...said }) => [id, said]));
  await run(
    `INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,gift_id,metadata)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [interactionId, orgId, d.donor_id, "stewardship", "Thank-you sent.", today, by.id, by.name, d.gift_id,
     JSON.stringify({ via, draftId: d.id, previousGift: previousGifts[d.gift_id] || null, previousGifts })]);
  let closed = { tasks: [], threads: [], drafts: [] };
  await GSIG.thanked(orgId, ids, { id: by.id, name: by.name }, () => run("UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=COALESCE(acknowledgement_sent_at, NOW()), thanked_at=COALESCE(thanked_at, NOW()) WHERE id = ANY(?) AND org_id=?", [ids, orgId]),
    { interactionId, onClosed: c => { closed = c; } });
  return { interactionId, closed };
}

module.exports = { thankedByLetter };
