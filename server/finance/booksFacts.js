// server/finance/booksFacts.js · HONEST-1, CONNECT-5. WHAT IS WAITING FOR THE BOOKS, AND WHAT IS STOPPING IT.
//
// The facts a QuickBooks or Xero card needs beyond its connection (server/connections/status.js words them): the gifts
// waiting, by the same definition as the Pending list and its figure (pendingRowsSql), the choices nobody has made, and
// whether anything has ever gone. QuickBooks' half was in server/connections/honest.js; Xero had none, so its card
// read "Connected" with nothing ever sent.
// `org` is the org's row: qbo_sync_enabled, qbo_auto_sync, xero_auto_sync, timezone.
"use strict";
const { storedCentsOr0 } = require("../money/cents");

const live = async (query, orgId, vendor) => (await query(
  "SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor=? AND status <> 'disconnected'", [orgId, vendor]))[0] || null;
const waiting = rows => {
  let pendingCents = 0;
  for (const r of rows) pendingCents += storedCentsOr0(r.amount);
  return { pendingCount: rows.length, pendingCents };
};

// FIX-92 item 2: the gifts nobody ever sent because they are from before the day sending starts, by the Pending list's own
// rule with that day moved to the beginning. Counted while auto-sync is off and the start day is one nobody chose, or
// nothing was ever sent (a day a person chose, with sends since it, is their decision).
// FIX-151: only the gifts dated before that day, and counted whether or not a newer one waits. It read 0 as soon as one
// did, so one line swapped between "16 gifts haven't been sent" and "2 gifts ($30.00) waiting", each hiding the other.
const ALL = "1900-01-01";
async function unsentOf(query, S, orgId, { connected, map, since, autoSync, sentEver }) {
  if (!connected || autoSync || (sentEver && map.startDate)) return 0;
  const p = S.pendingRowsSql(orgId, ALL, { before: since });
  return Number(((await query(`SELECT COUNT(*)::int AS n FROM (${p.sql}) x`, p.args))[0] || {}).n) || 0;
}

// FIX-76 item 2: set up or not, the same facts by the same code. A card not yet connected reads what would wait from
// the day it is connected (today, startDateOf's rule), every fund with no account, and nothing sent: QuickBooks showed
// nothing at all about what waits while Xero, connected, said "63 gifts waiting" and "10 funds not mapped".
// `connected` says which. QuickBooks held for the org (Intuit's assessment) is its card's "Not available yet" instead.
async function qboFacts(query, orgId, org) {
  const c = await live(query, orgId, "quickbooks");
  if (!org || (!c && org.qbo_sync_enabled !== true)) return null;
  const QS = require("../qbo/qboSync");
  const map = QS.readMapping(c), since = QS.startDateOf(c, map), ST = require("../qbo/standing");
  const s = await ST.standing(orgId, c), others = await ST.othersOf(orgId, s), gaps = await QS.mappingGaps(orgId, map), ever = await QS.sentSummary(orgId, ALL);
  const unsent = await unsentOf(query, QS, orgId, { connected: !!c, map, since, autoSync: org.qbo_auto_sync === true, sentEver: ever.gifts > 0 });
  return {
    paused: require("./qboPause").pausedOf(c, org.timezone || undefined),   // HONEST-4 item 2
    stopped: await require("../qbo/outage").stateOf(orgId, c, org, new Date(), s),   // FIX-296 item 3
    autoSync: org.qbo_auto_sync === true, unsent, unsentSince: ALL, since,
    // FIX-296 item 6: where every gift stands is standing.js's to say, here and on the panel.
    pendingCount: s.totals.waiting.count, pendingCents: s.totals.waiting.cents, figureSource: ST.source("waiting"), waitingMeans: ST.BUCKETS.waiting.sentence, olderSource: require("../../shared/numbers/attach").qboPending(since),
    needs: { count: s.totals.needs.count, cents: s.totals.needs.cents, source: ST.source("needs"), definition: ST.BUCKETS.needs.sentence, others: others.count, othersWords: others.words },
    askBank: await require("../qbo/bankChoice").mustChoose(orgId, c, map),
    gapFunds: gaps.ok ? [] : gaps.funds, noDeposit: !gaps.ok && gaps.depositAccount === false, noFees: !gaps.ok && gaps.feeAccount === false,
    sentEver: ever.gifts > 0, lastSentAt: ever.lastAt,
    connected: !!c,
    signIn: await require("../qbo/morningCheck").needsSignIn(query, orgId, c) || ((require("../qbo/outage").keptOf(c) || {}).why === "signin"),   // FIX-93 item 6; FIX-296: or the last send was turned away
  };
}

async function xeroFacts(query, orgId, org) {
  const c = await live(query, orgId, "xero");
  const XS = require("./xeroSync");
  const map = XS.readMapping(c), since = XS.startDateOf(c, map), q = XS.pendingRowsSql(orgId, since);
  const rows = await query(q.sql, q.args), gaps = await XS.mappingGaps(orgId, map), ever = c ? await XS.sentSummary(orgId, c.realm_id) : { gifts: 0, lastAt: null };
  const autoSync = !!(org && org.xero_auto_sync === true), unsent = await unsentOf(query, XS, orgId, { connected: !!c, map, since, autoSync, sentEver: ever.gifts > 0 });
  return {
    autoSync, ...waiting(rows), unsent, unsentSince: ALL, since,
    gapFunds: gaps.funds || [], noDeposit: gaps.bankAccount === false, noMatch: !!map.otherTenant,
    sentEver: ever.gifts > 0, lastSentAt: ever.lastAt,
    figureSource: { key: "xero-pending", params: { since } }, connected: !!c,
  };
}

// How many gifts went to these books on the last day anything did (the org's day).
async function lastDaySent(query, orgId, vendor, realmId, at) {
  if (!at) return null;
  const T = require("../../shared/numbers/orgTime"), tz = T.orgTzSql("s.org_id");
  const [r] = await query(
    `SELECT COUNT(*)::int AS n FROM gift_bookkeeping_syncs s WHERE s.org_id=? AND s.vendor=? AND s.status='synced' AND s.realm_id=?
        AND ${T.orgDateOfSql("s.synced_at", tz)} = ${T.orgDateOfSql("?::timestamptz", tz)}`, [orgId, vendor, String(realmId || ""), new Date(at).toISOString()]);
  return r ? r.n : 0;
}

// A gift that is on the books: a refund of it goes on them too (server/connections/sourceRefunds.js, handed over in
// server/boot/steps-4.js).
const giftPosted = async (query, orgId, giftId) => (await query("SELECT 1 AS on_books FROM fin_transactions WHERE org_id=? AND gift_id=? LIMIT 1", [orgId, giftId])).length > 0;

module.exports = { qboFacts, xeroFacts, lastDaySent, giftPosted };
