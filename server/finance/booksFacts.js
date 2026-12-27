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

// FIX-76 item 2: set up or not, the same facts by the same code. A card not yet connected reads what would wait from
// the day it is connected (today, startDateOf's rule), every fund with no account, and nothing sent: QuickBooks showed
// nothing at all about what waits while Xero, connected, said "63 gifts waiting" and "10 funds not mapped".
// `connected` says which. QuickBooks held for the org (Intuit's assessment) is its card's "Not available yet" instead.
async function qboFacts(query, orgId, org) {
  const c = await live(query, orgId, "quickbooks");
  if (!org || (!c && org.qbo_sync_enabled !== true)) return null;
  const QS = require("../qbo/qboSync");
  const map = QS.readMapping(c), since = QS.startDateOf(c, map), q = QS.pendingRowsSql(orgId, since);
  const rows = await query(q.sql, q.args), gaps = await QS.mappingGaps(orgId, map), ever = await QS.sentSummary(orgId, "1900-01-01");
  return {
    paused: require("./qboPause").pausedOf(c, org.timezone || undefined),   // HONEST-4 item 2
    autoSync: org.qbo_auto_sync === true, ...waiting(rows),
    gapFunds: gaps.ok ? [] : gaps.funds, noDeposit: !gaps.ok && gaps.depositAccount === false,
    sentEver: ever.gifts > 0, lastSentAt: ever.lastAt,
    figureSource: { key: "qbo-pending", params: { since } }, connected: !!c,
    signIn: await require("../qbo/morningCheck").needsSignIn(query, orgId, c),   // FIX-93 item 6
  };
}

async function xeroFacts(query, orgId, org) {
  const c = await live(query, orgId, "xero");
  const XS = require("./xeroSync");
  const map = XS.readMapping(c), since = XS.startDateOf(c, map), q = XS.pendingRowsSql(orgId, since);
  const rows = await query(q.sql, q.args), gaps = await XS.mappingGaps(orgId, map), ever = c ? await XS.sentSummary(orgId, c.realm_id) : { gifts: 0, lastAt: null };
  return {
    autoSync: !!(org && org.xero_auto_sync === true), ...waiting(rows),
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
