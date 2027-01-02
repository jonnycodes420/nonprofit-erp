// server/insights/nextMoveOf.js · ATLAS-10 item 2. ONE NEXT MOVE FOR A PERSON.
//
// The profile's "Next move" (GET /insights/donor/:id) and Atlas's brief read it here, so Atlas
// never says "There is no next step planned for Priya" while her profile shows "Call Priya, ask
// $5,000". The move is the first card item, by rank, that names the person (insights.js
// nextMoveFor), never for someone marked deceased or do not contact, and never a pledge collection for a pledge
// that is no longer open (PLEDGES-2).
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const personHas = lazy(() => require("../core/personHas"));
const portfolio = lazy(() => require("../auth/portfolio"));
const thankFirst = lazy(() => require("./thankFirst"));
const requestMoves = lazy(() => require("./requestMoves"));
const afterMove = lazy(() => require("./afterMove"));
const D = require("./insightsData");
const MA = require("../../shared/numbers/mayAsk"), W = require("../../shared/numbers/holdWords");

// { preparing, result, move, after, unit } for `donorId` as of `asOf` (YYYY-MM-DD). `opts` go to insightsFor.
async function nextMoveOf(query, orgId, donorId, asOf, opts = {}) {
  const d = await personHas().live(orgId, donorId);   // SAFE-7: an erased person has no next move
  if (!d || d.erased_at != null) return { missing: true };
  const got = opts.result ? { result: require("./peopleParts").fromWhole(opts.result, [d.id]) } : await D.insightsForPeople(orgId, asOf, [d.id], opts);   // LOAD-2: this person's part, not the org's answer
  // ATLAS-13 item 3: the rail's Next step doesn't wait on Insights, so the brief doesn't either.
  if (got.preparing) return { preparing: true, got, deceased: d.deceased === true, ...(opts.withStep ? { step: await railStep(orgId, d.id, opts.viewer) } : {}) };
  const r = got.result, apart = await portfolio().apart(opts.viewer, orgId, [d.id]), alone = !!apart && (await apart.andCounted(new Map([[d.id, require("./personAsk").countedFor(r, d.id)]]))).has(d.id);   // FIX-232: read on their own
  const own = m => (alone && m && ((m.item && m.item.ids) || []).some(id => id !== d.id) ? null : m);
  const quiet = d.deceased !== true && d.do_not_contact === true;   // FIX-73 item 2: nobody is told to write to, thank or ask them
  let move = d.deceased === true || quiet ? null : own(r.moveOf(d.id));
  if (move && move.item && move.item.pledgeId) {
    // ONE-MOVE-1: a pledge whose person is in the trash drives nobody's move (until the stored answer rebuilds)
    const [live] = await query("SELECT p.status FROM pledges p JOIN donors pd ON pd.id = p.donor_id AND pd.org_id = p.org_id WHERE p.id=? AND p.org_id=? AND pd.deleted_at IS NULL AND pd.erased_at IS NULL", [move.item.pledgeId, orgId]);
    if (!live || live.status !== "open") move = null;
  }
  // ONE-MOVE-1 item 2: a move made from the household's giving says so on each member, and names only the living
  if (move && move.item && (move.item.ids || []).length > 1) {
    const here = new Set((await query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL AND erased_at IS NULL", [orgId, move.item.ids])).map(r => r.id));
    const ids = move.item.ids.filter(id => here.has(id));   // in the move's own order, never the one the database hands back, which can change between two reads
    if (!ids.includes(d.id)) move = null;
    else if (ids.length > 1) move = { ...move, household: { ids, sentence: "A household move: it comes from the giving of everyone in the household, not only this person's." } };
  }
  // HONEST-15 item 1: a gift of theirs waits for a thank-you, so that is the move: the profile's thank-you line says it
  // (afterMove), read from the rows now. Inside the ninety days after a thanked first gift, only a move that asks nothing stands.
  // HONEST-16: an amount nobody has confirmed is the step, whatever else there is to say.
  const holds = await MA.holdsFor(query, orgId, [d.id], asOf, apart), hold = holds.get(d.id) || null, mark = W.markOf(holds, d.id);   // FIX-290: the mark beside the reason
  if (move) {
    if (hold === "check" || hold === "thank" || move.kind === "thank" || !thankFirst().allowed(move.kind, hold)) move = null;
  }
  // FIX-85: nothing stored, so what Home adds when it is read: Drift, and a guest who came and didn't give (requestMoves.js)
  // NEWYEAR-1: those are moves on Home's deck, and a move on the deck comes before a card that isn't (records to link),
  // as insights.js pickMove says: Home named the drift while the profile named only the link.
  if ((!move || !require("./insights").onDeck(move.kind)) && d.deceased !== true && !quiet && hold !== "check" && hold !== "thank") {
    const late = (await requestMoves().requestMoves(query, orgId, [d.id], asOf, opts).catch(e => { console.error("[next move] today's moves:", e.message); return new Map(); })).get(d.id);
    if (own(late) && thankFirst().allowed(late.kind, hold)) move = late;
  }
  move = thankFirst().markedMove(move, mark);
  // THANKS-1 item 4: with no move, the step the rules still give (thank the newest gift), or why none.
  const unit = alone ? null : r.unitOf(d.id);
  // MONEY-3 item 6 (W151): for someone marked deceased the line says why nothing is suggested, never "thank them".
  const after = d.deceased === true ? { deceased: true, why: "Marked deceased: Steward suggests no thank-you, ask or touch for them. Their giving history stays." }
    : quiet ? { doNotContact: true, why: "Marked do not contact: Steward drafts nothing to send them and suggests no thank-you, ask or touch. Keep a note, or give yourself a task." }
    : hold === "check" ? { why: require("../donors/giftConfirm").checkStep(mark) }
    : !move ? await afterMove().afterMove(query, orgId, unit ? unit.ids : [d.id], d.id, mark) : null;
  // FIX-85: an ask on record is why nothing new is suggested, and the day it was made
  if (after && !after.thank && hold === "asked") { after.asked = true; after.why = await require("../../shared/numbers/mayAsk").askedWhy(query, orgId, unit ? unit.ids : [d.id], asOf); }
  if (after && !after.thank && hold === "coming") after.why = W.holdWords("coming", mark);   // FIX-92 item 3
  if (after && !after.thank && MA.isMarked(hold)) after.why = `When you are next in touch, ${MA.MARKED_STEP}. ${MA.HOLD_WORDS[hold]}`;   // FIX-159
  // ONE-MOVE-1 item 2: another household member's gift is named as theirs, never thanked in this person's name
  if (after && after.giverId && after.giverId !== d.id) after.household = { line: `Household: thank ${after.giver || "them"} for the ${after.amount} gift on ${after.day}.`,
    note: `The gift is ${after.giver || "another household member"}'s. It shows here because you are in one household.` };
  // ATLAS-13 item 3: the profile rail's Next step (GET /threads?donorId, the one composer), so Atlas's brief,
  // the rail and the main column's Next move are read from one place and can't disagree.
  const step = opts.withStep ? await railStep(orgId, d.id, opts.viewer) : undefined;
  return { got, result: r, move, after, unit, deceased: d.deceased === true, ...(opts.withStep ? { step } : {}) };
}

// The first open item the profile rail shows as its Next step: { label, due, kind, overdue } or null.
async function railStep(orgId, donorId, viewer = null) {
  const out = await require("../tasks/routes").composeThreads(orgId, { donorId, scope: "all", viewer }).catch(e => { console.error("[next move] rail step:", e.message); return null; });
  const it = out && Array.isArray(out.list) ? out.list[0] : null;
  return it && it.nextStep && it.nextStep.label ? { label: String(it.nextStep.label), due: it.nextStep.due || null, kind: it.kind || null, overdue: !!it.overdue } : null;
}

module.exports = { nextMoveOf, railStep };
