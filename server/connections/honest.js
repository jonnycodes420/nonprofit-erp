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
const W = require("../../shared/connectionWords.js");   // HONEST-5: one word per connection

// QuickBooks: what is waiting, what is stopping it, and whether anything has ever gone.
// Pending is qboSync.pendingRowsSql, the same definition as the Pending list and its figure.
async function qboFacts(query, orgId) {
  const [c] = await query(
    `SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='quickbooks' AND status <> 'disconnected'`, [orgId]);
  const [o] = await query("SELECT qbo_sync_enabled, qbo_auto_sync FROM orgs WHERE id=?", [orgId]);
  if (!c || !o || o.qbo_sync_enabled !== true) return null;
  const QS = require("../qbo/qboSync");
  const map = QS.readMapping(c);
  const since = QS.startDateOf(c, map);
  const q = QS.pendingRowsSql(orgId, since);
  const rows = await query(q.sql, q.args);
  const gaps = await QS.mappingGaps(orgId, map);
  const ever = await QS.sentSummary(orgId, "1900-01-01");
  const [tzRow] = await query("SELECT timezone FROM orgs WHERE id=?", [orgId]);
  return {
    paused: require("../finance/qboPause").pausedOf(c, (tzRow && tzRow.timezone) || undefined),   // HONEST-4 item 2
    autoSync: o.qbo_auto_sync === true,
    pendingCount: rows.length, pendingCents: rows.reduce((t, r) => t + Number(r.cents || 0), 0),
    gapFunds: gaps.ok ? [] : gaps.funds, noDeposit: !gaps.ok && gaps.depositAccount === false,
    sentEver: ever.gifts > 0, lastSentAt: ever.lastAt,
    figureSource: { key: "qbo-pending", params: { since } },
  };
}

// Whether a provider can be connected on this deployment at all: its OAuth app is configured and
// not held back. The same test as GET /oauth/status, so a card and its Connect button agree.
async function oauthReadiness() {
  const O = await import("../../shared/oauth.js");
  const { oauthEnv } = require("../shared/oauthFlow");
  const out = {};
  for (const key of O.PROVIDER_KEYS) {
    if (O.PROVIDERS[key].held) { out[key] = false; continue; }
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
  const ready = await oauthReadiness();
  const needsQbo = body.cards.some(c => c.kind === "bookkeeping" && c.provider === "quickbooks" && c.connected);
  const qbo = needsQbo ? await qboFacts(deps.query, orgId) : null;
  const [org] = await deps.query("SELECT org_kind, qbo_auto_sync FROM orgs WHERE id=?", [orgId]);
  const demo = require("../orgs/orgKind").isDemoOrg(org);   // HONEST-2 item 1: a demo's connections are examples
  const checks = skipChecks ? {} : await CK.recentChecks(deps.query, orgId, 3, { now });
  // HONEST-4 item 1: each card's proof (its last real activity, what moved in 30 days), from its own rows.
  const PF = require("./proof"), CF = require("./cardFacts");
  const act = await PF.realActivity(deps.query, orgId);
  const xero = body.cards.some(c => c.kind === "bookkeeping" && c.provider === "xero" && c.connected) ? await CF.xeroFacts(deps.query, orgId) : null;   // CONNECT-5
  const [tzRow] = await deps.query("SELECT timezone FROM orgs WHERE id=?", [orgId]);
  const tz = (tzRow && tzRow.timezone) || "America/New_York";
  // CONNECT-5: Stripe's card is two halves. What the history half read last is the card's last too, when it is the later.
  const actOf = card => {
    const h = card.kind === "own_stripe" && act[(((card.parts || []).find(p => p.key === "history")) || {}).id], own = act[card.id] || null;
    return h && h.at && (!own || !own.at || h.at > own.at) ? { ...h, history: true } : own;
  };
  for (const card of body.cards) {
    const oauthReady = card.oauthProvider ? ready[card.oauthProvider] !== false : null;
    const isQbo = card.kind === "bookkeeping" && card.provider === "quickbooks";
    const books = isQbo ? qbo : card.provider === "xero" ? xero : null;
    card.flow = flowOf(card, { today, books, demo, oauthReady });
    card.reasons = CK.reasonsOf(card, { demo, oauthReady, now, books, autoSync: isQbo ? org && org.qbo_auto_sync === true : books ? books.autoSync : null });
    if (isQbo && skipChecks) Object.defineProperty(card, "_qbo", { value: qbo, enumerable: false });
    if (books && !isQbo && skipChecks) Object.defineProperty(card, "_qbo", { value: books, enumerable: false });
    card.checks = checks[card.id] || [];
    card.proof = PF.proofOf(card, { demo, act: actOf(card), tz });
    card.example = !!(card.proof && card.proof.example);
    if (card.example && card.flow) card.flow = { ...card.flow, example: true };
    card.badge = CK.badgeOf(card, { reasons: card.reasons, checks: card.checks, now, example: card.example });
    // CONNECT-5 item 6: the one card shape, and its words on the badge every screen draws.
    card.shape = CF.cardShape(card, { act: actOf(card), stamp: at => PF.stampWords(at, tz), waiting: books ? books.pendingCount : 0 });
    if (!card.example && card.badge && card.badge.state !== "file" && card.badge.state !== "unavailable") {
      const reason = card.badge.reason;
      card.badge = { ...card.badge, label: card.shape.label, words: reason ? `${card.shape.label} · ${reason}` : card.shape.label, definition: card.shape.definition };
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
  return { ...body, flowCounts: sum.counts, flowSentence: sum.sentence, alertReach, header };
}

// HONEST-5 item 1: a card's one word. An example (the demo's rows, or sample rows) says "Example data"
// and its story, and nothing on it says Connected: not its own sentence (cards.js wrote "Connected.
// Nothing has been sent this month yet." on the demo's QuickBooks), not its flow, not its proof.
// `word` is what the header, Home's rail and every list read: { bucket, label, sentence }.
function wordOf(card) {
  if (card.example) {
    card.sentence = W.exampleWords(card.flow ? card.flow.sentence : card.sentence);
    if (card.flow) card.flow = { ...card.flow, label: W.EXAMPLE_LABEL, sentence: card.sentence,
      head: card.flow.head ? W.exampleWords(card.flow.head) : card.flow.head, step: null };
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

module.exports = { connectionsFor, qboFacts, oauthReadiness, wordOf, headerOf };
