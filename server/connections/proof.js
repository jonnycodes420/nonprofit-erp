// server/connections/proof.js · HONEST-4 items 1 and 3. EVERY CONNECTION PROVES ITSELF WITH ITS
// LAST REAL ACTIVITY.
//
// HubSpot's Connected Apps page shows a dot and a Last Activity date, and leaves the status blank
// when an app has no live status. The fleet (W-1128-Integrations-N4) found Steward's public status
// page saying "Stripe gift sync Working" while the app said Needs attention over example data, and
// the demo's Mailchimp, Gmail and Outlook saying "Working" and "Connected and synced" over a seeded
// file. So every card now carries a `proof`, from that connection's own rows:
//
//   last     the last real thing it did, in words: "Last gift read Nov 26, 2:14 PM"
//   moved30  records and dollars moved through it in the last 30 days
//   example  true when its rows are the demo's or sample rows. An example is never Connected,
//            never counted as a connection, and says "Example data" where the status would be.
//
// "Real" means a row that is not sample data, in an org that is not a demo. The time is when
// Steward read the row (its created_at), in the org's own time zone. Nothing here writes.
"use strict";

const OT = require("../../shared/numbers/orgTime.js");
const EXAMPLE_WORDS = "Example data";
const EXAMPLE_SENTENCE = "Example data: nothing real has come through it.";
const NEVER = "No real activity yet.";
const money = cents => "$" + (Math.round(Number(cents) || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// "Nov 26, 2:14 PM" in the org's own zone.
function stampWords(at, tz = "America/New_York") {
  const d = new Date(at);
  if (isNaN(d)) return "";
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  return `${day}, ${time}`;
}

// The verb each kind does, for "Last <noun> <verb> <when>".
function whatOf(card) {
  if (card.kind === "bookkeeping") return "Last sent to " + (card.label || "the books");
  if (card.kind === "email_marketing") return "Last read";
  if (card.kind === "pos") return "Last sale read";
  if (card.kind === "own_stripe") return "Last gift taken";
  return "Last gift read";
}

// One round trip: per connection, when Steward last read a REAL row through it, and whether every
// row through it is a sample. Keys are giving_source ids, plus "own_stripe" for the org's own Stripe.
// FIX-86 item 3: by the 30-day figure's own rule (shared/numbers/connectionGifts.js KEPT). Staging's Stripe card said "4
// gifts taken Dec 23" over "Nothing has come through in the last 30 days": the four belonged to people deleted since,
// which the figure leaves out and this counted. They are `removed` now, said apart, and in neither line.
async function realActivity(query, orgId) {
  const { KEPT } = require("../../shared/numbers/connectionGifts");
  const rows = await query(
    `SELECT k, MAX(created_at) FILTER (WHERE kept AND COALESCE(is_sample, false) = false) AS real_at,
            COUNT(*) FILTER (WHERE kept AND COALESCE(is_sample, false) = false AND day = last_day)::int AS last_n,
            COUNT(*) FILTER (WHERE kept)::int AS n, COUNT(*) FILTER (WHERE kept AND COALESCE(is_sample, false) = false)::int AS real_n,
            COUNT(*) FILTER (WHERE person_deleted AND COALESCE(is_sample, false) = false)::int AS removed_n
       FROM (SELECT x.*, MAX(day) FILTER (WHERE kept AND COALESCE(is_sample, false) = false) OVER (PARTITION BY k) AS last_day
               FROM (SELECT COALESCE(g.giving_source_id, CASE WHEN g.stripe_payment_id IS NOT NULL THEN 'own_stripe' END) AS k, COALESCE(q.created_at, g.created_at) AS created_at, g.is_sample, (${KEPT("g")}) AS kept,
                            (g.refund_of IS NULL AND EXISTS (SELECT 1 FROM donors dz WHERE dz.id = g.donor_id AND dz.org_id = g.org_id AND dz.deleted_at IS NOT NULL)) AS person_deleted,
                            ${OT.orgDateOfSql("COALESCE(q.created_at, g.created_at)", OT.orgTzSql("g.org_id"))} AS day
                       FROM gifts g
                       -- CONNECT-5: a typed gift matched to a payment was read when the payment was, not when it was typed
                       LEFT JOIN gift_duplicate_questions q ON q.org_id = g.org_id AND q.existing_gift_id = g.id AND q.status = 'same_gift' AND q.source_id = g.giving_source_id
                      WHERE g.org_id = ? AND (g.giving_source_id IS NOT NULL OR g.stripe_payment_id IS NOT NULL)) x) y
      GROUP BY k`, [orgId]);
  const out = {};
  for (const r of rows) if (r.k) out[r.k] = { at: r.real_at ? new Date(r.real_at).toISOString() : null, n: Number(r.n) || 0, realN: Number(r.real_n) || 0, lastN: Number(r.last_n) || 0, removed: Number(r.removed_n) || 0 };
  return out;
}

const laterOf = (a, b) => !a ? b : !b ? a : { ...((b.at || "") > (a.at || "") ? b : a), n: a.n + b.n, realN: a.realN + b.realN, removed: (a.removed || 0) + (b.removed || 0) };
// What came through and is on nobody's record now, in one sentence; empty when there is none.
const removedWords = (act, had = !!(act && act.at)) => !act || !act.removed ? ""
  : `${act.removed.toLocaleString("en-US")} ${had ? `more ${act.removed === 1 ? "gift" : "gifts"}` : act.removed === 1 ? "gift" : "gifts"} came through for people deleted since, and ${act.removed === 1 ? "isn't" : "aren't"} counted here.`;
// HONEST-15 item 5: the org's day the newest gift came through Steward, when that is its own day or the day after (a late
// evening gift read before dawn); null when the gift's own day stands.
function cameDay(card, act, { tz } = {}) {
  if (!card.lastGiftDate || !act || !act.at || card.kind === "bookkeeping" || card.kind === "email_marketing") return null;
  const read = OT.orgDayOf(act.at, { timezone: tz }), gap = read ? OT.daysBetween(String(card.lastGiftDate).slice(0, 10), read) : null;
  // FIX-76 item 2: a gift TAKEN on the giving pages came through the moment it was taken, whatever day it is dated.
  // Staging's Stripe card said "4 gifts taken Dec 21" beside "The last gift came through 5 days ago": two facts on one card.
  if (card.kind === "own_stripe" && !act.history && gap != null && gap > 0) return read;
  return gap === 1 ? read : null;
}
// The card's own sentence (shared/connections.js) says the same day as its flow and its stamp.
const arrivedOn = (sentence, day, today) => String(sentence || "").replace(/(The last gift through it arrived )(?:today|yesterday|\d+ days ago)\./, `$1${OT.agoWords(OT.daysBetween(day, today))}.`);

const isExample = (card, { demo = false, act = null } = {}) =>
  !!card.connected && (demo || (!!act && act.n > 0 && act.realN === 0));

/**
 * The proof on one card.
 * @param card   a card from buildConnectionCards
 * @param facts  { demo, act (realActivity[card id]), tz }
 */
function proofOf(card, { demo = false, act = null, tz } = {}) {
  if (!card.connected || card.kind === "statements" || card.mode === "file") return null;
  const example = isExample(card, { demo, act });
  const cents = card.kind === "pos" ? Number(card.takings30Cents) || 0
    : card.kind === "bookkeeping" ? Number(card.deposits30Cents) || 0 : Number(card.dollars30Cents) || 0;
  const records = card.kind === "pos" ? Number(card.sales30) || 0
    : card.kind === "bookkeeping" ? Number(card.deposits30) || 0
    : card.kind === "email_marketing" ? Number(card.lastUpdatedCount) || 0 : Number(card.gifts30) || 0;
  const noun = card.kind === "pos" ? "sale" : card.kind === "bookkeeping" ? "record sent" : card.kind === "email_marketing" ? "record updated" : "gift";
  const nouns = card.kind === "bookkeeping" ? "records sent" : card.kind === "email_marketing" ? "records updated" : noun + "s";
  const moved30 = card.kind === "email_marketing"
    ? { records, cents: null, words: `${records.toLocaleString("en-US")} ${records === 1 ? noun : nouns} on the last read` }
    : { records, cents, words: `${records.toLocaleString("en-US")} ${records === 1 ? noun : nouns}, ${money(cents)} in the last 30 days` };
  if (example) return { example: true, last: null, lastWords: EXAMPLE_SENTENCE, moved30: { ...moved30, words: `${EXAMPLE_WORDS}: ${moved30.words}` } };
  const at = card.kind === "bookkeeping" ? card.lastSentAt
    : card.kind === "email_marketing" ? (card.credentialHeld === false ? null : card.lastSyncedAt)
    : act && act.at ? act.at : null;
  return { example: false, last: at ? { at, what: whatOf(card) } : null,
    lastWords: at ? `${whatOf(card)} ${stampWords(at, tz)}` : (act && act.removed) || (card.movedBefore && card.kind !== "bookkeeping" && card.kind !== "email_marketing") ? "No gift on file came through it" : NEVER, moved30,
    removedWords: card.kind === "bookkeeping" || card.kind === "email_marketing" ? "" : removedWords(act) };
}

// ── THE PUBLIC STATUS PAGE ─────────────────────────────────────────────────
// The page's Stripe and giving-source lines read the same rule: a line says Working only when a
// real org (not a demo) holds that connection and real activity came through it within the window.
// No real connection to measure: "unknown", which the page shows with no status word at all.
// Each line states its last real activity, across every real org, by time only (never an org).
async function platformActivity(query) {
  const [s] = await query(
    `SELECT MAX(g.created_at) AS at FROM gifts g JOIN orgs o ON o.id = g.org_id
      WHERE NOT ${require("../orgs/orgKind").demoOrgSql("o")} AND o.archived_at IS NULL AND o.stripe_account_id IS NOT NULL
        AND g.giving_source_id IS NULL AND g.stripe_payment_id IS NOT NULL AND COALESCE(g.is_sample, false) = false`);
  const [held] = await query(
    `SELECT COUNT(*)::int AS n FROM orgs o WHERE o.stripe_account_id IS NOT NULL AND o.archived_at IS NULL AND NOT ${require("../orgs/orgKind").demoOrgSql("o")}`);
  const [src] = await query(
    `SELECT MAX(g.created_at) AS at FROM gifts g JOIN giving_sources gs ON gs.id = g.giving_source_id AND gs.org_id = g.org_id
       JOIN orgs o ON o.id = g.org_id
      WHERE NOT ${require("../orgs/orgKind").demoOrgSql("o")} AND o.archived_at IS NULL AND gs.status <> 'disconnected'
        AND gs.credentials_sealed IS NOT NULL AND COALESCE(g.is_sample, false) = false`);
  const [srcHeld] = await query(
    `SELECT COUNT(*)::int AS n FROM giving_sources gs JOIN orgs o ON o.id = gs.org_id
      WHERE gs.status <> 'disconnected' AND gs.credentials_sealed IS NOT NULL AND o.archived_at IS NULL AND NOT ${require("../orgs/orgKind").demoOrgSql("o")}`);
  return { stripe: { held: Number(held && held.n) || 0, at: s && s.at ? new Date(s.at).toISOString() : null },
           sources: { held: Number(srcHeld && srcHeld.n) || 0, at: src && src.at ? new Date(src.at).toISOString() : null } };
}

// The state and detail of one public line, from its health check and its real activity.
// `health` is the check that already ran ("up" | "degraded" | "down" | "unknown", with its detail).
const PUBLIC_WINDOW_DAYS = 14;
// HONEST-9 item 3: the stored state of a check that ran and passed with nothing to measure. Consulting: HONEST-8 stored
// "up" there, so "any other consumer of the stored checks ... now reads 'up' where the truth is 'ran, measured nothing.'"
// /status shows it as working with its sentence; SAFE-3's silence read and `npm run status` count it as alive.
const QUIET = "quiet";
function publicLine(health, act, { noun, now = Date.now() } = {}) {
  // HONEST-8 item 1: a failing check is stored as the failure it found, never as nothing, whether or not a real org holds
  // the connection yet. Before, no connection held returned "unknown" ahead of the check's own state.
  if (health && health.state && health.state !== "up" && health.state !== "unknown" && (!act || !act.held))
    return { state: health.state, detail: [health.detail, `No live ${noun} connection to measure yet.`].filter(Boolean).join(" ") };
  // HONEST-9 item 3 (fleet: "Other connection syncs stored none Nov 29 to Dec 6 and is still called silent"): with no
  // real org holding the connection, a check that RAN and passed was stored "unknown" (nothing measured), so SAFE-3 read
  // the family as silent while its sync ran every six hours. It is stored "quiet": ran, passed, nothing to measure. A
  // check that did not run (no sync since the restart) stays "unknown".
  if (!act || !act.held) return health && health.state === "up"
    ? { state: QUIET, detail: `The check ran and found nothing wrong. No live ${noun} connection to measure yet.` }
    : { state: "unknown", detail: `No live ${noun} connection to measure yet.` };
  // HONEST-6 item 1: the date says what it is: the newest gift from a real customer's connection, not when the check ran.
  const lastAt = act.at ? `Last real gift read ${stampWords(act.at, "America/New_York")} ET` : null;
  const last = lastAt ? `${lastAt}.` : "No real gift has been read yet.";
  if (health.state !== "up") return { state: health.state, detail: [health.detail, last].filter(Boolean).join(" ") };
  const meaning = lastAt ? `${lastAt}: the newest gift that came in through a real customer's ${noun} connection (not a demo or sample data). The check runs every minute; a quiet stretch means nobody gave that way, not that the sync stopped.` : last;
  // HONEST-8 item 1: the check measures the sync (it ran, and found nothing wrong), so a quiet stretch is stored as
  // the check found it, with the quiet said in its sentence (HONEST-9: as "quiet", never "up"). Before, 14 quiet days were stored as "unknown" (nothing
  // measured), which is how Nov 28 on staging and Nov 29 on prod read as "Silent" while the sync ran every few hours.
  if (!act.at || now - new Date(act.at).getTime() > PUBLIC_WINDOW_DAYS * 86400000)
    return { state: QUIET, detail: `${meaning} Nothing real came through in the last ${PUBLIC_WINDOW_DAYS} days; the sync itself ran and found nothing wrong.` };
  return { state: "up", detail: meaning };
}

// The status page check's two sync lines (HONEST-4), applied in place to the check's results. HONEST-8 item 1: a check
// that cannot read its own gift records is stored as a failure, never as "nothing to measure".
async function applyPublicLines(query, results) {
  let actErr = null;
  const realAct = await platformActivity(query).catch(e => { actErr = e; return null; });
  for (const r of results) {
    if (r.service !== "stripe" && r.service !== "connections") continue;
    if (actErr) { Object.assign(r, { state: "degraded", detail: "The check could not read its own gift records." }); continue; }
    Object.assign(r, r.service === "stripe" ? publicLine(r, realAct && realAct.stripe, { noun: "Stripe" })
      : publicLine(r, realAct && realAct.sources, { noun: "giving-source" }));
  }
}

module.exports = { laterOf, removedWords, cameDay, arrivedOn, QUIET, applyPublicLines, proofOf, realActivity, isExample, stampWords, platformActivity, publicLine,
  EXAMPLE_WORDS, EXAMPLE_SENTENCE, PUBLIC_WINDOW_DAYS };
