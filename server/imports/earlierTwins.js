// server/imports/earlierTwins.js · IMPORT-15. A GIFT AN EARLIER FILE BROUGHT IN IS NOT BROUGHT IN AGAIN BY THE WORKBOOK OR GIFT HISTORY.
//
// The column-mapped doors knew a repeat only by its gift ID, and "Same gift?" leaves other files' gifts to each door's own
// rules, so a gift brought in by a spreadsheet and then by a workbook was there twice, unasked. giftTwins.js has the rule, the
// everyday reader's own. Here:
//   · only gifts a DIFFERENT import brought in, so equal rows of one file are each a gift. A file sent in parts is one import,
//     and a saved gift one part used is not used again by the next (`used`, kept on the run by runSaved.js);
//   · a gift an earlier import has still to write (import_recent_work) is here too;
//   · a row that is the same but for its fund or campaign stays in the list with `twin`, for "Same gift?" (sameGiftFile.js).
// A row with a gift ID is known by its ID. A gift somebody typed, or a company sent, is asked about after this.
"use strict";
const { toCents } = require("../money/cents"), { OTHER_IMPORTS } = require("../core/importedGifts"), { match, kindOf } = require("./giftTwins");

// gifts: the door's own list, changed in place. ledger: each row taken out is counted as "gift_already_here". -> the rows taken out, with
// `runs`: the earlier imports that have gifts of these people still to write, for the caller to start again in case one stopped,
// and `used`: the saved gifts this and the earlier parts of the file are. prior: this import's own row, when a part is in already.
async function takeOut(query, { orgId, importId, gifts, ledger = null, look = false, prior = null, said = {} }) {
  const before = prior ? ((typeof prior.summary_json === "string" ? JSON.parse(prior.summary_json) : prior.summary_json) || {}).twins || [] : [], none = Object.assign([], { used: before, runs: [] });
  if (!(importId || look)) return none;
  const mine = gifts.filter(g => !g.externalId && g.donorId && g.date && toCents(g.amount));
  if (!mine.length) return none;
  const donors = [...new Set(mine.map(g => g.donorId))], gone = new Set(before);
  // one statement, so a gift being written meanwhile is read once: waiting, or saved
  const saved = (await query(
    `${OTHER_IMPORTS}
     UNION ALL SELECT NULL, w.gift->>'donorId', w.gift->>'amount', w.gift->>'date', w.gift->>'type', w.gift->>'paymentMethod', w.gift->>'fundId', w.gift->>'campaign', w.gift->>'campaignId', w.import_id
       FROM import_recent_work w JOIN import_recent_jobs j ON j.import_id = w.import_id AND j.org_id = w.org_id AND j.status <> 'cancelled'
      WHERE w.org_id=? AND w.import_id <> ? AND w.gift->>'donorId' = ANY(?::text[]) AND COALESCE(w.gift->>'externalId', '') = ''`,
    [orgId, donors, importId || "", orgId, importId || "", donors]))
    .filter(s => !gone.has(s.id)).map(s => ({ ...s, cents: toCents(s.amount), kind: kindOf(s.type, s.payment_method) }));
  const rows = mine.map(g => ({ g, donorId: g.donorId, cents: toCents(g.amount), date: g.date, fileDay: g.fileDay, kind: kindOf(g.type, g.fileType, g.paymentMethod), fund: g.fund, fundId: g.fund_id, campaign: g.campaign }));
  const { here, ask } = await match(query, orgId, rows, saved, { said });
  for (const [r, x] of ask) r.g.twin = x;
  const out = new Set([...here.keys()].map(r => r.g));
  if (out.size) gifts.splice(0, gifts.length, ...gifts.filter(g => !out.has(g)));
  if (ledger) for (const g of out) ledger.skipped("gift_already_here", g.amount);
  return Object.assign([...out], { used: [...before, ...[...here.values(), ...[...ask.values()].map(x => x.saved)].map(s => s.id).filter(Boolean)], runs: [...new Set(saved.filter(s => !s.id).map(s => s.import_id))] });
}
module.exports = { takeOut };
