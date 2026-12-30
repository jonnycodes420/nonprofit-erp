// shared/numbers/nextMove.js · FIX-66 item 4. ONE NEXT MOVE FOR A PERSON, ON EVERY SURFACE.
//
// Jarvis, 17 to 18 Dec: Home said "thank first" for Margaret Chen's unthanked $15,000 gift while Major Gifts showed
// "Asked $25,000" for her, and that ask was below her $40,000 of the last twelve months. A profile (Fenwick's) showed
// two Next lines. Each surface decided for itself. The rule, once, read by Home, Major Gifts (proposals and the
// portfolio), the profile, This week's five and Atlas:
//   1. "check": a gift nobody has confirmed (shared/numbers/mayAsk.js hold "check") is the move.
//   2. "thank": a gift owed thanks (mayAsk.js OWED) above the org's thank line is the move. The line is the backlog's
//      own rule: every gift owed thanks, so `thankOverCents` is 0 unless a caller passes one.
//   3. Any ask is held while 1 or 2 stands: a suggested ask is not shown, and a proposal a person entered keeps its
//      amount but says to thank first, never shown as the move.
//   4. An ask is never below the person's last twelve months of giving. A suggested ask is raised to it; a proposal
//      a person entered below it is never changed, and says so in one sentence.
// nextMove is pure; readsFor below reads the hold (mayAsk.holdsFor) and the twelve months for many people at once.
"use strict";

const usd = c => { const v = Math.round(Number(c) || 0) / 100; return "$" + v.toLocaleString("en-US", v % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {}); };

const THANK_LINE = "Thank them first: a gift of theirs isn't thanked yet. No ask until the thank-you is sent.";
const CHECK_LINE = "Confirm the amount first: a gift of theirs is far larger than usual and nobody has confirmed it. No ask until then.";
const ASKED_LINE = "An ask is already on record in the last ninety days. Follow up on that one before suggesting another.";
const COMING_LINE = "A gift of theirs is on its way. Let it arrive, and thank them for it, before asking for more.";
const MARKED_LINE = "No ask: they are marked do not ask for money.";
const MARKED_HOME_LINE = "No ask: someone in their household is marked do not ask for money.";
const WAIT_LINE = "Show them what their first gift did: no ask until it is ninety days old.";

const QUIET_LINE = "No ask is suggested for them right now.";   // FIX-232 (mayAsk.js "quiet")
const isMarked = hold => hold === "marked" || hold === "marked_home" || hold === "quiet", markedLine = hold => (hold === "quiet" ? QUIET_LINE : hold === "marked_home" ? MARKED_HOME_LINE : MARKED_LINE);   // FIX-159

// person: { hold: a mayAsk.js reason ("check" | "thank" | "coming" | "marked" | "marked_home" | "wait" | "asked") or null, owedCents (the gifts owed thanks, in all; optional),
//   askCents (a suggested ask, or null), proposalCents (an ask a person entered, or null), last12Cents }
// opts: { thankOverCents = 0 }
// -> { move: "check" | "thank" | "coming" | "marked" | "marked_home" | "wait" | "asked" | "ask" | null, askHeld, askCents, raised, line, proposalLine }
function nextMove(person, { thankOverCents = 0 } = {}) {
  const p = person || {};
  const last12 = Math.max(0, Math.round(Number(p.last12Cents) || 0));
  const owedOver = p.hold === "thank" && (p.owedCents == null || Number(p.owedCents) > thankOverCents);
  const move = p.hold === "check" ? "check" : owedOver ? "thank" : p.hold === "coming" ? "coming" : isMarked(p.hold) ? p.hold : p.hold === "wait" ? "wait" : p.hold === "asked" ? "asked" : p.askCents != null ? "ask" : null;
  const askHeld = move === "check" || move === "thank" || move === "coming" || isMarked(move) || move === "wait";   // FIX-92: a gift on its way holds the card's ask as a new giver's ninety days do
  const suggested = p.askCents == null ? null : Math.round(Number(p.askCents) || 0);
  // FIX-85: an ask on record holds a new suggested amount, never the proposal a person entered (it may be that very ask)
  const askCents = askHeld || move === "asked" || suggested == null ? null : Math.max(suggested, last12);
  const raised = askCents != null && askCents > suggested;
  const proposal = p.proposalCents == null ? null : Math.round(Number(p.proposalCents) || 0);
  const below = proposal != null && last12 > 0 && proposal < last12;
  const line = move === "check" ? CHECK_LINE : move === "thank" ? THANK_LINE : move === "wait" ? WAIT_LINE : move === "asked" ? ASKED_LINE : move === "coming" ? COMING_LINE : isMarked(move) ? markedLine(move)
    : askCents != null ? `Ask ${usd(askCents)}${raised ? `: never below their last twelve months, ${usd(last12)}` : ""}.` : null;
  const proposalLine = proposal == null ? null
    : [askHeld ? (move === "check" ? CHECK_LINE : move === "thank" ? THANK_LINE : move === "coming" ? COMING_LINE : isMarked(move) ? markedLine(move) : WAIT_LINE) : null,
       below ? `This ask of ${usd(proposal)} is below their last twelve months of giving, ${usd(last12)}.` : null].filter(Boolean).join(" ") || null;
  return { move, askHeld, askCents, raised, last12Cents: last12, line, proposalLine };
}

// FIX-81 item 2 (fleet: three people with an unthanked gift whose profile's next move was an open step, "Check in on the
// ask"). An open step is the next move unless the person is held for a thank-you or an amount to confirm: then that comes
// first, unless the step is itself the thank-you. The step stays open and is said as what comes after.
const isThankStep = label => /\bthank/i.test(String(label || ""));
const stepLeads = (hold, label) => !!label && !(hold === "check" || (hold === "thank" && !isThankStep(label)));

// The suggested ask raised to the last twelve months: what every ask suggestion reads.
// The floor is the last twelve months rounded UP to a whole dollar, so an ask never reads "$375.50" and is never below them.
const floorAsk = (askCents, last12Cents) => (askCents == null ? null : Math.max(Math.round(Number(askCents) || 0), Math.ceil(Math.max(0, Math.round(Number(last12Cents) || 0)) / 100) * 100));

// The last twelve months: gifts that count (money.js MONEY) dated in the 365 days up to `today`, per person.
async function last12For(query, orgId, ids, today) {
  const { MONEY, LIVE } = require("./money");
  if (!ids.length) return new Map();
  const rows = await query(
    `SELECT g.donor_id AS id, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${LIVE("d")} AND ${MONEY("g")}
        AND LEFT(g.date, 10) > to_char(?::date - 365, 'YYYY-MM-DD') AND LEFT(g.date, 10) <= ?
      GROUP BY g.donor_id`, [orgId, ids, today, today]);
  return new Map(rows.map(r => [r.id, Number(r.cents) || 0]));
}
// donorId -> { hold, last12Cents } for every id, so a surface calls nextMove({ ...readsFor(id), askCents | proposalCents }).
async function readsFor(query, orgId, donorIds, today = null, apart = null) {
  const ids = [...new Set((donorIds || []).filter(Boolean).map(String))];
  const out = new Map();
  if (!ids.length) return out;
  const MA = require("./mayAsk");
  const day = today || await (async () => { const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]); return require("./orgTime").orgToday(o || {}); })();   // ORG_TZ_SEAM_OK
  const [holds, last12] = await Promise.all([MA.holdsFor(query, orgId, ids, day, apart), last12For(query, orgId, ids, day)]);
  for (const id of ids) out.set(id, { hold: holds.get(id) || null, last12Cents: last12.get(id) || 0 });
  return out;
}

module.exports = { nextMove, stepLeads, isThankStep, floorAsk, readsFor, last12For, THANK_LINE, CHECK_LINE, WAIT_LINE, ASKED_LINE, COMING_LINE, isMarked, markedLine };
