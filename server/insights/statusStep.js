// server/insights/statusStep.js · FIX-85. THE PROFILE'S "NEXT:" LINE.
//
// Moved out of routes/profileStatus.js (it was a function inside the route), so the check that reads every person in
// the file (suggestCheck.js) reads the very line the profile shows. The words and the order of the rules are the route's.
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const nextStep = lazy(() => require("../tasks/nextStep"));
const recurringPlans = lazy(() => require("../../shared/numbers/recurringPlans"));
const personHas = lazy(() => require("../core/personHas"));
const stewardStart = lazy(() => require("../../shared/numbers/stewardStart"));
const giftCountFile = lazy(() => require("../../shared/numbers/giftCount"));
const portfolio = lazy(() => require("../auth/portfolio"));
const personAsk = lazy(() => require("./personAsk"));
const nextMove = lazy(() => require("../../shared/numbers/nextMove"));
const holdWords = lazy(() => require("../../shared/numbers/holdWords"));
const mayAsk = lazy(() => require("../../shared/numbers/mayAsk"));
const prospect = lazy(() => require("../wealth/prospect"));
const DS = require("../donors/donorStatus");
const E = require("./engagement");
const fmt = d => DS.dollars(Math.round(Number(d || 0) * 100));

// The next action, in one line, from the same facts WHY-1's journey suggestion
// reads, and the suggested ask from ENGAGE-1 (engagement.suggestedAsk).
async function nextAction(query, orgId, d, today, status, glanceLast, { viewer = null, viewerMaySee = false, result = null, ...late } = {}) {
  // FIX-85: nobody is told to write to, thank or ask someone deceased or do not contact; the card beside this line says why.
  if (d.deceased === true || d.do_not_contact === true) return null;
  const [steps, [sub], score, [unthanked]] = await Promise.all([
    // EDIT-2: the next step is the one rule (server/tasks/nextStep.js), the
    // soonest open step due today or later, else the most overdue, the same
    // step Major gifts, the Top 100 and Home show.
    nextStep().nextStepsFor(query, orgId, [d.id], today, viewer),
    // FIX-85: a plan recorded by staff is a monthly gift running too (recurringPlans.js); its giver was told to be asked back
    query(`SELECT 1 AS y FROM ${recurringPlans().PLANS("?")} p WHERE p.org_id = ? AND p.donor_id = ? AND p.running LIMIT 1`, [today, today, orgId, d.id]),
    personHas().scores(orgId, d.id),
    stewardStart().stewardStartFor(query, orgId).then(since => personHas().read("outreach.drafts", orgId, d.id, () => query(`SELECT 1 AS y FROM thank_you_drafts t ${require("../../shared/numbers/thankBacklog").OF_DRAFT("t", "g", "td")} WHERE t.org_id = ? AND t.donor_id = ? AND ${require("../../shared/numbers/thankBacklog").READY("t", "g", "td")} LIMIT 1`, [orgId, d.id, since]))).catch(() => []),   // FIX-63: a ready draft, the one rule
  ]);
  const lc = status.row ? status.row.lifecycle : null;
  const [{ n: giftCount }] = await query(`SELECT COUNT(*)::int AS n FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND ${giftCountFile().KEPT("g")}`, [orgId, d.id]);
  let step, why, kind = null, idea = false;
  // ONE-MOVE-1: with no open step, the step is the person's one move, the one Home leads with
  const apart = await portfolio().apart(viewer, orgId, [d.id]);   // FIX-232
  const PA = personAsk(), NM = nextMove();
  const pm = (await PA.asksFor(query, orgId, [d.id], today, { result, apart, ...late }).catch(() => ({ asks: new Map() }))).asks.get(d.id) || null;
  // HONEST-15: a gift that waits for a thank-you comes before any ask, with or without a draft made for it; and a first
  // gift under 90 days old gets a note on what it did (shared/numbers/mayAsk.js). FIX-81 item 2: and before any open step
  // that isn't the thank-you (nextMove.js stepLeads), which used to be shown as the next move whatever was owed.
  const hold = (pm && pm.hold) || null; let mark = (pm && pm.mark) || null, housemate = false; const W = holdWords();   // FIX-290: the mark beside the reason
  const open = steps.get(d.id) || null, thread = open && NM.stepLeads(hold, open.label) ? open : null;
  // FIX-24 2c: with no proposal open, the step cannot be "send the proposal", whether it leads or comes after the thank-you.
  let agreed = null, dueWords = null;
  if (open) {
    dueWords = open.due ? ((await import("../../shared/displayDate.js")).displayDate(open.due) || open.due) : null;
    const NA = await import("../../shared/nextStepAgree.js");
    const PS = await import("../../shared/proposalShape.js");
    const [{ n: openProps }] = await personHas().read("programs.proposals", orgId, d.id, () => query(`SELECT COUNT(*)::int AS n FROM opportunities WHERE org_id = ? AND donor_id = ? AND proposal_stage = ANY(?::text[])`,
      [orgId, d.id, PS.OPEN_STAGE_KEYS]), () => [{ n: 0 }]);
    agreed = NA.stepAgainstProposals(open.label, openProps);
  }
  if (thread) {
    step = agreed.changed ? agreed.label : thread.label;
    why = agreed.changed ? agreed.why : !dueWords ? "This is the open next step." : thread.overdue
      ? `This is the open next step, overdue since ${dueWords}.` : `This is the open next step, due ${dueWords}.`;
  }
  const owed = !thread && hold === "thank" ? (await mayAsk().owedFor(query, orgId, [d.id], today, apart)).get(d.id) : null;
  if (!thread && owed) {
    const g = owed.gifts[0], theirs = g.donorId !== d.id;
    kind = "thank"; housemate = theirs; mark = g.mark;   // the mark of whoever the step names
    step = `thank ${theirs ? g.giver : "them"} for their ${DS.dollars(g.cents)} gift`;
    const which = `${owed.gifts.length === 1 ? "That gift isn't" : `${owed.gifts.length} of their gifts, this one the newest, aren't`} thanked`;
    why = W.orMarked(mark, `${which} yet. A thank-you comes before any new ask.`, `${which}.`);
  }
  else if (!thread && !unthanked && pm && pm.move) {
    const how = pm.move.item.how || {};
    kind = pm.move.kind;
    step = `${String(how.channel || "reach out").toLowerCase()} (${pm.move.title})`;
    why = pm.move.why;
  }
  else if (thread) { /* the open step stands */ }
  else if (hold === "check") { step = "confirm the amount of their largest gift"; why = W.holdWords("check", mark); }
  else if (unthanked) { step = `thank them for their ${glanceLast ? fmt(glanceLast) + " " : ""}gift`; why = "Their latest gift has a thank-you waiting to be sent."; }
  else if (hold === "coming") { step = "wait for the gift on its way"; why = W.orMarked(mark, "It is saved with a day that hasn't come. Thank them when it arrives, before asking for more.", "It is saved with a day that hasn't come. Thank them when it arrives."); }   // FIX-92
  else if (mayAsk().isMarked(hold)) { idea = true; step = mayAsk().MARKED_STEP; why = mayAsk().markedWhy(hold); }   // FIX-159
  else if (hold === "wait") { step = "send a short note on what their first gift did"; why = mayAsk().NOTE_WHY; }
  else if (hold === "asked") { step = "follow up on the ask you made"; why = await mayAsk().askedWhy(query, orgId, [d.id], today); }
  // FIX-85: from here down nothing is due (Next move, Home and Atlas say so), so this is an idea for the next time they
  // are in touch and is worded as one. A running monthly gift comes first: its giver is never "lapsed" while it goes through.
  // Somebody drifting is not here: that is Drift's move, the same one Home shows (requestMoves.js).
  else if ((idea = true) && sub) { step = "thank them for giving every month"; why = "They have a monthly gift running."; }
  else if (lc === "lapsed") { step = "ask them back"; why = DS.LIFECYCLES.lapsed.sentence; }
  else if (lc === "new" && giftCount === 1) { step = "ask for a second gift"; why = "Their first gift was in the last 12 months and they have not given again."; }
  else if (viewerMaySee && score && Number(score.generosity) >= 80)   // ACCESS-4: Giving strength follows the Major gifts tick
  { step = "invite them to a visit"; why = "Their giving puts them among your most generous (generosity 80 or more)."; }
  else if (giftCount >= 2) { step = "ask about monthly giving"; why = "They have given more than once and do not give monthly yet."; }
  else if (giftCount === 1) { step = "ask for a second gift"; why = "They have given once."; }
  else { step = "get to know them"; why = "They have not given yet."; }
  // PROSPECT-1 — screening results move the ask only for a viewer who may see them.
  const P = prospect();
  // WIRE-1 addendum: the ask beside "ask about monthly giving" is a MONTHLY
  // amount sized from their own year, and says "a month"; every other ask is
  // one gift. Same function, one rule (engagement.suggestedAsk).
  const monthly = step === "ask about monthly giving";
  // ONE-MOVE-1: the ask is the move's (Home's), whatever the step; engagement's only when there is no move
  const moveAsk = pm ? pm.ask : null;
  const ask = moveAsk ? moveAsk : (!pm && giftCount > 0) ? await E.suggestedAsk(query, orgId, d.id,
    { monthly, apart, ...(viewerMaySee ? { screening: (await P.latestScreening(orgId, [d.id])).get(d.id) || null } : {}) }) : null;
  if (open && !thread) why = `${why} After that: ${String(agreed.changed ? agreed.label : open.label).trim().replace(/[.!?]+$/, "")}${dueWords ? `, ${open.overdue ? "was due" : "due"} ${dueWords}` : ""}.`;
  const said = String(step).trim().replace(/[.!?]+$/, "");
  const text = (idea ? `Nothing is due now. When you are next in touch, ${said}.` : `Next: ${said}.`) + (ask && ask.noAsk ? (idea && hold === "quiet" ? "" : ` ${housemate && mark ? W.NO_ASK[mark] : ask.sentence}`) : ask && ask.collect ? ` ${String(ask.sentence).replace(/[.!?]+$/, "")}.` : ask ? ` Suggested ${ask.monthly ? "ask" : "one-time ask"}: ${DS.dollars(ask.askCents)}${ask.monthly ? " a month" : ""}.` : "");
  return { step, text, why, kind, idea, typed: !!thread, ask: ask ? { cents: ask.askCents, monthly: !!ask.monthly, sentence: ask.sentence, screening: !!ask.screening, noAsk: !!ask.noAsk, collect: !!ask.collect, fromMove: ask.from === "move", kind: ask.kind || null, gift: ask.gift || null } : null };
}

module.exports = { nextAction };
