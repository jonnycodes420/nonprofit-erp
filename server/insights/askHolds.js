// server/insights/askHolds.js · HONEST-15 item 1. WHO IS HELD FROM AN ASK RIGHT NOW, READ LIVE.
//
// The stored Insights answer can be minutes old. A thank-you marked or a gift that came in since then changes who may
// be asked, so every read that shows an ask checks the rows themselves (shared/numbers/mayAsk.js heldFor), with the
// day the org started with Steward as the first day a gift waits for thanks (reportHooks.thanksSince, Home's own).
"use strict";
const MA = require("../../shared/numbers/mayAsk");

const sinceOf = orgId => require("../../routes/crm").reportHooks.thanksSince(orgId);
async function dayOf(query, orgId) {
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  return require("../../shared/numbers/orgTime").orgToday(o || {});   // ORG_TZ_SEAM_OK
}

// donorId -> "thank" | "wait"
async function holdsFor(query, orgId, donorIds, today = null) {
  const ids = [...new Set((donorIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const [since, day] = await Promise.all([sinceOf(orgId), today || dayOf(query, orgId)]);
  return MA.heldFor(query, orgId, ids, day, since);
}

// donorId -> { hold, gifts: [{ id, donorId, giver, greet, cents, date }] }: the same people, with the gifts that wait
// (the household's, newest first) for the words of the thank-you.
async function owedFor(query, orgId, donorIds, today = null) {
  const held = await holdsFor(query, orgId, donorIds, today);
  const out = new Map([...held].map(([id, hold]) => [id, { hold, gifts: [] }]));
  const ids = [...held].filter(([, h]) => h === "thank").map(([id]) => id);
  if (!ids.length) return out;
  const { WAITING, AMOUNT } = require("../../shared/numbers/thankBacklog");
  const G = await import("../../shared/greeting.js");
  const rows = await query(
    `SELECT a.id AS asked_id, g.id, g.donor_id, d.name, d.kind, d.salutation, d.contact_name, d.spouse_name, d.email, LEFT(g.date::text, 10) AS date, ROUND(${AMOUNT("g")} * 100)::bigint AS cents
       FROM donors a
       JOIN donors d ON d.org_id = a.org_id AND d.deceased IS NOT TRUE AND (d.id = a.id OR (NULLIF(a.household_id, '') IS NOT NULL AND d.household_id = a.household_id))
       JOIN gifts g ON g.donor_id = d.id AND g.org_id = d.org_id
      WHERE a.org_id = ? AND a.id = ANY(?::text[]) AND ${WAITING("g", "d")}
      ORDER BY g.date DESC, g.created_at DESC, g.id DESC`, [orgId, ids, await sinceOf(orgId)]);
  for (const r of rows) out.get(r.asked_id).gifts.push({ id: r.id, donorId: r.donor_id, giver: r.name, cents: Number(r.cents), date: r.date,
    greet: G.greetingLine({ name: r.name, kind: r.kind, salutation: r.salutation, contactName: r.contact_name, spouseName: r.spouse_name }, { word: "Hi", punct: "" }) });
  for (const [id, o] of out) if (o.hold === "thank" && !o.gifts.length) out.delete(id);
  return out;
}

// A deck as it may be shown now: nobody on it is asked while a gift of theirs waits for a thank-you.
async function heldDeck(query, orgId, deck, asOf) {
  const ids = [...new Set(((deck && deck.tabs) || []).flatMap(t => (t.moves || []).flatMap(m => [m.lead, ...(m.ids || [])])))].filter(Boolean);
  if (!ids.length) return deck;
  const owed = await owedFor(query, orgId, ids, asOf);
  const outs = await query(`SELECT DISTINCT ON (item_key) item_key, state, until::text AS until FROM insight_outcomes
                             WHERE org_id=? AND kind='thank' ORDER BY item_key, created_at DESC`, [orgId]);
  const off = outs.filter(o => o.state !== "snoozed" || (o.until && o.until > asOf)).map(o => o.item_key);
  return require("./thankFirst").applyHolds(deck, owed, { asOf, gone: giftId => off.some(k => k.endsWith(`:${giftId}`)) });
}
// The cards of an answer still being rebuilt (a fresh one was built from these same rows).
async function heldCards(query, orgId, cards, asOf) {
  return require("./thankFirst").cardsWithout(cards, await holdsFor(query, orgId, (cards || []).flatMap(c => (c.items || []).flatMap(it => it.ids || [])), asOf));
}

module.exports = { holdsFor, owedFor, heldDeck, heldCards };
