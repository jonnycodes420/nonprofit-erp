// server/imports/owedCredits.js · FIX-163 item 4. AN OLDER GIFT'S CREDITS SURVIVE A STOP.
//
// A file's gifts older than 30 days are saved with the file (server/imports/combined.js). Who else to credit, whose memory and
// which company matches are written after that, because they point at saved gifts, and a restart in between lost them all. So what
// is owed is saved in the file's own transaction, and cleared as it is written. The request that saved the file writes it, and
// answers with the count as before; what a stop leaves, the import's background job writes (recentGifts.js). These are not recent
// gifts: they are in no count the screen shows of those.
"use strict";
const { newId } = require("../shared/newId");
const { giftsNow } = require("../core/importedGift");
const BATCH = 50;

// In the file's transaction. list: [{ giftId, g: { credit } }] → the rows' ids. A gift that didn't land after all owes nothing.
async function save(txq, orgId, importId, list) {
  const here = await giftsNow(txq, orgId, list.map(x => x.giftId));
  list = list.filter(x => here.has(x.giftId));
  if (!list.length) return [];
  return (await txq(`INSERT INTO import_owed_credits (id, org_id, import_id, seq, gift_id, credit)
      SELECT v.id, ?, ?, v.seq, v.gift, v.credit::jsonb FROM unnest(?::text[], ?::int[], ?::text[], ?::text[]) AS v(id, seq, gift, credit) RETURNING id`,
    [orgId, importId, list.map(() => newId("ioc")), list.map((_, i) => i), list.map(x => x.giftId), list.map(x => JSON.stringify(x.g.credit))])).map(r => r.id);
}

const owed = async (query, orgId, importId) => (await query("SELECT id FROM import_owed_credits WHERE org_id=? AND import_id=? ORDER BY created_at, seq", [orgId, importId])).map(r => r.id);

// `write(list)` writes one batch: [{ giftId, g: { credit, date, donorId, amount } }]. If it throws, its rows stay and so do the rest.
// Each batch is read and cleared under the import's lock, so the request and the job never write the same rows, or make the same
// person twice.
async function writeAll({ query, run, withAdvisoryLock }, { orgId, importId, ids, write, stopped = async () => false }) {
  for (let i = 0; i < ids.length; i += BATCH) {
    await require("../shared/raceHold").at(`import-owed:${importId}:${i / BATCH + 1}`);
    if (await stopped()) return;
    const batch = ids.slice(i, i + BATCH);
    await withAdvisoryLock(`import:${orgId}`, async () => {
      const rows = await query("SELECT gift_id, credit, created_at::text AS since FROM import_owed_credits WHERE org_id=? AND id = ANY(?::text[]) ORDER BY created_at, seq", [orgId, batch]);
      const gifts = await giftsNow(query, orgId, rows.map(r => r.gift_id));   // one deleted since is owed nothing
      const list = rows.filter(r => gifts.has(r.gift_id)).map(r => { const g = gifts.get(r.gift_id); return { giftId: g.id, since: r.since, g: { credit: typeof r.credit === "string" ? JSON.parse(r.credit) : r.credit, date: g.date, donorId: g.donor_id, amount: g.amount } }; });
      if (list.length) await write(list);
      await run("DELETE FROM import_owed_credits WHERE org_id=? AND id = ANY(?::text[])", [orgId, batch]);
    });
  }
}

// The request's half: the counts of every batch as one answer, the same the screen always had.
async function writeForAnswer(x, { orgId, importId, ids, who, importGiftExtras }) {
  const out = { softCredits: 0, tributes: 0, tributeNotices: 0, matches: 0, peopleCreated: 0, unresolved: [] }, names = new Map();
  await writeAll(x, { orgId, importId, ids, write: async list => {
    const r = await importGiftExtras(orgId, list, who, names);
    for (const k of Object.keys(out)) out[k] = k === "unresolved" ? [...out[k], ...r[k]] : out[k] + r[k];
  } });
  return out;
}

const forget = (run, orgId, importId) => run("DELETE FROM import_owed_credits WHERE org_id=? AND import_id=?", [orgId, importId]);

module.exports = { save, owed, writeAll, writeForAnswer, forget };
