// server/reports/majorNext.js · HOME-8 item 3. THE THREE PEOPLE ON HOME'S MAJOR GIFTS CARD.
//
// Staging's card listed three "Prospect · Mail a birthday card" rows: it took any open Thread step on
// anyone assigned with a stage, so test fixtures doing chores stood in for the pipeline. The three are
// now people IN the pipeline: someone with an open ask (an opportunity at an open proposal stage, the
// Major Gifts page's "open asks" rule, shared/proposalShape.js OPEN_STAGE_KEYS) or a planned next move
// (an open touch on their plan of care, the Top 100's own touches). Each person's date is the sooner of
// the ask's expected close and the next move's due day; soonest or most overdue first (earliest date
// first, so the most overdue leads), then the larger ask, then the name. With nobody, the list is empty
// and the card says so. Read only.
"use strict";

// Both days arrive as 'YYYY-MM-DD' text (to_char / LEFT in the reads below), never through a Date.
const civil = s => (s == null ? null : String(s).slice(0, 10)) || null;
const DAY = 86400000;
const between = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / DAY);

async function majorNext(query, orgId, today, limit = 3) {
  const P = await import("../../shared/proposalShape.js");
  const C = await import("../../shared/careShape.js");
  const [asks, moves] = await Promise.all([
    query(`SELECT o.donor_id, o.proposal_stage, o.target_amount, to_char(o.expected_close, 'YYYY-MM-DD') AS close_on
             FROM opportunities o JOIN donors d ON d.id = o.donor_id AND d.org_id = o.org_id
            WHERE o.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND o.proposal_stage = ANY(?::text[])`, [orgId, P.OPEN_STAGE_KEYS]),
    query(`SELECT DISTINCT ON (t.donor_id) t.donor_id, t.touch_type, t.title, LEFT(t.due, 10) AS due
             FROM tasks t JOIN care_plans cp ON cp.id = t.care_plan_id AND cp.org_id = t.org_id
                          JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
            WHERE t.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND t.done = 0 AND t.voided_at IS NULL AND NULLIF(t.due, '') IS NOT NULL
            ORDER BY t.donor_id, t.due ASC, t.id`, [orgId]),
  ]);
  const people = new Map();
  const of = id => { if (!people.has(id)) people.set(id, { donorId: id, ask: null, move: null }); return people.get(id); };
  for (const a of asks) {
    const p = of(a.donor_id), cents = Math.round(Number(a.target_amount || 0) * 100);
    // One person, one line: their largest open ask (its stage and close day come with it).
    if (!p.ask || cents > p.ask.cents) p.ask = { cents, stage: a.proposal_stage, stageLabel: (P.PROPOSAL_STAGES.find(s => s.key === a.proposal_stage) || {}).label || a.proposal_stage, closeOn: civil(a.close_on) };
  }
  for (const m of moves) of(m.donor_id).move = { label: C.touchLabel(m.touch_type) || m.title || "Next move", due: civil(m.due) };
  if (!people.size) return [];
  const names = await query(`SELECT id, name, stage FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL`, [orgId, [...people.keys()]]);
  const byId = new Map(names.map(r => [r.id, r]));
  const rows = [...people.values()].filter(p => byId.has(p.donorId)).map(p => {
    const dates = [p.ask && p.ask.closeOn, p.move && p.move.due].filter(Boolean).sort();
    const when = dates[0] || null;
    return { ...p, name: byId.get(p.donorId).name, stage: byId.get(p.donorId).stage || null, when, late: when && when < today ? between(when, today) : 0 };
  });
  rows.sort((a, b) => (a.when && b.when ? (a.when < b.when ? -1 : a.when > b.when ? 1 : 0) : a.when ? -1 : b.when ? 1 : 0)
    || ((b.ask ? b.ask.cents : 0) - (a.ask ? a.ask.cents : 0)) || String(a.name).localeCompare(String(b.name)));
  // FIX-66 item 4: the person's one next move (shared/numbers/nextMove.js). Thank first holds the ask on this card too.
  const top = rows.slice(0, limit), NM = require("../../shared/numbers/nextMove");
  const reads = await NM.readsFor(query, orgId, top.map(r => r.donorId), today);
  return top.map(r => ({
    ...(() => { const m = NM.nextMove({ ...(reads.get(r.donorId) || {}), proposalCents: r.ask ? r.ask.cents : null }); return { held: m.askHeld, heldMove: m.askHeld ? m.move : null, mark: m.mark, moveLine: m.proposalLine }; })(),
    donorId: r.donorId, name: r.name, stage: r.stage,
    askCents: r.ask ? r.ask.cents : null, askStage: r.ask ? r.ask.stageLabel : null, closeOn: r.ask ? r.ask.closeOn : null,
    move: r.move ? r.move.label : null, moveDue: r.move ? r.move.due : null,
    late: r.late, due: r.when,
  }));
}

module.exports = { majorNext };
