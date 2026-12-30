// server/thanks/stepGift.js · FIX-285. THE GIFT A THANK-YOU STEP NAMES, AND ITS DONE THANKS FOR: the person's newest gift owed a
// thank-you (shared/numbers/mayAsk.js) that has no open task of its own (a gift whose step gave up its place,
// contactStep.js). donorId -> gift id; nobody in it: no gift needs the step.
"use strict";
const { allOwed } = require("../../shared/numbers/mayAsk");

async function newestForStep(query, orgId, donorIds) {
  const owed = await allOwed(query, orgId, donorIds);
  if (!owed.length) return new Map();
  const own = new Set((await query("SELECT thanks_gift_id AS id FROM tasks WHERE org_id=? AND thanks_gift_id = ANY(?::text[]) AND thread_id IS NULL AND voided_at IS NULL AND COALESCE(done, 0) = 0",
    [orgId, owed.map(g => g.id)])).map(r => r.id));
  const out = new Map();
  for (const g of owed) if (!own.has(g.id) && !out.has(g.donorId)) out.set(g.donorId, g.id);
  return out;
}
module.exports = { newestForStep };
