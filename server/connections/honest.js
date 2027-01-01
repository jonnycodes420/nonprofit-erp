// server/connections/honest.js · HONEST-1 item 1. THE CARDS, EACH WITH ITS ONE STATUS.
//
// GET /connections (Settings, Connections), Home's connection lines and Finance's QuickBooks line
// all come through connectionsFor, so the badge, the detail and Home read the same `flow` from
// ./status.js and can never disagree. The facts status.js needs beyond the card (what is waiting
// for QuickBooks and why, whether a provider can be connected on this deployment) are read here,
// each from the function the rest of the product already uses for it.
"use strict";

const { buildConnectionCards } = require("./cards");
const { flowOf, summarize } = require("./status");
const { STATE_WORDS: SW } = require("../../shared/connectionCard.js");
const W = require("../../shared/connectionWords.js");   // HONEST-5: one word per connection

// Whether a provider can be connected on this deployment at all: its OAuth app is configured and
// not held back. The same test as GET /oauth/status, so a card and its Connect button agree.
// `setUpOnly` leaves the hold out (BOOKS-1): closing new sign-ins to Xero stops nobody who is already connected.
async function oauthReadiness({ setUpOnly = false } = {}) {
  const O = await import("../../shared/oauth.js");
  const { oauthEnv } = require("../shared/oauthFlow");
  const out = {};
  for (const key of O.PROVIDER_KEYS) {
    if (O.PROVIDERS[key].held && !setUpOnly) { out[key] = false; continue; }
    const { values } = oauthEnv(key, O.ENV_VARS);
    out[key] = !!(values.clientId && values.clientSecret && values.redirectUri);
  }
  return out;
}

// HONEST-3 item 1: every card also carries `reasons` (what stops it working today), `checks` (the
// daily check's last three runs with their counts) and `badge`, from server/connections/checks.js.
// The Settings card, the panel, the tiles and FlowWord all draw the badge; none decides one.
// `skipChecks` is the daily check itself, which reads the cards before it writes a run.
async function connectionsFor(deps, orgId, { now = null, skipChecks = false } = {}) {
  const CK = require("./checks");
  const body = await buildConnectionCards(deps, orgId);
  const today = deps.orgToday(await deps.orgTz(orgId));                // ORG_TZ_SEAM_OK
  const ready = await oauthReadiness(), setUp = await oauthReadiness({ setUpOnly: true });
  // FIX-76 item 2: every QuickBooks and Xero card, set up or not (a QuickBooks held for the org has its own words).
  const needsQbo = body.cards.some(c => c.kind === "bookkeeping" && c.provider === "quickbooks" && !c.heldForOrg && c.sends !== false);
  const SM = require("./stripeMoney"), UNREC = require("../core/unrecordedCharges");   // FIX-92 item 2
  const [org] = await deps.query("SELECT org_kind, qbo_auto_sync, qbo_sync_enabled, xero_auto_sync, timezone, stripe_money, " + UNREC.OPEN_FACTS("orgs") + " AS stripe_open FROM orgs WHERE id=?", [orgId]);
  // What waits for the books and why: server/finance/booksFacts.js, for QuickBooks and Xero alike (CONNECT-5).
  const BF = require("../finance/booksFacts");
  const qbo = needsQbo ? await BF.qboFacts(deps.query, orgId, org) : null;
  const demo = require("../orgs/orgKind").isDemoOrg(org);   // HONEST-2 item 1: a demo's connections are examples
  const checks = skipChecks ? {} : await CK.recentChecks(deps.query, orgId, 3, { now });
  // HONEST-4 item 1: each card's proof (its last real activity, what moved in 30 days), from its own rows.
  const PF = require("./proof"), CF = require("./cardFacts");
  const read = await PF.realActivity(deps.query, orgId), act = { ...read };
  const EM = require("./everMoved"), ever = await EM.everMoved(deps.query, orgId);   // FIX-89 item 2
  const xero = body.cards.some(c => c.kind === "bookkeeping" && c.provider === "xero" && !c.heldForOrg && c.sends !== false) ? await BF.xeroFacts(deps.query, orgId, org) : null;
  // The one Stripe card is two halves: its last activity is the later of the two.
  const hist = body.cards.map(c => c.historySourceId).find(Boolean);
  if (hist && act[hist]) act.own_stripe = PF.laterOf(act.own_stripe, { ...act[hist], history: true });   // CONNECT-5: the card names which half
  // FIX-93 review: the "people deleted since" line counts the same connections its list opens (connectionGifts.js cardSources).
  const stripes = (body.cards.find(c => c.id === "own_stripe") || {}).lineSources || [];
  const removed = stripes.reduce((t, id) => t + ((read[id] || {}).removed || 0), 0);
  if (removed) act.own_stripe = { at: null, n: 0, realN: 0, lastN: 0, ...act.own_stripe, removed };
  const tz = (org && org.timezone) || "America/New_York";
  for (const card of body.cards) {
    const oauthReady = card.oauthProvider ? (card.connected ? setUp : ready)[card.oauthProvider] !== false : null;
    // HONEST-15 item 5: "The last gift came through yesterday" stood beside "Last gift read Dec 16, 4:52 AM" on Dec 16: the
    // words counted from the gift's own day, the stamp from when Steward read it. One card, one event: when the newest gift
    // was read on its day or the day after, "came through" is the day it was read. A bulk read of old gifts keeps the gift's day.
    card.cameDay = PF.cameDay(card, act[card.id] || null, { tz });
    if (card.cameDay) {
      // FIX-76 item 2: the silence counts from the same day the stamp says, so a card never holds two last-activity times.
      card.silentDays = Math.max(0, require("../../shared/numbers/orgTime").daysBetween(card.cameDay, today));
      if (card.status === "quiet" && card.quietAfterDays != null && card.silentDays <= card.quietAfterDays) {
        card.status = "healthy";
        card.sentence = `The last gift through it arrived today.${card.rhythmSentence ? " " + card.rhythmSentence : ""}`;
      }
      card.sentence = PF.arrivedOn(card.sentence, card.cameDay, today);
    }
    const isQbo = card.kind === "bookkeeping" && card.provider === "quickbooks";
    const books = isQbo ? qbo : card.provider === "xero" ? xero : null;
    card.movedBefore = EM.movedBefore(card, ever, books);
    // every sentence on the card that says it, wherever it was written (shared/connections.js)
    if (card.movedBefore) for (const [at, k] of [[card, "sentence"], [card, "rhythmSentence"], [card.rhythm, "sentence"]])
      if (at && at[k]) at[k] = String(at[k]).replace("Nothing has come through it yet.", "No gift on file came through it.");
    card.removedWords = PF.removedWords(act[card.id] || null);   // FIX-86 item 3
    // FIX-92 item 2: what Stripe itself says is moving, and the charges nobody has recorded or dismissed (Finance's list).
    if (card.kind === "own_stripe" && card.connected && !demo) {
      const left = (org && org.stripe_open) || {}, m = SM.movingOf(org && org.stripe_money, { today, openDay: left.last, tz });
      card.openCharges = left.n ? { n: Number(left.n), cents: left.cents, first: left.first } : null;
      if (m.moving) {
        card.money = { ...m, removed: !!((act[card.id] || {}).removed || ever.has(EM.REMOVED)) };
        // Quiet is about gifts. With money moving the card says when the last gift came, and never that nothing moves.
        if (card.status === "quiet") { card.status = "healthy"; card.sentence = PF.arrivedOn("The last gift through it arrived today.", card.cameDay || card.lastGiftDate, today); }
      }
    }
    card.flow = flowOf(card, { today, books, demo, oauthReady, tz });
    card.reasons = CK.reasonsOf(card, { tz, demo, oauthReady, now, books, autoSync: isQbo ? org && org.qbo_auto_sync === true : books ? books.autoSync : null });
    if (isQbo && skipChecks) Object.defineProperty(card, "_qbo", { value: qbo, enumerable: false });
    if (books && !isQbo && skipChecks) Object.defineProperty(card, "_qbo", { value: books, enumerable: false });
    card.checks = checks[card.id] || [];
    card.proof = PF.proofOf(card, { demo, act: act[card.id] || null, tz });
    card.example = !!(card.proof && card.proof.example);
    if (card.example && card.flow) card.flow = { ...card.flow, example: true };
    card.badge = CK.badgeOf(card, { tz, reasons: card.reasons, checks: card.checks, now, example: card.example });
    // CONNECT-5 item 6: the one card shape, and its words on the badge every screen draws.
    card.shape = CF.cardShape(card, { act: act[card.id] || null, stamp: at => PF.stampWords(at, tz), waiting: books ? books.pendingCount : 0 });
    if (!card.example && card.badge && card.badge.state !== "file" && card.badge.state !== "unavailable") {
      const reason = card.shape.label === SW.sign_in.label ? null : card.badge.reason;   // FIX-93: the label is the reason
      card.badge = { ...card.badge, reason, label: card.shape.label, words: reason ? `${card.shape.label} · ${reason}` : card.shape.label, definition: card.shape.definition };
      if (card.flow) card.flow = { ...card.flow, label: card.shape.label };
    }
    wordOf(card);
  }
  // HONEST-4 item 6: a 30-day figure that moved since the last check says why.
  if (!skipChecks) {
    const why = await require("./weekWhy").monthWhys(deps.query, orgId, body.cards, { now: now || new Date() }).catch(() => ({}));
    for (const card of body.cards) if (why[card.id] && card.proof) card.proof.moved30.why = why[card.id];
  }
  const sum = summarize(body.cards);
  const header = headerOf(body.cards);
  // HONEST-3 item 2: when a connection needs someone, whether anyone will be emailed about it.
  const alertReach = sum.counts.needs_you && !skipChecks ? await require("./alertReach").alertReach(deps.query, orgId) : null;
  const apiDoor = await require("./apiSameGift").facts(deps.query, orgId);   // FIX-110: the API keys and Zapier cards are the page's own
  return { ...body, demo, flowCounts: sum.counts, flowSentence: sum.sentence, alertReach, header, apiDoor };
}

// HONEST-5 item 1: a card's one word. An example (the demo's rows, or sample rows) says "Example data"
// and its story, and nothing on it says Connected: not its own sentence (cards.js wrote "Connected.
// Nothing has been sent this month yet." on the demo's QuickBooks), not its flow, not its proof.
// `word` is what the header, Home's rail and every list read: { bucket, label, sentence }.
function wordOf(card) {
  if (card.example) {
    card.sentence = W.exampleWords(card.flow ? card.flow.sentence : card.sentence);
    const head = card.flow && card.flow.head ? W.exampleWords(card.flow.head) : null;
    if (card.flow) card.flow = { ...card.flow, label: W.EXAMPLE_LABEL, sentence: card.sentence, head: head || card.flow.head, step: null,
      ...(card.flow.parts ? { parts: head === card.flow.head ? card.flow.parts : require("./status").exampleOf(card.flow, head) } : {}) };
  }
  const file = require("./checks").isFileCard(card) && !!card.connected;
  const bucket = W.bucketOf({ badgeState: card.badge ? card.badge.state : null, flowState: card.flow ? card.flow.state : null,
    status: card.connected ? null : "not_connected", file });
  card.word = { bucket, label: card.badge && card.badge.words ? card.badge.words : card.flow ? card.flow.label : "",
    sentence: card.flow ? card.flow.sentence : card.sentence || "",
    last: card.proof ? card.proof.lastWords : null };
  return card.word;
}

// HONEST-5 item 3: the header counts every connection by its one word, and each number names its cards.
function headerOf(cards) {
  const counts = Object.fromEntries(W.BUCKETS.map(b => [b, 0]));
  const ids = Object.fromEntries(W.BUCKETS.map(b => [b, []]));
  for (const c of cards) { const b = (c.word && c.word.bucket) || "off"; counts[b]++; ids[b].push(c.id); }
  return { counts, ids, sentence: W.headerWords(counts), definitions: Object.fromEntries(W.BUCKETS.map(b => [b, W.BUCKET_WORDS[b].definition])) };
}

module.exports = { connectionsFor, oauthReadiness, wordOf, headerOf };
