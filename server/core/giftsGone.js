// server/core/giftsGone.js · FIX-64 item 5. GIFTS ARE ABOUT TO GO: EACH PRODUCT LETS GO OF ITS OWN ROWS THAT POINT AT THEM.
//
// The database refuses to remove a gift another row points at. Undoing an import did not know a pledge could: it stopped
// half way, the gifts gone and everyone's stored last gift left standing. The product that owns the pointing table
// registers here (server/pledges/signals.js), so the caller never names that table.
//
//   pointing(query, orgId, giftIds)  -> { pledges: [id] }   what points at them, asked BEFORE anything goes
//   letGo(x, orgId, giftIds)                                inside the caller's transaction, before the gifts are removed
"use strict";
const HOLDERS = [];
const register = h => { HOLDERS.push(h); };
let loaded = false;   // every product's readers, as signalSources.js loads them: the first question asks them all
function load() { if (!loaded) { loaded = true; require("../boot/signalReaders"); } }

async function pointing(query, orgId, giftIds) {
  load();
  const out = {};
  for (const h of HOLDERS) out[h.kind] = [...(out[h.kind] || []), ...(giftIds.length ? await h.pointing(query, orgId, giftIds) : [])];
  return out;
}
// FIX-212: before gifts are held, what they pay and what points at them is, always in this order: finishing a pledge writes the
// gift that finished it, which needs that gift, so whoever held the gift and then waited for the pledge would never be let in.
//   links: { pledges: [id] }, what these gifts say they pay
async function holdFirst(query, orgId, giftIds, links) { load(); for (const h of HOLDERS) if (h.hold) await h.hold(query, orgId, giftIds, links[h.kind] || []); }
async function letGo(x, orgId, giftIds) { load(); for (const h of HOLDERS) await h.letGo(x, orgId, giftIds); }

// FIX-71: the gifts are gone (an undo took them). Each product works out again what they had paid, a batch at a time.
//   x: { query, run, recalcPledgePayment }   rows: { pledges: [id] }, what those gifts were payments on
async function afterGone(x, orgId, rows) { load(); for (const h of HOLDERS) if (h.afterGone && (rows[h.kind] || []).length) await h.afterGone(x, orgId, rows[h.kind]); }
// Which of these pledges still hold a gift: the gifts are Core's to read.
const stillPaid = async (query, orgId, pledgeIds) => new Set((await query("SELECT DISTINCT pledge_id FROM gifts WHERE org_id = ? AND pledge_id = ANY(?::text[])", [orgId, pledgeIds])).map(r => r.pledge_id));

// The pledges these gifts say they pay, asked before the gifts go.
const paidFor = async (query, orgId, giftIds) => (await query("SELECT DISTINCT pledge_id FROM gifts WHERE org_id=? AND id = ANY(?::text[]) AND pledge_id IS NOT NULL", [orgId, giftIds])).map(r => r.pledge_id);

module.exports = { paidFor, register, holdFirst, pointing, letGo, afterGone, stillPaid };
