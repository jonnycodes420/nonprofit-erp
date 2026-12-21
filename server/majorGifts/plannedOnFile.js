// server/majorGifts/plannedOnFile.js · MONEY-5 item 3. WHAT PLANNED GIFTS A PERSON AND AN ORG HAVE, SAID ONCE.
//
// Fleet (11 to 12 Dec): a person with a live $25,000 indicated bequest read "Planned giving: Nothing
// noted" on the profile's About, Home said Planned giving "0 on file", and the planned gift card printed
// "Indicated2026-12-12T00:00:00.000Z". Three readers, three ideas: About read only the designation
// flags, Home read the Planned tab's "signs" (and hid the card when there were none), and the card
// printed the DATE column as the driver hands it, a moment at UTC midnight.
//
// Now one rule says what is on file:
//   · a planned gift row (planned_gifts: a bequest, a trust, an annuity …), or
//   · a designation that a planned gift exists: "Planned gift confirmed" or "Estate giving".
// A "Planned-giving prospect" designation is a hope, not a gift: About lists it, nothing counts it.
// A deleted person holds nothing on file. Dates are civil days (YYYY-MM-DD) and read "Dec 12, 2026".
//
// Read by: GET /donors/:id/planned (the profile's About and its Planned Giving card), Home's Planned
// giving card (server/insights/weekFive.js), and the figure source "planned-on-file" that opens Home's
// number on the same people.
"use strict";

const ON_FILE_DESIGNATIONS = ["planned_confirmed", "estate"];
const DESIGNATION_WORDS = { planned_confirmed: "Planned gift confirmed", estate: "Estate giving", planned_prospect: "Planned-giving prospect" };
const TYPE_WORDS = {
  bequest: "Bequest", charitable_remainder_trust: "Charitable remainder trust", charitable_lead_trust: "Charitable lead trust",
  annuity: "Gift annuity", ira_beneficiary: "IRA beneficiary", life_insurance: "Life insurance", real_estate: "Real estate", other: "Other planned gift",
};
const ON_FILE_SENTENCE = "People who have told you about a planned gift: a planned gift on their record (a bequest, a trust, an annuity, a policy and so on), or the profile's Planned giving marked confirmed or estate giving. A prospect is not counted. One row per person.";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : ""; };
const dollars = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : ""; };
const typeWords = t => TYPE_WORDS[t] || String(t || "").replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

// The person's planned gift as a line a person reads: "Bequest, est. $25,000, indicated Dec 12, 2026".
function giftWords(g) {
  return [typeWords(g.type), dollars(g.estimatedValue) && `est. ${dollars(g.estimatedValue)}`, g.dateIndicated && `indicated ${dayWords(g.dateIndicated)}`]
    .filter(Boolean).join(", ");
}

// The SQL predicate "this person has a planned gift on file" (alias d = donors).
const HAS_PLANNED = (d = "d") => `(EXISTS (SELECT 1 FROM planned_gifts pgx WHERE pgx.donor_id = ${d}.id AND pgx.org_id = ${d}.org_id)
  OR EXISTS (SELECT 1 FROM donor_designations ddx WHERE ddx.donor_id = ${d}.id AND ddx.org_id = ${d}.org_id
             AND ddx.kind IN (${ON_FILE_DESIGNATIONS.map(k => `'${k}'`).join(",")})))`;

// One person: their planned gifts, their designations, and whether anything is on file.
async function plannedFor(query, orgId, donorId) {
  const [gifts, des] = await Promise.all([
    query(`SELECT id, type, estimated_value, to_char(date_indicated, 'YYYY-MM-DD') AS date_indicated, notes, created_at
             FROM planned_gifts WHERE org_id = ? AND donor_id = ? ORDER BY created_at DESC, id DESC`, [orgId, donorId]),
    query(`SELECT kind FROM donor_designations WHERE org_id = ? AND donor_id = ? ORDER BY created_at, kind`, [orgId, donorId]),
  ]);
  const out = gifts.map(g => {
    const r = { id: g.id, type: g.type, typeWords: typeWords(g.type), estimatedValue: g.estimated_value == null ? null : Number(g.estimated_value),
      dateIndicated: g.date_indicated || null, dateWords: dayWords(g.date_indicated), notes: g.notes || "" };
    return { ...r, words: giftWords(r) };
  });
  const designations = des.map(r => ({ kind: r.kind, words: DESIGNATION_WORDS[r.kind] || r.kind }));
  const onFile = out.length > 0 || designations.some(x => ON_FILE_DESIGNATIONS.includes(x.kind));
  // What About says: each gift, then each designation a gift does not already say.
  const lines = [...out.map(g => g.words), ...designations.map(x => x.words)];
  return { gifts: out, designations, onFile, words: lines.length ? lines.join("; ") : "" };
}

// The org: how many people hold a planned gift on file, how many of them a bequest, and the sources
// that open each count.
async function plannedForOrg(query, orgId) {
  const [r] = await query(
    `SELECT COUNT(*)::int AS people,
            COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM planned_gifts b WHERE b.donor_id = d.id AND b.org_id = d.org_id AND b.type = 'bequest'))::int AS bequests
       FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${HAS_PLANNED("d")}`, [orgId]);
  return { people: Number(r && r.people) || 0, bequests: Number(r && r.bequests) || 0, sentence: ON_FILE_SENTENCE,
    source: { key: "planned-on-file", params: {} }, bequestSource: { key: "planned-bequests", params: {} } };
}

// The rows behind "N on file", for the figure source (server/majorGifts/plannedSources.js).
const onFileRowsSql = orgId => ({
  sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name,
               (SELECT MAX(pg.date_indicated)::text FROM planned_gifts pg WHERE pg.donor_id = d.id AND pg.org_id = d.org_id) AS date,
               NULL::numeric AS amount,
               COALESCE((SELECT string_agg(DISTINCT pg.type, ', ') FROM planned_gifts pg WHERE pg.donor_id = d.id AND pg.org_id = d.org_id), 'Marked on the profile') AS detail
          FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${HAS_PLANNED("d")}`,
  args: [orgId], order: "name, id",
});

// FIX-77 item 2: what a briefing on planned giving reads. Each person with a planned gift on file (this file's rule), their
// expectancies in their words, their stage when they are on a pipeline board, and their open conversation (the Thread's
// open thread: its next step and when it is due). Largest expectancy first; a person with none valued, after, by name.
async function plannedBriefing(query, orgId, limit = 5) {
  const P = require("../../shared/numbers/pipeline");
  const rows = await query(
    `SELECT d.id, d.name, CASE WHEN ${P.ON_A_BOARD("d")} THEN ${P.STAGE_OF("d")} END AS stage,
            (SELECT MAX(pg.estimated_value) FROM planned_gifts pg WHERE pg.donor_id = d.id AND pg.org_id = d.org_id) AS top_value,
            (SELECT t.next_step_label FROM threads t WHERE t.donor_id = d.id AND t.org_id = d.org_id AND t.closed_at IS NULL ORDER BY t.due_date, t.id LIMIT 1) AS next_step,
            (SELECT t.due_date FROM threads t WHERE t.donor_id = d.id AND t.org_id = d.org_id AND t.closed_at IS NULL ORDER BY t.due_date, t.id LIMIT 1) AS next_due,
            (SELECT COUNT(*) FROM threads t WHERE t.donor_id = d.id AND t.org_id = d.org_id AND t.closed_at IS NULL)::int AS open_threads
       FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${HAS_PLANNED("d")}
      ORDER BY top_value DESC NULLS LAST, d.name, d.id`, [orgId]);
  const people = [];
  for (const r of rows.slice(0, limit)) {
    const p = await plannedFor(query, orgId, r.id);
    people.push({ donorId: r.id, name: r.name, expectancies: p.gifts.map(g => g.words), designations: p.designations.filter(x => ON_FILE_DESIGNATIONS.includes(x.kind)).map(x => x.words),
      stage: r.stage ? P.label(r.stage) : null, nextStep: r.next_step || null, nextDue: r.next_due ? dayWords(String(r.next_due).slice(0, 10)) : null, openThreads: Number(r.open_threads) || 0 });
  }
  return { total: rows.length, open: rows.filter(r => Number(r.open_threads) > 0).length, people };
}

module.exports = { plannedBriefing, ON_FILE_DESIGNATIONS, ON_FILE_SENTENCE, HAS_PLANNED, plannedFor, plannedForOrg, onFileRowsSql, giftWords, dayWords };
