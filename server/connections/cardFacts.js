// server/connections/cardFacts.js · CONNECT-5 item 6. THE FOUR THINGS EVERY CONNECTION CARD SAYS, FROM ONE FUNCTION.
//
//   1  set up, or the step that is missing                 shape.state, shape.step
//   2  the last thing that moved: how many, and when       shape.last
//   3  what moved in the last 30 days                      card.proof.moved30 (proof.js), footing to its rows
//   4  the "Same gift?" questions waiting for an answer    shape.questions
// and how to disconnect it, with what is kept. honest.js connectionsFor puts it on every card, so Settings, the panel,
// Finance, Home and setup say the same words (shared/connectionCard.js has them).
//
// Also here: what is waiting for Xero and why it can't go (the QuickBooks twin is honest.js qboFacts).
"use strict";
const { shapeOf } = require("../../shared/connectionCard.js");

const n = x => Number(x || 0).toLocaleString("en-US");

// A reason that says the card needs a look, but doesn't stop anything from moving.
function stops(card, reasons, waiting) {
  return reasons.filter(r => !(r === "giving pages off" && card.readsHistory) && !(r === "auto-sync off" && !waiting)
    && r !== "nothing sent yet" && r !== "example data"
    && r !== "connecting turned off");   // nobody new can sign in today; the sign-in that is held still reads
}
// The step behind a reason no flow names one for.
const STEP = [[/no sign-in held/, "Connect it again"], [/^not read since|never read|last check failed/, "Check now"]];

const keeps = card => {
  const gifts = "Every gift it brought in stays in Steward.";
  if (card.kind === "bookkeeping") return `Steward stops sending. What it already sent stays in ${card.label}, and your gifts stay in Steward.`;
  if (card.kind === "email_marketing") return `Steward stops reading ${card.label}. The people, campaigns and opt-outs it brought in stay in Steward.`;
  if (card.kind === "own_stripe" && !card.takesGifts) return `Steward stops reading your Stripe history. ${gifts}`;
  if (card.kind === "own_stripe") return "Your giving pages stop taking gifts until you connect it again. Every gift already taken stays in Steward, "
    + "and monthly gifts already running in Stripe keep running and still arrive here.";
  if (card.kind === "pos") return `Steward stops reading ${card.label}. Every sale and gift it brought in stays in Steward.`;
  return `Steward stops reading ${card.label}. ${gifts}`;
};
// What Disconnect on this card calls, and what it says first. Null: there is nothing to disconnect (a file tool).
function disconnectOf(card) {
  if (!card.connected || card.kind === "statements" || card.mode === "file") return null;
  const id = encodeURIComponent(card.id);
  const call = card.kind === "bookkeeping" ? ["POST", `/bookkeeping/${id}/disconnect`]
    : card.kind === "email_marketing" ? ["POST", `/oauth/${encodeURIComponent(card.oauthProvider)}/disconnect`]
    : card.kind === "own_stripe" ? (card.takesGifts ? ["POST", "/stripe/disconnect"] : card.readsHistory ? ["DELETE", `/giving-sources/${encodeURIComponent(card.parts.find(p => p.key === "history").id)}`] : null) : ["DELETE", `/giving-sources/${id}`];
  return call && { method: call[0], path: call[1], title: card.kind === "own_stripe" && card.takesGifts ? "Turn off gifts on your giving pages?" : `Disconnect ${card.label}?`, keeps: keeps(card) };
}

// `act` is proof.js realActivity for this card; `sent` is the last day's count for a books connection.
function lastOf(card, act, stamp) {
  const at = card.proof && card.proof.last ? card.proof.last.at : null;
  if (!at) return null;
  const count = card.kind === "email_marketing" ? Number(card.lastUpdatedCount) || 0 : card.kind === "bookkeeping" ? (card.lastSentCount ?? null) : act ? act.lastN : null;
  const [one, many] = card.kind === "email_marketing" ? ["record updated", "records updated"] : card.kind === "bookkeeping" ? ["gift sent", "gifts sent"]
    : card.kind === "own_stripe" && !(act && act.history) ? ["gift taken", "gifts taken"] : ["gift read", "gifts read"];
  return { at, count, words: count == null ? stamp(at) : `${n(count)} ${count === 1 ? one : many} ${stamp(at)}` };
}

function cardShape(card, { act = null, stamp, waiting = 0 }) {
  const why = stops(card, card.reasons || [], waiting);
  const flow = card.flow || {};
  const held = card.firstRead === "waiting" || card.firstRead === "importing" || card.needsLocations || (card.kind === "bookkeeping" && waiting > 0 && flow.state !== "working");
  const last = lastOf(card, act, stamp);
  const stopped = !!held || why.length > 0;
  const found = STEP.find(([re]) => why.some(r => re.test(r)));
  const step = flow.step && flow.step.to ? flow.step : found ? { label: found[1], to: { section: "connections", focus: card.kind === "own_stripe" ? "stripe" : card.provider } } : null;
  return shapeOf({ connected: !!card.connected, last, stopped, step, sentence: flow.sentence || card.sentence || "", questions: card.questions, disconnect: disconnectOf(card) });
}

// ── XERO: what is waiting to go, and what is stopping it ───────────────────────────────────────
async function xeroFacts(query, orgId) {
  const XS = require("../finance/xeroSync");
  const [c] = await query("SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='xero' AND status <> 'disconnected'", [orgId]);
  if (!c) return null;
  const [o] = await query("SELECT xero_auto_sync FROM orgs WHERE id=?", [orgId]);
  const map = XS.readMapping(c), since = XS.startDateOf(c, map);
  const q = XS.pendingRowsSql(orgId, since);
  const rows = await query(q.sql, q.args), gaps = await XS.mappingGaps(orgId, map), ever = await XS.sentSummary(orgId, c.realm_id);
  return { autoSync: !!(o && o.xero_auto_sync === true), pendingCount: rows.length, pendingCents: rows.reduce((t, r) => t + Number(r.cents || 0), 0),
    gapFunds: gaps.funds || [], noDeposit: gaps.bankAccount === false, noMatch: !!map.otherTenant, sentEver: ever.gifts > 0, lastSentAt: ever.lastAt,
    figureSource: { key: "xero-pending", params: { since } } };
}

module.exports = { cardShape, disconnectOf, xeroFacts };
