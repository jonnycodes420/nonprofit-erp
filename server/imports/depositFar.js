// server/imports/depositFar.js · SAFE-5 item 1. THE DEPOSIT SHEET ASKS BEFORE IT RECORDS A GIFT FAR OUTSIDE THE PATTERN.
//
// The gift form's rule (shared/numbers/giftOutlier.js), asked of every line the commit is about to write. The
// commit answers 409 far_outside naming the lines, in the form's own sentence per line; "Save anyway" sends the
// same slip again with confirmFarOutsideLines (the line numbers she said yes to). Nothing is written until then.
"use strict";
const O = require("../../shared/numbers/giftOutlier");

async function depositFarAsk(query, orgId, lines, confirmed = []) {
  const ok = new Set((Array.isArray(confirmed) ? confirmed : []).map(Number));
  const asks = [];
  let org = null;   // the org's line, read once for the whole slip
  for (const l of lines || []) {
    if ((l.state !== "placed" && l.state !== "placed_new_donor") || !(l.cents > 0) || ok.has(Number(l.line))) continue;
    org = org || await O.orgPattern(query, orgId);
    const f = await O.askFor(query, { orgId, donorId: l.donorId || null, cents: l.cents, org });
    if (f) asks.push({ line: Number(l.line), name: l.donorName || null, cents: l.cents, sentence: f.sentence });
  }
  if (!asks.length) return null;
  const who = a => `$${(a.cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}${a.name ? ` from ${a.name}` : ""}`;
  const sentence = asks.length === 1
    ? `${who(asks[0])}: ${asks[0].sentence}`
    : `${asks.length} lines are far larger than usual. ${asks.map(a => `${who(a)}: ${a.sentence.replace(/ Save anyway\?$/, "")}`).join(" ")} Save them anyway?`;
  return { error: "far_outside", code: "far_outside", lines: asks.map(a => a.line), sentence };
}

module.exports = { depositFarAsk };
