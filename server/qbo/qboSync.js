// qboSync.js, PARITY-2 Part 5. ONE GIFT, ONE SALES RECEIPT, AND NOTHING
// UNTIL A PERSON PRESSES SYNC.
//
// INT-2 built the deposit side of an accounting connection against a stub
// endpoint nobody calls. This is the real QuickBooks Online path: each gift
// becomes a SalesReceipt (or, if the organisation chooses, each payout becomes
// a Deposit), posted to Intuit's v3 API, with the donor matched to a
// QuickBooks customer or created as one, and the result and the QuickBooks id
// kept on the gift.
//
// ── WHAT DECIDES WHERE A GIFT LANDS ───────────────────────────────────────
// The mapping, set once in Settings, chosen from the company's own chart of
// accounts and classes. A gift's CAMPAIGN (an appeal is a campaign) is the
// more specific choice, so a mapped campaign wins; otherwise its FUND; a gift
// with no fund uses the "No fund named" row. Class follows the same order and
// is optional. A gift whose campaign and fund both have no account is NOT
// sent anywhere by default: it stays in Pending and says which mapping is
// missing, because a default here posts restricted money to the wrong place
// and nobody notices until an auditor does.
//
// ── ONCE, AND THE TWO BELTS THAT MAKE IT ONCE ─────────────────────────────
// 1. Steward's own row, `gift_bookkeeping_syncs`, unique on (org, gift,
//    vendor, company), claimed BEFORE the call and kept whatever happened. A
//    synced gift cannot be claimed again, so pressing Sync twice sends nothing
//    new. FIX-20: the COMPANY (Intuit's realmId) is part of the key. A gift
//    sent to one QuickBooks company is not in a different company's books, so
//    a connection moved to another company starts with an empty sent list
//    there, and the first company's list is kept for the day it comes back.
// 2. Intuit's `requestid` query parameter. QuickBooks answers a number it has
//    seen with the entry it already made, a refusal included. FIX-296: the
//    number and the exact entry are saved on the row BEFORE they go, so a try
//    with no answer is finished as it was (tries.js), and a try after a
//    definite refusal carries a new number.
//
// ── WHAT IS NEVER DONE ────────────────────────────────────────────────────
// Nothing here moves money; it writes a bookkeeping entry for money that has
// already arrived. Nothing is sent from the demonstration org. Nothing is
// sent unauthenticated except to the local stub a test boot points at
// (TEST_MODE=1). Disconnecting deletes nothing, here or in QuickBooks.
"use strict";

const crypto = require("crypto");
const { query, run, uuid } = require("../../db");
const { NON_CASH_TYPES } = require("../finance/depositsFile");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const VENDOR = "quickbooks";
// Intuit retired every minor version below 75 in 2025; 75 is the floor.
const MINOR_VERSION = 75;
const NO_FUND = "__none";
const RUN_LIMIT = 100;
// The company the org's live connection points at, as SQL, so every reader of
// the sent list (Pending, its figure, the claim) asks about the same company.
const LIVE_REALM_SQL = `(SELECT COALESCE(bc.realm_id, '') FROM bookkeeping_connections bc
     WHERE bc.org_id = g.org_id AND bc.vendor = '${VENDOR}' AND bc.status <> 'disconnected' LIMIT 1)`;
// NUMBERS-3 (D-6): deposit mode groups by the deposit's name from the one
// meaning of deposited (shared/numbers/deposited.js): the payout or sheet when
// deposit_ref names one, else the run or the day it reached the bank. A gift
// she marked deposited is never "waiting for its payout". Credit rows are not
// money and are never sent (shared/numbers/money.js).
const NUMBERS = require("../../shared/numbers");
const { LIVE } = NUMBERS.money;   // FIX-81 item 6: a gift of a person in the trash or erased waits for nobody, one rule
const BG = require("../../shared/numbers/booksGifts");
const RF = require("../../shared/numbers/refunds");
const EN = require("./entries");   // QBO-2 item 3: refunds, register sales and voids
const PO = require("./payouts");   // QBO-2 item 4: a payout as Stripe states it
const KINDS = require("./kinds");   // QBO-2 item 2: every kind of income and the account it lands on
const TRY = require("./tries");   // FIX-296 item 2: one try at one entry, written down before it goes
const OUT = require("./outage");   // FIX-296 item 3: a busy or silent QuickBooks stops the run
const CUST = require("./customers");   // FIX-296 item 4: whose gift it is there
const BANK = require("./bankChoice");   // FIX-296 item 7: how card money reaches the bank, asked before the first send
const GP = require("./giftParts");   // MOPUP-3: a split gift is sent as its fund lines
const orgTime = require("../../shared/numbers/orgTime");   // CLOCK-1: "sent since a day" counts from the org's midnight
const NON_CASH_SQL = [...NON_CASH_TYPES].map(t => `'${String(t).replace(/'/g, "''")}'`).join(",");

// ── WHERE INTUIT IS ───────────────────────────────────────────────────────
// INTUIT_API_BASE points the server at the sandbox
// (https://sandbox-quickbooks.api.intuit.com), at production, or at the local
// stub a test boot starts. INT-2 documented it with and without a trailing
// /v3, so both are read as the host.
function apiBase() {
  const raw = String(process.env.INTUIT_API_BASE || "https://quickbooks.api.intuit.com").trim();
  return raw.replace(/\/+$/, "").replace(/\/v3$/, "");
}
function environment() {
  const e = String(process.env.INTUIT_ENVIRONMENT || "").toLowerCase();
  if (e === "production" || e === "sandbox") return e;
  return /^https:\/\/quickbooks\.api\.intuit\.com$/.test(apiBase()) ? "production" : "sandbox";
}
function appHost() {
  return environment() === "production" ? "https://app.qbo.intuit.com" : "https://app.sandbox.qbo.intuit.com";
}
// The link out to the entry in QuickBooks, so a person can see it there.
function txnLink(txnType, id) {
  if (!id) return null;
  return `${appHost()}/app/${{ Deposit: "deposit", RefundReceipt: "refundreceipt" }[txnType] || "salesreceipt"}?txnId=${encodeURIComponent(String(id))}`;
}

// ── THE MAPPING ───────────────────────────────────────────────────────────
// Kept under `mapping.qbo` on the connection row, beside INT-2's deposit
// mapping, so the two never overwrite each other.
const parseJson = v => { if (!v) return {}; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return {}; } };
const ref = v => (v && typeof v === "object" && v.id) ? { id: String(v.id), name: v.name ? String(v.name) : null } : null;
function readMapping(connRow) {
  const m = parseJson(connRow && connRow.mapping);
  const q = (m && typeof m.qbo === "object" && m.qbo) || {};
  // FIX-20: a mapping is chosen from ONE company's chart of accounts. Account
  // and class ids are that company's own numbers, so another company's "81"
  // is some other account entirely: a mapping made in a different company is
  // not used, and the gifts wait in Pending until this company's is chosen.
  const mappedRealm = q.realmId ? String(q.realmId) : null;
  const otherCompany = !!(mappedRealm && connRow && connRow.realm_id && mappedRealm !== String(connRow.realm_id));
  const clean = obj => {
    const out = {};
    for (const [k, v] of Object.entries(obj && typeof obj === "object" ? obj : {})) {
      if (!v || typeof v !== "object") continue;
      out[k] = { accountId: v.accountId ? String(v.accountId) : null, accountName: v.accountName ? String(v.accountName) : null,
                 classId: v.classId ? String(v.classId) : null, className: v.className ? String(v.className) : null,
                 locationId: v.locationId ? String(v.locationId) : null, locationName: v.locationName ? String(v.locationName) : null };
    }
    return out;
  };
  return {
    mode: q.mode === "deposit" ? "deposit" : "salesreceipt",
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(q.startDate || "")) ? String(q.startDate) : null,
    depositAccount: otherCompany ? null : ref(q.depositAccount),
    feeAccount: otherCompany ? null : ref(q.feeAccount),
    funds: otherCompany ? {} : clean(q.funds), campaigns: otherCompany ? {} : clean(q.campaigns),
    types: otherCompany ? {} : clean(q.types),   // QBO-2 item 2: accounts by kind of income (kinds.js)
    realmId: mappedRealm, otherCompany,
    items: (q.items && typeof q.items === "object") ? q.items : {},
    demo: q.demo === true,
    bankChosen: q.bankChosen === true, classPer: ["line", "entry", "none"].includes(q.classPer) ? q.classPer : null,   // FIX-296 item 7 (bankChoice.js)
  };
}
// The day Pending starts from. Before it is the history the organisation's
// bookkeeper already entered by hand; sending it again would double it.
function startDateOf(connRow, map) {
  if (map.startDate) return map.startDate;
  const c = connRow && connRow.created_at ? new Date(connRow.created_at) : new Date();
  return (isNaN(c) ? new Date() : c).toISOString().slice(0, 10);
}

// ── WHERE ONE GIFT LANDS (pure) ───────────────────────────────────────────
function landingFor(g, map) {
  if (map.otherCompany) {
    return { ok: false, problem: "other_company",
      sentence: "The mapping was chosen in a different QuickBooks company. Choose this company's accounts in the mapping, then press Retry." };
  }
  const camp = g.campaign_id ? (map.campaigns[g.campaign_id] || null) : null;
  const fund = map.funds[g.fund_id || NO_FUND] || null;
  // A ticket's, membership's or sale's own account takes the part that was a sale. The gift inside it goes where gifts go.
  const type = g.revenue || KINDS.GIFT_KINDS.some(k => k.key === g.kind) ? (map.types || {})[g.kind] || null : null;
  if (g.revenue && !(type && type.accountId)) {
    const k = KINDS.saleKind(g.kind);
    return { ok: false, problem: "no_sale_account",
      sentence: `${require("../money/cents").formatCents(BG.whole(g.cents))} of this paid for ${/^[aeiou]/.test(k.one) ? "an" : "a"} ${k.one}, which is a sale and not a gift, and "${k.label}" has no QuickBooks account yet. Choose one in the mapping, then press Retry.` };
  }
  // A sale goes where its kind says. A gift goes by campaign, then by its kind if that has an account, then by fund.
  const order = g.revenue ? [type] : [camp, type, fund];
  const acct = order.find(x => x && x.accountId) || null;
  const cls = (g.revenue ? [type, camp, fund] : order).find(x => x && x.classId) || null;
  const place = (map.types || {})[g.kind];
  const loc = (g.revenue ? [type, camp, fund] : order).find(x => x && x.locationId) || (place && place.locationId ? place : null);   // one receipt, one place: a ticket's whole receipt is the ticket's
  const fundWords = g.fund_id ? `the fund "${g.fund_name || g.fund_id}"` : "gifts with no fund named";
  if (!acct) {
    const what = g.campaign_id
      ? `Neither ${fundWords} nor the campaign "${g.campaign_name || g.campaign_id}" has a`
      : `${fundWords.charAt(0).toUpperCase()}${fundWords.slice(1)} ${g.fund_id ? "has" : "have"} no`;
    return { ok: false, problem: "unmapped",
      sentence: `${what} QuickBooks account yet. Choose one in the mapping, then press Retry.` };
  }
  if (!map.depositAccount) {
    return { ok: false, problem: "no_deposit_account",
      sentence: "No deposit account is chosen yet, so QuickBooks would not know where this money landed. Choose one in the mapping, then press Retry." };
  }
  return {
    ok: true, accountId: acct.accountId, accountName: acct.accountName || acct.accountId,
    classId: cls ? cls.classId : null, className: cls ? (cls.className || cls.classId) : null,
    locationId: loc ? loc.locationId : null, locationName: loc ? (loc.locationName || loc.locationId) : null,
    by: acct === camp ? "campaign" : acct === type ? "type" : "fund",
    sentence: `${acct.accountName || acct.accountId}${cls ? `, class ${cls.className || cls.classId}` : ""}${loc ? `, location ${loc.locationName || loc.locationId}` : ""}`,
  };
}

// ── FIX-34 Q · WHAT IS STILL TO MAP ──────────────────────────────────────
// Nothing goes to QuickBooks, by a press or by the hourly tick, while any of
// the org's funds has no QuickBooks account or no deposit account is chosen.
// A gift would otherwise be posted, or held, against "an account not chosen
// yet". Returns the names still to map and the one sentence that says so.
async function mappingGaps(orgId, map) {
  const funds = await query(
    `SELECT id, name FROM fin_funds WHERE org_id=? AND COALESCE(is_sample,false)=false ORDER BY name`, [orgId]);
  const unmapped = funds.filter(f => !(map.funds[f.id] && map.funds[f.id].accountId)).map(f => f.name);
  const noDeposit = !map.depositAccount;
  // FIX-296 item 7: a deposit has a line for the fees, so before the first one goes there has to be an account for them.
  const noFees = map.mode === "deposit" && !map.feeAccount && !map.demo && !await BANK.sentAnything(orgId);
  // A press of Sync may go once SOMETHING can land (the deposit account and
  // at least one account chosen); a gift on a fund still unmapped then waits
  // in Pending with its own sentence and nothing is sent for it. The hourly
  // tick asks more: EVERY fund mapped.
  const anyMapped = [...Object.values(map.funds), ...Object.values(map.campaigns)].some(x => x && x.accountId);
  const canSync = !noDeposit && !noFees && anyMapped && !map.otherCompany;
  if (!unmapped.length && !noDeposit && !noFees) return { ok: true, canSync: !map.otherCompany, funds: [], depositAccount: true, sentence: null };
  const list = xs => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
  const parts = [];
  if (unmapped.length) parts.push(`a QuickBooks income account for ${list(unmapped.map(n => `"${n}"`))}`);
  if (noDeposit) parts.push("the account the money lands in");
  if (noFees) parts.push("the account the processing fees go to");
  return { ok: false, canSync, funds: unmapped, depositAccount: !noDeposit, feeAccount: !noFees,
    sentence: canSync
      ? `Choose ${parts.join(", and ")} in the mapping. Until then those gifts wait in Pending and auto-sync stays off.`
      : `Before anything is sent, choose ${parts.join(", and ")} in the mapping. Nothing has been sent.` };
}

// A gift's fund and campaign, by name.
const PLACES = `LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
      LEFT JOIN campaigns c ON c.id = g.campaign_id AND c.org_id = g.org_id`;

// ── PENDING: THE ONE DEFINITION ───────────────────────────────────────────
// The Pending list, the figure above it and the drill-through behind that
// figure all read THIS, so the number and its rows cannot disagree. A gift is
// pending when it is real money (not a sample, not a refund, not stock or
// in-kind, which never reached a bank), not READ from the books in the first
// place (QBO-IN: a gift that came from QuickBooks is never sent back to it),
// dated on or after the start date, and
// has no sync row, a failed one, or one stuck mid-send for ten minutes.
// QBO-2 item 3: it waits at what is left of it. A refund recorded before the
// gift went comes off the gift and is never sent by itself, and a gift wholly
// refunded before it went is not sent at all.
function pendingWhere(orgId, since, { giftIds = null, whollyRefunded = false, before = null } = {}) {
  const args = [orgId, since];
  let where = `g.org_id = ? AND ${LIVE("d")} AND g.amount > 0
     AND ${RF.NET_AMOUNT("g")} ${whollyRefunded ? "<=" : ">"} 0
     AND COALESCE(g.is_sample, false) = false AND g.date >= ?
     AND g.read_from_vendor IS NULL
     AND LOWER(TRIM(COALESCE(g.type, ''))) NOT IN (${NON_CASH_SQL})
     AND ${NUMBERS.money.MONEY("g")}
     AND (s.id IS NULL OR ${TRY.IDLE_SQL("s")})`;
  if (giftIds) { where += ` AND g.id = ANY(?)`; args.push(giftIds); }
  if (before) { where += ` AND ${NUMBERS.money.DATED_BEFORE("g")}`; args.push(before); }   // FIX-151: the older gifts, from before the day sending starts
  return {
    from: `gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      ${PLACES}
      LEFT JOIN gift_bookkeeping_syncs s ON s.org_id = g.org_id AND s.gift_id = g.id AND s.vendor = '${VENDOR}'
                                         AND s.realm_id = ${LIVE_REALM_SQL}`,
    where, args,
  };
}
function pendingRowsSql(orgId, since, opts = {}) {
  const p = pendingWhere(orgId, since, opts);
  return {
    sql: `SELECT g.id, ${require("../orgs/asleep").SLEPT_ON("g.org_id", "g.date")} AS slept, g.donor_id, ${require("../../shared/numbers/giftPerson").PERSON_FIELD("d", "d.name")} AS donor_name, d.email AS donor_email, g.date,
                 ROUND(${RF.NET_AMOUNT("g")}::numeric, 2) AS amount, ROUND(${RF.NET_AMOUNT("g")}::numeric * 100)::bigint AS cents,
                 ROUND(g.amount::numeric * 100)::bigint AS gift_cents, ${KINDS.GIVEN_BACK_SQL("g")} AS fmv_cents, ${KINDS.KIND_SQL("g")} AS kind,
                 ${EN.REFUND_KEYS_SQL("g")} AS refund_keys, g.stripe_payment_id,
                 ROUND(COALESCE(g.processor_fee_amount, 0)::numeric * 100)::bigint AS fee_cents,
                 g.fund_id, f.name AS fund_name, g.campaign_id, c.name AS campaign_name,
                 ${NUMBERS.deposited.DEPOSIT_NAME("g")} AS deposit_ref, g.deposited_on, g.payment_method, (SELECT COALESCE(gs.display_name, gs.provider) FROM giving_sources gs WHERE gs.id = g.giving_source_id AND gs.org_id = g.org_id) AS came_through,
                 s.status AS sync_status, s.error AS sync_error, s.error_code AS sync_error_code, s.ask_customer, s.trouble_since,
                 s.request_id AS sync_request_id, s.attempts AS sync_attempts, s.updated_at AS sync_updated_at, ${require("../../shared/numbers/sentGift").SENT_KEY("g")} AS sent_key
            FROM ${p.from} WHERE ${p.where}
           ORDER BY g.date ASC, g.id ASC`,
    args: p.args,
  };
}

// HARDEN-1 · AN UNDATED GIFT IS NEVER SENT, AND NEVER SILENTLY MISSING.
// IMPORT-4 lets a gift land with no date (gifts.date IS NULL). QuickBooks needs
// the day a gift was given, and an undated gift belongs to no dated period, so
// it is never pending; the Pending answer counts it and says why instead of
// letting it vanish, and a gift asked for by id says the same.
const UNDATED_REASON = "has no date, so it is not sent: QuickBooks needs the day a gift was given. Set the date on the gift and it joins Pending.";
async function undatedWaiting(orgId) {
  const [r] = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(ROUND(SUM(g.amount::numeric) * 100), 0)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${LIVE("d")} AND g.amount > 0
        AND COALESCE(g.is_sample, false) = false AND (g.date IS NULL OR g.date = '')
       AND g.read_from_vendor IS NULL
        AND LOWER(TRIM(COALESCE(g.type, ''))) NOT IN (${NON_CASH_SQL})`, [orgId]);
  const n = Number(r && r.n) || 0, cents = Number(r && r.cents) || 0;
  return { count: n, cents,
    sentence: n ? `${n === 1 ? "1 gift" : `${n.toLocaleString("en-US")} gifts`} (${require("../money/cents").formatCents(cents)}) ${n === 1 ? UNDATED_REASON : UNDATED_REASON.replace(/^has/, "have")}` : null };
}

// ── TALKING TO QUICKBOOKS ─────────────────────────────────────────────────
// `ctx.token(force)` is routes/finance.js's accessTokenFor, so the refresh
// rule (five minutes early, once more on a 401) is the one every provider
// already uses. A connection with no sealed token sends unauthenticated ONLY
// on a test boot, to the stub; anywhere else it is "not connected".
//
// FIX-296: under 8 calls in any second for one company, whoever is asking (a
// run is one server's, by its lease). `unknown` on an answer means QuickBooks
// may have done it; `notSent` means nothing reached it. An answer nobody can
// read is unknown: only a Fault is a refusal.
const PER_SECOND = 7, CALLS = new Map();
async function pace(realmId) {
  for (;;) {
    const now = Date.now(), had = (CALLS.get(realmId) || []).filter(t => now - t < 1000);
    if (had.length < PER_SECOND) { CALLS.set(realmId, [...had, now]); return; }
    await new Promise(r => setTimeout(r, 1000 - (now - had[0]) + 1));
  }
}
async function qboCall(ctx, method, path, { body = null, bodyText = null, params = {} } = {}) {
  if (ctx.lease && !await holdLease(ctx)) return { ok: false, kind: "lost", notSent: true };
  if (ctx.lease && method === "POST") { const no = await turnOver(ctx); if (no) return no; }
  const qs = new URLSearchParams({ minorversion: String(MINOR_VERSION), ...params }), text = bodyText || (body ? JSON.stringify(body) : undefined);
  const url = `${apiBase()}/v3/company/${encodeURIComponent(ctx.realmId)}/${path}?${qs.toString()}`;
  const send = async tok => {
    await pace(ctx.realmId);
    return fetch(url, {
      method,
      headers: { Accept: "application/json",
                 ...(text ? { "Content-Type": "application/json" } : {}),
                 ...(tok ? { Authorization: "Bearer " + tok } : {}) },
      body: text,
      signal: AbortSignal.timeout(30000),
    });
  };
  const noSignIn = tok => tok.outage ? { ok: false, kind: "outage", slow: tok.slow, retryAfter: tok.retryAfter, notSent: true, sentence: tok.body && tok.body.sentence }
    : { ok: false, kind: "auth", gone: !!(tok.body && tok.body.error === "not_connected"), notSent: true, sentence: tok.body && tok.body.sentence };
  let tok = ctx.token ? await ctx.token(false) : null;
  if (tok && !tok.ok) return noSignIn(tok);
  let r, json = null;
  try {
    r = await send(tok ? tok.accessToken : null);
    if (r.status === 401 && tok) {
      tok = await ctx.token(tok.accessToken);
      if (!tok.ok) return noSignIn(tok);
      r = await send(tok.accessToken);
    }
    json = await r.text().then(t => { try { return JSON.parse(t); } catch { return null; } });
  } catch (e) {
    // A timeout or a dropped connection: Steward cannot know whether it landed.
    return { ok: false, kind: "network", unknown: true, message: e && e.message };
  }
  const fault = (json && json.Fault) || null;
  const turnedAway = [401, 403, 429].includes(r.status), trouble = !turnedAway && !(r.ok && json) && (r.status >= 500 || !fault);
  if (!turnedAway && !trouble) ctx.answered = true;   // QuickBooks is there
  if (r.ok && json && !fault) return { ok: true, status: r.status, body: json };
  if (trouble) console.error(`[qbo] ${method} ${path} answered ${r.status}`);
  return { ok: false, status: r.status, kind: trouble ? "server" : "fault", unknown: trouble, notSent: turnedAway, fault,
           ...(r.status === 429 ? { retryAfter: require("../org/apiCheck").retryAfterDate(r.headers.get("retry-after")) } : {}) };
}
// ── ONE RUN AT A TIME ─────────────────────────────────────────────────────
// A lease on the connection row. FIX-296: it was five minutes and never
// renewed, so a long batch let a second run start beside it. The run holding
// it now renews it as it goes, and stops if it finds somebody else has it.
const LEASE_SQL = "(sync_lock_until AT TIME ZONE 'UTC')::text", HOLD_EVERY_MS = 20000;
async function takeLease(conn) {
  const [r] = await query(`UPDATE bookkeeping_connections SET sync_lock_until = NOW() + INTERVAL '5 minutes'
      WHERE id=? AND org_id=? AND status <> 'disconnected' AND (sync_lock_until IS NULL OR sync_lock_until < NOW()) RETURNING ${LEASE_SQL} AS until`, [conn.id, conn.org_id]);
  return r ? { until: r.until, at: Date.now() } : null;
}
async function holdLease(ctx) {
  if (Date.now() - ctx.lease.at < HOLD_EVERY_MS) return true;
  const [r] = await query(`UPDATE bookkeeping_connections SET sync_lock_until = NOW() + INTERVAL '5 minutes' WHERE id=? AND org_id=? AND ${LEASE_SQL}=? RETURNING ${LEASE_SQL} AS until`, [ctx.connId, ctx.orgId, ctx.lease.until]);
  if (!r) return false;
  Object.assign(ctx.lease, { until: r.until, at: Date.now() });
  return true;
}
// Asked before every write: is this still our turn, in the company this run began with? Somebody may have disconnected, or
// connected another one, since the last entry went.
async function turnOver(ctx) {
  const [r] = await query(`SELECT status, realm_id, ${LEASE_SQL} AS until FROM bookkeeping_connections WHERE id=? AND org_id=?`, [ctx.connId, ctx.orgId]);
  if (!r || r.status === "disconnected" || String(r.realm_id) !== ctx.realmId) return { ok: false, kind: "auth", gone: true, notSent: true };
  return r.until === ctx.lease.until ? null : { ok: false, kind: "lost", notSent: true };
}
const dropLease = (conn, lease) => run(`UPDATE bookkeeping_connections SET sync_lock_until=NULL WHERE id=? AND org_id=? AND ${LEASE_SQL}=?`, [conn.id, conn.org_id, lease.until]);
// QuickBooks' query language escapes an apostrophe with a backslash.
const qstr = s => String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
async function qboQuery(ctx, statement) {
  const r = await qboCall(ctx, "GET", "query", { params: { query: statement } });
  if (!r.ok) return r;
  return { ok: true, rows: (r.body && r.body.QueryResponse) || {} };
}

// ── QUICKBOOKS' REFUSALS, IN PLAIN WORDS ──────────────────────────────────
// A person reads this beside a Retry button. It never shows a status code, a
// fault code or a stack; the code is kept in `error_code` for whoever debugs.
function plainError(res, ctx = {}) {
  if (!res) return "Steward could not finish this one. Press Retry.";
  if (res.kind === "auth")
    return res.sentence || "QuickBooks needs signing in again. Connect it again from this card, then press Retry. Nothing already sent is affected.";
  if (res.kind === "lost") return "Another sync took over, so this one stopped. Nothing was sent twice.";
  if (res.kind === "outage") return res.sentence || "QuickBooks isn't answering. Press Sync again in a minute.";
  if (res.kind === "network")
    return "QuickBooks did not answer in time, so Steward cannot tell whether it arrived. Retry sends the very same request, and QuickBooks will not record it twice.";
  if (res.status === 401 || res.status === 403)
    return "QuickBooks refused Steward's sign-in. Connect QuickBooks again from this card, then press Retry.";
  if (res.status === 429)
    return "QuickBooks asked Steward to slow down. Wait a minute, then press Retry.";
  if (res.kind === "server")
    return "QuickBooks had a problem on its side. Retry sends the very same request, so it cannot be recorded twice.";
  const err = ((res.fault && res.fault.Error) || [])[0] || {};
  const code = String(err.code || "");
  const text = `${err.Message || ""} ${err.Detail || ""}`;
  const acct = ctx.accountName ? `the account ${ctx.accountName}` : "the account in the mapping";
  if (code === "610" || /inactive/i.test(text)) {
    if (/class/i.test(text)) return `QuickBooks says the class ${ctx.className || "in the mapping"} is inactive. Pick another class in the mapping, then press Retry.`;
    if (/customer|name/i.test(text) && !/account/i.test(text)) return "QuickBooks says this donor's customer record is inactive. Make it active in QuickBooks, then press Retry.";
    return `QuickBooks says ${acct} is inactive. Pick another account in the mapping, then press Retry.`;
  }
  if (code === "2500" || /invalid reference/i.test(text)) {
    if (/class/i.test(text)) return `QuickBooks no longer has the class ${ctx.className || "in the mapping"}. Pick another class in the mapping, then press Retry.`;
    if (/customer/i.test(text)) return "QuickBooks no longer has the customer Steward matched this donor to. Press Retry and Steward will find or create the customer again.";
    return `QuickBooks no longer has ${acct}. Pick another account in the mapping, then press Retry.`;
  }
  if (code === "6210" || /closed|period/i.test(text))
    return `The books are closed for ${ctx.date || "this date"} in QuickBooks. Ask your bookkeeper to open that period, or skip this gift.`;
  if (code === "6190" || /subscription|company status/i.test(text))
    return "This QuickBooks company is not accepting new entries: its subscription has ended or it is suspended. Sort that out in QuickBooks, then press Retry.";
  if (code === "6240" || /duplicate name/i.test(text))
    return "QuickBooks already has a customer, vendor or employee with this donor's name. Steward will use a slightly different name on Retry.";
  if (code === "6000" && /account/i.test(text) && /type|not valid|invalid/i.test(text))
    return `QuickBooks will not take ${acct} for a gift. Choose an income account in the mapping, then press Retry.`;
  if (code === "5010") return "Someone changed this entry in QuickBooks at the same moment. Press Retry.";
  const detail = String(err.Detail || err.Message || "").replace(/\s+/g, " ").trim().slice(0, 160);
  return `QuickBooks did not accept this gift${detail ? `: "${detail}"` : ""}. Check the mapping, then press Retry.`;
}

// ── REQUEST IDS ───────────────────────────────────────────────────────────
// At most 50 characters (Intuit's limit), deterministic, and tied to the
// payload so a fixed mapping is a new request and a timeout is not.
function requestId(orgId, realmId, kind, key, payload) {
  const h = crypto.createHash("sha256")
    .update([orgId, realmId, kind, key, JSON.stringify(payload || null)].join("\u0000")).digest("hex");
  return `stw-${kind}-${h.slice(0, 40)}`;
}

// ── CUSTOMERS AND ITEMS ───────────────────────────────────────────────────
// A QuickBooks display name cannot contain a colon (it is the sub-customer
// separator) or a tab or new line, and is at most 500 characters.
const safeName = (s, max = 100) => String(s || "").replace(/[:\t\r\n]+/g, " - ").replace(/\s+/g, " ").trim().slice(0, max);

// QuickBooks posts a sales receipt's income through an ITEM, never straight
// to an account: so each mapped income account gets one service item whose
// income account is that account, made once and remembered.
async function itemFor(ctx, landing, tryKey) {
  const key = `${ctx.realmId}:${landing.accountId}`;
  return ctx.map.items[key] ? { ok: true, id: String(ctx.map.items[key]) } : OUT.onceARun(ctx, `item:${key}`, () => findItem(ctx, landing, tryKey, key));
}
async function findItem(ctx, landing, tryKey, key) {
  const base = safeName(`Steward ${landing.revenue ? "sales" : "gifts"} - ${landing.accountName || landing.accountId}`, 100);
  let found = null;
  for (const name of [base, safeName(`${base} (${landing.accountId})`, 100)]) {
    const r = await qboQuery(ctx, `select * from Item where Name = '${qstr(name)}'`);
    if (!r.ok) return r;
    const it = (r.rows.Item || [])[0];
    if (!it) {
      const item = { Name: name, Type: "Service", IncomeAccountRef: { value: landing.accountId } };
      const c = await qboCall(ctx, "POST", "item", { body: item, params: { requestid: requestId(ctx.orgId, ctx.realmId, "it", tryKey, item) } });
      if (!c.ok) return c;
      found = c.body.Item; break;
    }
    // An item of that name posting somewhere else is somebody's own item;
    // Steward makes its own beside it rather than borrowing it.
    if (it.IncomeAccountRef && String(it.IncomeAccountRef.value) === String(landing.accountId)) { found = it; break; }
  }
  if (!found || !found.Id) return { ok: false, kind: "fault", fault: null };
  ctx.map.items[key] = String(found.Id);
  await run(
    `UPDATE bookkeeping_connections
        SET mapping = jsonb_set(COALESCE(mapping, '{}'::jsonb), '{qbo}',
              COALESCE(mapping->'qbo', '{}'::jsonb)
              || jsonb_build_object('items', COALESCE(mapping->'qbo'->'items', '{}'::jsonb) || jsonb_build_object(?::text, ?::text)))
      WHERE id=? AND org_id=?`, [key, String(found.Id), ctx.connId, ctx.orgId]);
  return { ok: true, id: String(found.Id) };
}

// ── THE TWO ENTRIES (pure) ────────────────────────────────────────────────
const dollars = cents => Math.round(Number(cents) || 0) / 100;
function describe(g) {
  if (g.revenue) return [KINDS.saleKind(g.kind).part, g.campaign_name || null].filter(Boolean).join(" · ").slice(0, 4000);
  return [g.fund_name ? `Gift to ${g.fund_name}` : "Gift", g.campaign_name || null].filter(Boolean).join(" · ").slice(0, 4000);
}
// FIX-34 Q · THE MEMO IS A SENTENCE A BOOKKEEPER READS. It said "Steward
// gift g_0f787cb7", which is Steward's database talking. It now says who gave
// and to which fund. The gift's id goes in DocNumber (the receipt number, at
// most 21 characters), where it ties the entry back to Steward without being
// in anybody's way. Nothing dedupes on either: the once-only guarantee is
// Steward's own sync row and Intuit's request id, so receipts sent under the
// old memo still count as sent and are never sent again.
const docNumber = key => String(key).replace(/^\w+:/, "").slice(0, 21);
function receiptMemo(g) {
  const who = safeName(g.donor_name || "an anonymous donor", 200) || "an anonymous donor";
  const fund = g.fund_name ? safeName(g.fund_name, 200) : "";
  return `Gift from ${who}${fund ? `, ${fund},` : ""} via Steward`.slice(0, 4000);
}
// MOPUP-3: `lines` is the gift's parts (server/qbo/giftParts.js), one
// [{ g, landing, itemId }] per fund line; a gift with no split is one line.
function buildSalesReceipt(g, landing, { customerId, itemId, depositAccountId, lines = null }) {
  const parts = lines && lines.length ? lines : [{ g, landing, itemId }];
  return {
    TxnDate: String(g.date).slice(0, 10),
    CustomerRef: { value: String(customerId) },
    DepositToAccountRef: { value: String(depositAccountId) },
    ...(GP.locationOf(parts.map(x => x.landing)) ? { DepartmentRef: { value: String(GP.locationOf(parts.map(x => x.landing))) } } : {}),
    PrivateNote: receiptMemo(g),
    DocNumber: docNumber(g.id),
    Line: parts.map(x => {
      const amount = dollars(x.g.cents);
      return {
        Amount: amount, DetailType: "SalesItemLineDetail", Description: describe(x.g),
        SalesItemLineDetail: { ItemRef: { value: String(x.itemId) }, Qty: 1, UnitPrice: amount,
          ...(x.landing.classId ? { ClassRef: { value: String(x.landing.classId) } } : {}) },
      };
    }),
  };
}
// A payout as one deposit: a line per gift (with the donor as its customer),
// and the processor's fee as a negative line, so the deposit equals what
// reached the bank. The sum is asserted in cents before anything is sent.
// MOPUP-3: `items` are gift PARTS (a split gift is a line per fund line), and
// the fee is a negative line per fund, cut as the deposit sheet cuts it; a
// payout on one fund still has one fee line.
// QBO-2 item 4: a payout Stripe stated (`bankCents`) also carries the refunds it
// took out, a negative line each, and any fee that belongs to no gift in it,
// and the deposit has to come to what reached the bank, or nothing is sent.
function buildPayoutDeposit(payoutRef, items, { depositAccountId, feeAccountId, refunds = [], otherFeeCents = 0, bankCents = null, day = null }) {
  const lines = items.map(({ g, landing, customerId }) => ({
    Amount: dollars(g.cents), DetailType: "DepositLineDetail", Description: describe(g),
    DepositLineDetail: { AccountRef: { value: String(landing.accountId) },
      ...(landing.classId ? { ClassRef: { value: String(landing.classId) } } : {}),
      Entity: { value: String(customerId), type: "Customer" } },
  }));
  const grossCents = items.reduce((t, x) => t + Number(x.g.cents), 0);
  const refundCents = BG.total(refunds);
  for (const x of refunds) lines.push({ Amount: -dollars(x.cents), DetailType: "DepositLineDetail", Description: `Refund to ${safeName(x.name || "a donor", 200)}`,
    DepositLineDetail: { AccountRef: { value: String(x.accountId) }, ...(x.classId ? { ClassRef: { value: String(x.classId) } } : {}),
      Entity: { value: String(x.customerId), type: "Customer" } } });
  const giftFees = BG.total(items, x => x.g.fee_cents), feeCents = giftFees + otherFeeCents;
  if (giftFees > 0 || otherFeeCents !== 0) {
    if (!feeAccountId) return { ok: false, sentence: "This payout carries processing fees and no fees account is chosen. Choose one in the mapping, then press Retry." };
    const byFund = new Map();
    for (const x of items) {
      const c = Number(x.g.fee_cents || 0);
      if (!c) continue;
      const k = x.g.fund_id || "";
      if (!byFund.has(k)) byFund.set(k, { cents: 0, name: x.g.fund_name || null, classId: x.landing.classId || null });
      byFund.get(k).cents += c;
    }
    if (otherFeeCents) byFund.set("other", { cents: otherFeeCents, name: giftFees > 0 ? "not on one gift" : null, classId: null });
    for (const f of byFund.values()) {
      lines.push({ Amount: -dollars(f.cents), DetailType: "DepositLineDetail",
        Description: byFund.size > 1 && f.name ? `Processing fees · ${f.name}` : "Processing fees",
        DepositLineDetail: { AccountRef: { value: String(feeAccountId) },
          ...(f.classId ? { ClassRef: { value: String(f.classId) } } : {}) } });
    }
  }
  const lineCents = lines.reduce((t, l) => t + Math.round(l.Amount * 100), 0);
  const net = grossCents - refundCents - feeCents, { formatCents } = require("../money/cents");
  if (lineCents !== net)
    return { ok: false, sentence: "This deposit's lines do not come to the payout's net, so nothing was sent." };
  if (bankCents != null && net !== bankCents)
    return { ok: false, sentence: `${formatCents(bankCents)} reached the bank and the lines Steward has for this payout come to ${formatCents(net)}, a difference of ${formatCents(Math.abs(net - bankCents))}. Nothing was sent.` };
  if (!(net > 0)) return { ok: false, sentence: "This payout took out at least as much as it paid in, and QuickBooks doesn't take a deposit like that. Enter it in QuickBooks by hand, then press Skip here." };
  const loc = GP.locationOf(items.map(x => x.landing));
  const date = day || items.map(x => String(x.g.deposited_on || x.g.date).slice(0, 10)).sort().pop();
  return { ok: true, netCents: net, body: {
    TxnDate: date, DepositToAccountRef: { value: String(depositAccountId) }, ...(loc ? { DepartmentRef: { value: String(loc) } } : {}),
    PrivateNote: `Steward payout ${payoutRef}`, Line: lines } };
}

// ── THE CLAIM ─────────────────────────────────────────────────────────────
// The row is the guarantee. An INSERT that conflicts with a synced, skipped
// or freshly-sending row returns nothing, and nothing is sent.
// QBO-2: the row also keeps what is going, line by line (a refund puts it back
// the same way), the refunds already taken off it, and the gift's own amount.
// FIX-296: a gift with an open try is never claimed for a new entry. The claim
// remembers the row as it was, so a try that never left can be let go.
async function claim(ctx, g, landing, txnType, { items = [], netted = [], giftCents = null, bankCents = null } = {}) {
  const [prior] = await query(
    `SELECT status, request_id, error, error_code, updated_at FROM gift_bookkeeping_syncs WHERE org_id=? AND gift_id=? AND vendor=? AND realm_id=?`,
    [ctx.orgId, g.id, VENDOR, ctx.realmId]);
  const rows = await query(
    `INSERT INTO gift_bookkeeping_syncs AS s (id,org_id,gift_id,vendor,connection_id,realm_id,status,send_step,txn_type,
                                        account_id,class_id,amount_cents,sent_lines,netted_refunds,gift_cents,fee_cents,deposit_account_id,bank_cents,created_by,created_by_name,sent_key,sent_donor_id)
     VALUES (?,?,?,?,?,?,'sending','claimed',?,?,?,?,?::jsonb,?::jsonb,?,?,?,?,?,?,?,?)
     ON CONFLICT (org_id, gift_id, vendor, realm_id) DO UPDATE
        SET status='sending', send_step='claimed', sent_body=NULL, tried_at=NULL, attempts=s.attempts + 1, updated_at=NOW(),
            connection_id=EXCLUDED.connection_id, txn_type=EXCLUDED.txn_type,
            account_id=EXCLUDED.account_id, class_id=EXCLUDED.class_id, amount_cents=EXCLUDED.amount_cents,
            sent_lines=EXCLUDED.sent_lines, netted_refunds=EXCLUDED.netted_refunds, gift_cents=EXCLUDED.gift_cents,
            fee_cents=EXCLUDED.fee_cents, deposit_account_id=EXCLUDED.deposit_account_id, bank_cents=EXCLUDED.bank_cents,
            sent_key=EXCLUDED.sent_key, sent_donor_id=EXCLUDED.sent_donor_id, sent_customer=NULL, read_back_at=NULL, change_try=NULL, change_done_at=NULL, change_done_by=NULL, change_done_by_name=NULL
      WHERE ${TRY.FREE_SQL("s")}
     RETURNING id, attempts, (xmax = 0) AS fresh`,
    [newId("gbs"), ctx.orgId, g.id, VENDOR, ctx.connId, ctx.realmId, txnType,
     landing ? landing.accountId : null, landing ? landing.classId : null, BG.whole(g.cents),
     JSON.stringify(GP.sentLines(items)), JSON.stringify(netted), giftCents == null ? BG.whole(g.gift_cents || g.cents) : giftCents,
     txnType === "Deposit" ? BG.whole(g.fee_cents) : 0, ctx.map.depositAccount.id, bankCents, ctx.who.id, ctx.who.name, g.sent_key || null, g.donor_id]);   // FIX-296 part 2: the gift as it was read to be sent
  if (!rows.length) return null;
  return { table: "gift", id: rows[0].id, attempts: rows[0].attempts, prior: rows[0].fresh ? null : prior || { status: "sending" }, customerId: null };
}
// Nothing was sent for these: each says why, or what somebody has to answer.
const markFailed = (claims, sentence, code) => TRY.refused(claims, sentence, code);
async function markAsk(claims, cust) {
  await TRY.refused(claims, cust.sentence, "ask_customer");
  for (const c of claims) await run(`UPDATE ${c.table === "gift" ? "gift_bookkeeping_syncs" : "bookkeeping_entries"} SET ask_customer=?::jsonb WHERE id=?`, [JSON.stringify(cust.ask), c.id]);
}
// A gift that is not mapped is written as a failed row WITHOUT a call, so it
// stays in Pending with its sentence. A synced or skipped row is never
// overwritten by this.
async function noteUnsendable(ctx, g, sentence, code) {
  await run(
    `INSERT INTO gift_bookkeeping_syncs (id,org_id,gift_id,vendor,connection_id,realm_id,status,error,error_code,
                                        amount_cents,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,'failed',?,?,?,?,?)
     ON CONFLICT (org_id, gift_id, vendor, realm_id) DO UPDATE
        SET error=EXCLUDED.error, error_code=EXCLUDED.error_code, updated_at=NOW(),
            attempts=gift_bookkeeping_syncs.attempts + 1, ask_customer=NULL
      WHERE gift_bookkeeping_syncs.status = 'failed' AND NOT ${TRY.OPEN_SQL("gift_bookkeeping_syncs")}`,
    [newId("gbs"), ctx.orgId, g.id, VENDOR, ctx.connId, ctx.realmId, sentence, code,
     Number(g.cents), ctx.who.id, ctx.who.name]);
}
const codeOf = res => res.kind === "network" || res.kind === "server" || res.kind === "outage" ? "unreachable"
  : res.kind === "auth" ? "auth" : String((((res.fault || {}).Error || [])[0] || {}).code || res.status || "fault");

// ── ONE GIFT AS A SALES RECEIPT ───────────────────────────────────────────
async function syncSalesReceipt(ctx, g) {
  const placed = GP.landingsOf(GP.partsOf(g, ctx.lines), ctx.map, landingFor);
  if (!placed.ok) {
    await noteUnsendable(ctx, g, placed.landing.sentence, placed.landing.problem);
    return { giftId: g.id, status: "needs_mapping", sentence: placed.landing.sentence };
  }
  const landing = placed.items[0].landing;
  const claimed = await claim(ctx, g, landing, "SalesReceipt", { items: placed.items, netted: g.refund_keys || [] });
  if (!claimed) return { giftId: g.id, status: "already", sentence: "Already sent to QuickBooks, or being sent right now. Steward did not send it again." };
  const cctx = { accountName: landing.accountName, className: landing.className, date: String(g.date).slice(0, 10) }, tryKey = `${g.id}:${claimed.attempts}`;
  // Before anything about this gift has left: an outage lets it go, a refusal says why, a question waits for a person.
  const before = async res => {
    if (OUT.stopOf(res)) return await TRY.before(ctx, [claimed], res, !!g.trouble_since) ? null : { giftId: g.id, status: "failed", sentence: TRY.SET_ASIDE, trouble: true };
    ctx.trouble = null;
    if (res.ask) { await markAsk([claimed], res); return { giftId: g.id, status: "asks", sentence: res.sentence }; }
    const sentence = plainError(res, cctx);
    await markFailed([claimed], sentence, codeOf(res));
    return { giftId: g.id, status: "failed", sentence };
  };
  const cust = await CUST.customerFor(ctx, g, tryKey);
  if (!cust.ok) return before(cust);
  const lines = [];
  for (const x of placed.items) {
    const item = await itemFor(ctx, x.landing, tryKey);
    if (!item.ok) return before(item);
    lines.push({ ...x, itemId: item.id });
  }
  const body = buildSalesReceipt(g, landing, { customerId: cust.id, itemId: lines[0].itemId, depositAccountId: ctx.map.depositAccount.id, lines });
  const out = await TRY.sendNew(ctx, { txn: "SalesReceipt", rid: requestId(ctx.orgId, ctx.realmId, "sr", tryKey, body), body, claims: [{ ...claimed, customerId: cust.id }], words: cctx, known: !!g.trouble_since });
  if (out.state === "notsent") return null;
  if (out.state !== "synced") {
    if (out.state === "refused") await forgetCustomer(ctx, g.donor_id, out.res);
    return { giftId: g.id, status: "failed", sentence: out.sentence, trouble: out.trouble };
  }
  return { giftId: g.id, status: "synced", qboId: out.id, link: txnLink("SalesReceipt", out.id), cents: BG.whole(g.cents),
           sentence: `Sent to QuickBooks as a sales receipt on ${GP.landsSentence(placed.items)}.` };
}
// A customer QuickBooks no longer has is forgotten, so Retry finds or makes
// it again rather than failing the same way forever.
async function forgetCustomer(ctx, donorId, res) {
  if (/customer/i.test(JSON.stringify(res.fault || {})) && /2500|610/.test(codeOf(res)))
    await run(`DELETE FROM bookkeeping_customers WHERE org_id=? AND vendor=? AND realm_id=? AND donor_id=?`, [ctx.orgId, VENDOR, ctx.realmId, donorId]);
}

// A deposit an earlier run set aside: every row of it says so.
const inTrouble = x => x.gifts.some(g => g.trouble_since) || x.refunds.some(r => r.known);
const lastIf = (list, late) => [...list.filter(x => !late(x)), ...list.filter(late)];

// ── ONE PAYOUT AS A DEPOSIT ───────────────────────────────────────────────
async function syncPayout(ctx, payoutRef, { gifts, refunds: waiting = [] }) {
  const out = [], notYet = [];
  for (const g of gifts) {
    const placed = GP.landingsOf(GP.partsOf(g.cents > 0 ? g : { ...g, cents: g.gift_cents }, ctx.lines), ctx.map, landingFor);
    if (placed.ok) { notYet.push(g); continue; }
    await noteUnsendable(ctx, g, placed.landing.sentence, placed.landing.problem);
    out.push({ giftId: g.id, status: "needs_mapping", sentence: placed.landing.sentence });
  }
  // A deposit with a gift missing is a deposit that does not match the bank,
  // so one unmapped gift holds the whole payout back, and says so.
  if (out.length) {
    for (const g of notYet) out.push({ giftId: g.id, status: "held",
      sentence: "Held with the rest of its payout: another gift in it needs a mapping first." });
    return out;
  }
  // QBO-2 item 4: built from the lines Stripe stated, when it stated them, and
  // checked against the bank before anything is claimed.
  const a = PO.assemble({ ref: payoutRef, gifts, money: ctx.money, map: ctx.map, lines: ctx.lines, landingFor });
  const accounts = { depositAccountId: ctx.map.depositAccount.id, feeAccountId: ctx.map.feeAccount ? ctx.map.feeAccount.id : null };
  const build = customerIds => buildPayoutDeposit(payoutRef, a.items.map(x => ({ ...x, customerId: customerIds[x.g.id] || "0" })), { ...accounts,
    refunds: PO.refundLines(a.refunds, id => customerIds[id] || "0"), otherFeeCents: a.otherFeeCents, bankCents: a.bankCents, day: a.day });
  const tried = a.ok ? build({}) : a;
  if (!tried.ok) {
    for (const g of gifts) { await noteUnsendable(ctx, g, tried.sentence, "does_not_foot"); out.push({ giftId: g.id, status: "does_not_foot", sentence: tried.sentence }); }
    for (const r of waiting) out.push({ giftId: r.id, status: "held", sentence: tried.sentence });
    return out;
  }
  const claimed = [];
  for (const g of gifts) {
    const mine = a.sent.get(g.id), gross = BG.total(mine, x => x.g.cents), fee = BG.total(mine, x => x.g.fee_cents || 0);
    const stated = a.bankCents != null;   // a stated payout takes its refunds as lines, so none was taken off the gift
    const c = await claim(ctx, { ...g, cents: gross, fee_cents: fee }, mine[0].landing, "Deposit", { items: mine, netted: stated ? [] : g.refund_keys || [], giftCents: stated ? gross : null, bankCents: a.bankCents });
    if (c) claimed.push({ g, landing: mine[0].landing, claim: c });
    else out.push({ giftId: g.id, status: "already", sentence: "Already sent to QuickBooks. Steward did not send it again." });
  }
  if (!claimed.length) return out;
  const ids = claimed.map(x => x.g.id), withRefunds = [], claims = () => [...claimed.map(x => x.claim), ...withRefunds.map(x => x.claim)];
  const words = { accountName: claimed[0].landing.accountName, date: String(claimed[0].g.date).slice(0, 10) };
  const failAll = async (sentence, code = "refused") => {
    await markFailed(claims(), sentence, code);
    for (const id of ids) out.push({ giftId: id, status: "failed", sentence });
    return out;
  };
  // Somebody else is sending part of it: a deposit missing that part would not match the bank.
  if (claimed.length !== gifts.length) return failAll("Another sync is sending part of this payout. Press Retry in a few minutes.");
  for (const r of a.refunds) {
    const c = await EN.claimEntry(ctx, r, "Deposit");
    if (!c) return failAll("A refund in this payout was already sent by itself, so the deposit would count it twice. Enter this deposit in QuickBooks by hand, then press Skip.");
    withRefunds.push({ ...r, claim: c });
  }
  const customerIds = {}, asks = [], known = inTrouble({ gifts, refunds: waiting }), tryKey = `${payoutRef}:${claimed.map(x => x.claim.attempts).join(".")}`;
  for (const x of claimed) {
    const cust = await CUST.customerFor(ctx, x.g, `${x.g.id}:${x.claim.attempts}`);
    if (cust.ok) { customerIds[x.g.id] = cust.id; continue; }
    if (cust.ask) { asks.push({ x, cust }); continue; }
    if (OUT.stopOf(cust)) {
      if (!await TRY.before(ctx, claims(), cust, known)) for (const id of ids) out.push({ giftId: id, status: "failed", sentence: TRY.SET_ASIDE, trouble: true });
      return out;
    }
    ctx.trouble = null;
    return failAll(plainError(cust, words), codeOf(cust));
  }
  // FIX-296: a person in it has to be told apart first. That gift asks, and the rest of the deposit waits with it.
  if (asks.length) {
    for (const { x, cust } of asks) { await markAsk([x.claim], cust); out.push({ giftId: x.g.id, status: "asks", sentence: cust.sentence }); }
    const asked = new Set(asks.map(y => y.x.claim.id));
    await TRY.release(claims().filter(c => !asked.has(c.id)));
    for (const x of claimed) if (!asked.has(x.claim.id)) out.push({ giftId: x.g.id, status: "held", sentence: "Held with the rest of its payout: another gift in it has a question to answer first." });
    return out;
  }
  const built = build(customerIds);
  if (!built.ok) return failAll(built.sentence);
  const sent = await TRY.sendNew(ctx, { txn: "Deposit", rid: requestId(ctx.orgId, ctx.realmId, "dep", tryKey, built.body), body: built.body, words, known,
    claims: [...claimed.map(x => ({ ...x.claim, customerId: customerIds[x.g.id] })), ...withRefunds.map(x => ({ ...x.claim, customerId: x.customerId || customerIds[x.giftId] }))] });
  if (sent.state === "notsent") return out;
  if (sent.state !== "synced") { for (const id of ids) out.push({ giftId: id, status: "failed", sentence: sent.sentence, trouble: sent.trouble }); return out; }
  const link = txnLink("Deposit", sent.id), sentence = `Sent to QuickBooks in the deposit for payout ${payoutRef}.`;
  // The deposit's own total is counted once, on its first gift.
  ids.forEach((id, i) => out.push({ giftId: id, status: "synced", qboId: sent.id, link, cents: i ? 0 : built.netCents, sentence }));
  for (const x of withRefunds) out.push({ giftId: x.id, status: "synced", qboId: sent.id, link, cents: 0, sentence });
  return out;
}

// ── THE RUN ───────────────────────────────────────────────────────────────
// `giftIds` null with `all` true is Sync all; otherwise only those gifts. The
// caller is a person (routes/finance.js) or the org's own auto-sync tick, and
// `who` is stamped on every row either way.
// BOOKS-1: whether Sync may run at all, for the preview and the send alike: { ok, conn, map } or the refusal.
async function readyToSync({ orgId, giftIds = null, all = false, everyFundMapped = false, onlyConnected = false }) {
  const refuse = (error, sentence, status = 409) => ({ ok: false, status, error, sentence });
  const [org] = await query(`SELECT id, org_kind, qbo_sync_enabled, qbo_auto_sync, timezone FROM orgs WHERE id=?`, [orgId]);
  if (!org || org.qbo_sync_enabled !== true)
    return refuse("not_enabled", "QuickBooks sync is not turned on for this organisation yet.", 403);
  const [conn] = await query(
    `SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor=? AND status <> 'disconnected'`, [orgId, VENDOR]);
  if (!conn) return refuse("not_connected", "QuickBooks is not connected. Connect it from this card, and nothing is sent until you press Sync.");
  const map = readMapping(conn);
  if (require("../orgs/orgKind").isDemoOrg(org) || map.demo)
    return refuse("demo", "This is the demonstration file's example connection. It shows what would be sent, and sends nothing.");
  if (!conn.credentials_sealed && process.env.TEST_MODE !== "1")
    return refuse("not_signed_in", "QuickBooks is not signed in yet. Connect it from this card, then press Sync.");
  if (!conn.realm_id) return refuse("no_company", "Steward does not know which QuickBooks company this is. Connect it again.");
  if (!all && !(Array.isArray(giftIds) && giftIds.length))
    return refuse("nothing_chosen", "Choose the gifts to send, or press Sync all.", 400);
  if (onlyConnected) return { ok: true, conn, map, org };   // FIX-296 part 2: about a gift already there, or the question itself
  // FIX-34 Q: refused here, for the button and the hourly tick alike.
  const gaps = await mappingGaps(orgId, map);
  if (!gaps.ok && (everyFundMapped || !gaps.canSync)) return refuse("needs_mapping", gaps.sentence);
  if (await BANK.mustChoose(orgId, conn, map)) return refuse("needs_bank_choice", BANK.FIRST);
  return { ok: true, conn, map, org };
}

// BOOKS-1 item 3: `shown` is the list the person saw ([{ id, sig }], syncPlan.js). Only those gifts go, and the first
// batch sends nothing at all unless every one of them would still be written exactly as shown.
async function syncGifts({ orgId, giftIds = null, all = false, shown = null, who, tokenFor, limit = RUN_LIMIT, runStartedAt = null, everyFundMapped = false, notSlept = false }) {
  const refuse = (error, sentence, status = 409) => ({ ok: false, status, error, sentence });
  if (shown) { all = true; giftIds = null; }
  const ready = await readyToSync({ orgId, giftIds, all, everyFundMapped });
  if (!ready.ok) return ready;
  const { conn, map, org } = ready;

  // FIX-296 item 3: QuickBooks said how long to wait, or a minute. Nobody asks before that.
  if (OUT.waitUntil(OUT.keptOf(conn))) { const s = await OUT.stateOf(orgId, conn, org); return { ...refuse("wait", s.sentence), stopped: s }; }
  // ONE RUN PER ORG AT A TIME: a second press waits for nothing and holds no
  // database connection. It is told a run is already going.
  const lease = await takeLease(conn);
  if (!lease) return refuse("busy", "A sync is already running for this organisation. Steward did not start a second one; look again in a minute.");
  // HONEST-4 item 2: three failed tries in a row pause the hourly auto-sync; a person's press clears it.
  const PAUSE = require("../finance/qboPause");
  const gate = await PAUSE.beforeRun({ query, run }, conn, who);
  if (!gate.ok) { await dropLease(conn, lease); return refuse("paused", gate.paused.sentence); }

  const ctx = { orgId, realmId: String(conn.realm_id), connId: conn.id, map, who, lease, stop: null,
                token: conn.credentials_sealed && tokenFor ? force => tokenFor(conn, force) : null };
  const results = [];
  let remaining = 0, waitingFresh = null, changed = null, stopped = null;
  const [{ now: runNow }] = await query(`SELECT NOW() AS now`, []);
  let threw = false;
  try {
    const since = startDateOf(conn, map);
    const asked = all ? null : [...new Set(giftIds.map(String))].slice(0, 500);
    const isEntry = id => /^(refund|sale):/.test(id);   // QBO-2: a refund or a register sale asked for by its own id
    const wanted = asked ? asked.filter(id => !isEntry(id)) : null;
    const q = pendingRowsSql(orgId, since, { giftIds: wanted });
    // FIX-296: the tries nobody knows the outcome of. They are finished first, as they were, and nothing new is made from
    // their gifts until then.
    let open = await TRY.openTries(ctx);
    const inOpen = new Set(open.flatMap(t => t.rows.map(r => r.ref)));
    const cap = Math.max(1, Math.min(Number(limit) || RUN_LIMIT, 500));
    let pending = await query(q.sql, q.args);
    // FIX-20 Part 3 · SYNC ALL IN BATCHES. A press of Sync all is one RUN,
    // stamped with when it started, and the screen asks for the next batch
    // until nothing is left. A gift that failed during this run is not tried
    // again in it (it would otherwise be the first hundred rows of every
    // batch, forever); in deposit mode its whole payout is held back with it,
    // because a deposit with a gift missing does not match the bank.
    // The run's start is the SERVER's clock, handed back by the first batch
    // and echoed by the screen, so it is compared with times the same database
    // wrote. A continuing batch does not list the gifts still waiting for a
    // payout again; the first batch already said so.
    const continuing = !!(runStartedAt && !isNaN(new Date(runStartedAt)));
    const runStart = continuing ? new Date(runStartedAt) : runNow;
    if (map.mode === "deposit") {
      if (!continuing) await PO.refresh(orgId, since);
      ctx.money = await PO.load({ orgId, realmId: ctx.realmId, since, pending });
    }
    // FIX-203: dated before the organization was restored, so its bookkeeper may have typed it in by hand. A person sends those.
    // In deposit mode the whole payout waits with them, because a deposit with a gift missing doesn't match the bank. A try left
    // open from before then waits too; one a person made since is finished.
    const wasAsleep = notSlept ? await require("../orgs/asleep").sleptDays(query, orgId) : null, sleptRefs = new Set();
    if (wasAsleep) {
      for (const g of pending) if (g.slept && g.deposit_ref) sleptRefs.add(g.deposit_ref);
      if (ctx.money) for (const [ref, x] of PO.groupsOf([], { ...ctx.money, waiting: ctx.money.waiting.filter(r => wasAsleep(r.day)) }).groups) if (x.refunds.length) sleptRefs.add(ref);
      pending = pending.filter(g => !g.slept && !sleptRefs.has(g.deposit_ref));
      open = open.filter(t => !wasAsleep.wokeAt || new Date(t.lastAt) >= wasAsleep.wokeAt);
    }
    const again = new Map(pending.map(g => [g.id, g]));
    const free = list => list.filter(x => !inOpen.has(x.id));
    pending = free(pending);
    // Refunds of gifts already sent, and register sales. In deposit mode a
    // refund that came out of a stated payout goes inside that deposit instead.
    const refundsNow = map.mode === "deposit" ? null : free(await EN.refundsWaiting(orgId, ctx.realmId, since));
    const salesNow = free((await EN.salesWaiting(orgId, ctx.realmId, since, map)).rows);
    if (ctx.money) ctx.money.waiting = free(ctx.money.waiting);
    const failedThisRun = g => runStart && g.sync_status === "failed" && g.sync_updated_at && new Date(g.sync_updated_at) >= runStart;
    if (shown) {
      const SP = require("./syncPlan"), lines = await GP.loadLines(query, orgId, pending), plan = SP.planOf({ map, pending, lines, money: ctx.money, refunds: refundsNow, sales: salesNow, open });
      ctx.plan = plan;
      if (!continuing) changed = SP.verify({ plan, pending, shown, mode: map.mode });
      const seen = new Map(shown.map(x => [String(x.id), String(x.sig)]));
      // A later batch leaves out a gift that changed since, and in deposit mode its whole deposit.
      const off = g => !seen.has(g.id) || seen.get(g.id) !== plan.sigs.get(g.id);
      const offRefs = new Set(map.mode === "deposit" ? pending.filter(off).map(g => g.deposit_ref) : []);
      pending = changed ? [] : pending.filter(g => !off(g) && !offRefs.has(g.deposit_ref));
      open = open.filter(t => t.rows.some(r => seen.get(r.ref) === t.sig));
    }
    if (asked) open = open.filter(t => t.rows.some(r => asked.includes(r.ref)));
    // One that failed by itself before goes after everything else, unless it is what somebody asked for.
    const late = asked || changed ? [] : open.filter(t => t.known);
    const finishOne = async t => {
      if (runStart && t.lastAt && new Date(t.lastAt) >= runStart) return;   // tried in this run already
      results.push(...await TRY.finish(ctx, t));
    };
    for (const t of changed ? [] : open.filter(x => !late.includes(x))) {
      if (ctx.stop) break;
      await finishOne(t);
      if (t.cleared && !t.gone) { for (const r of t.rows) inOpen.delete(r.ref); if (!shown) pending.push(...t.rows.filter(r => r.table === "gift").map(r => again.get(r.key)).filter(Boolean)); }
    }
    const told = new Set(results.map(r => r.giftId));
    pending = pending.filter(g => !told.has(g.id));
    pending = ctx.stop ? [] : lastIf(pending, g => g.trouble_since);
    if (!wanted && map.mode === "deposit") {
      const heldRefs = new Set(pending.filter(failedThisRun).map(g => g.deposit_ref).filter(Boolean));
      pending = pending.filter(g => !failedThisRun(g) && !(g.deposit_ref && heldRefs.has(g.deposit_ref)));
      // Whole payouts only: the batch takes payouts in order until it holds
      // the cap's worth of gifts, and never splits one across two batches.
      const order = [], byRef = new Map();
      for (const g of pending) {
        if (!g.deposit_ref) continue;
        if (!byRef.has(g.deposit_ref)) { byRef.set(g.deposit_ref, []); order.push(g.deposit_ref); }
        byRef.get(g.deposit_ref).push(g);
      }
      const take = new Set(); let n = 0;
      for (const ref of lastIf(order, r => byRef.get(r).some(g => g.trouble_since))) { if (n >= cap) break; take.add(ref); n += byRef.get(ref).length; }
      const waiting = continuing ? [] : pending.filter(g => !g.deposit_ref);
      remaining = order.filter(r => !take.has(r)).reduce((t, r) => t + byRef.get(r).length, 0);
      pending = [...pending.filter(g => g.deposit_ref && take.has(g.deposit_ref)), ...waiting];
    } else if (!wanted) {
      pending = pending.filter(g => !failedThisRun(g));
      // FIX-296: gifts with a problem somebody has to fix go last, so they never fill a batch and hold the others up.
      if (pending.length > cap) pending = [...pending.filter(g => g.sync_status !== "failed"), ...pending.filter(g => g.sync_status === "failed")];
      remaining = Math.max(0, pending.length - cap);
      waitingFresh = pending.slice(cap).filter(g => g.sync_status !== "failed").length;   // the hourly run doesn't come back for more, so what only waits for a person holds up nothing
      pending = pending.slice(0, cap);
    } else {
      pending = pending.slice(0, cap);
    }
    // A gift asked for by id and not pending says why, rather than vanishing.
    if (wanted) {
      const seen = new Set(pending.map(g => g.id));
      const missing = ctx.stop ? [] : wanted.filter(id => !seen.has(id) && !told.has(id));
      if (missing.length) {
        const rows = await query(
          `SELECT g.id, g.date, s.status, s.qbo_id, s.txn_type FROM gifts g
             LEFT JOIN gift_bookkeeping_syncs s ON s.org_id=g.org_id AND s.gift_id=g.id AND s.vendor=? AND s.realm_id=?
            WHERE g.org_id=? AND g.id = ANY(?)`, [VENDOR, ctx.realmId, orgId, missing]);
        const byId = new Map(rows.map(r => [r.id, r]));
        for (const id of missing) {
          const r = byId.get(id);
          results.push(!r ? { giftId: id, status: "not_found", sentence: "Steward has no such gift in this organisation." }
            : (r.date == null || r.date === "") && r.status !== "synced" ? { giftId: id, status: "undated", sentence: "This gift " + UNDATED_REASON }
            : r.status === "synced" ? { giftId: id, status: "already", qboId: r.qbo_id, link: txnLink(r.txn_type, r.qbo_id),
                sentence: "Already in QuickBooks. Steward did not send it again." }
            : r.status === "skipped" ? { giftId: id, status: "skipped", sentence: "Skipped. Put it back in Pending to send it." }
            : r.status === "sending" ? { giftId: id, status: "already", sentence: "Being sent right now. Steward did not send it twice." }
            : { giftId: id, status: "not_pending", sentence: "This gift is not one QuickBooks sync sends (it is before the start date, a refund, a sample, or not cash)." });
        }
      }
    }
    // MOPUP-3: each gift's fund lines, so a split gift is sent split.
    ctx.lines = await GP.loadLines(query, orgId, pending);
    if (map.mode === "deposit") {
      // In deposit mode the unit is the payout: Sync on one gift sends its
      // whole payout, so the deposit equals what reached the bank.
      let pool_ = pending;
      if (wanted) {
        const refs = [...new Set(pending.map(g => g.deposit_ref).filter(Boolean))];
        if (refs.length) {
          const all_ = pendingRowsSql(orgId, since);
          pool_ = await query(all_.sql, all_.args);
          await PO.load({ orgId, realmId: ctx.realmId, since, pending: pool_ });
          pool_ = free(pool_).filter(g => refs.includes(g.deposit_ref) || wanted.includes(g.id));
          ctx.lines = await GP.loadLines(query, orgId, pool_);
          ctx.money.refundsByGift = await EN.refundsOf(orgId, pool_.map(g => g.id));
        }
      }
      for (const g of pool_) if (!g.deposit_ref)
        results.push({ giftId: g.id, status: "waiting", sentence: "Waiting for its payout: a deposit is made when the gift is matched to the payout it arrived in." });
      const { groups } = PO.groupsOf(pool_, ctx.money);
      for (const [refKey, x] of lastIf([...groups], y => inTrouble(y[1]))) { if (ctx.stop) break; if (x.gifts.length) results.push(...await syncPayout(ctx, refKey, x)); }
    } else {
      for (const g of pending) { if (ctx.stop) break; const r = await syncSalesReceipt(ctx, g); if (r) results.push(r); }
    }
    // QBO-2 item 3: once every gift has had its turn, what takes money back and
    // what isn't a gift, read again so a refund already inside a deposit is gone.
    if (!changed && !ctx.stop && remaining === 0) {
      const money = map.mode === "deposit" ? { ...ctx.money, waiting: free(await EN.refundsWaiting(orgId, ctx.realmId, since)) } : null;
      const refunds = money ? PO.groupsOf([], money).alone : free(await EN.refundsWaiting(orgId, ctx.realmId, since));
      const ok = new Map(shown ? shown.map(x => [String(x.id), String(x.sig)]) : []);
      let extra = [...refunds, ...salesNow].filter(x => !told.has(x.id) && !(x.syncStatus === "failed" && runStart && x.syncUpdatedAt && new Date(x.syncUpdatedAt) >= runStart));
      if (wasAsleep) extra = extra.filter(x => !wasAsleep(x.day));
      if (shown) extra = extra.filter(x => ok.get(x.id) === EN.sigOf(x, map));
      else if (asked) {
        extra = extra.filter(x => asked.includes(x.id));
        for (const id of asked.filter(y => isEntry(y) && !extra.some(x => x.id === y) && !results.some(x => x.giftId === y)))
          results.push({ giftId: id, status: "already", sentence: "Nothing is waiting for this one: it went already, or it goes inside its payout's deposit." });
      }
      remaining = Math.max(0, extra.length - cap);
      for (const x of lastIf(extra, y => y.known).slice(0, cap)) {
        if (ctx.stop) break;
        const r = x.waits ? { giftId: x.id, status: "waiting", sentence: x.waits } : await EN.sendEntry(ctx, x, { itemFor, codeOf, markAsk });
        if (r) results.push(r);
      }
    }
    if (remaining === 0 || (everyFundMapped && waitingFresh === 0)) for (const t of late) { if (ctx.stop) break; await finishOne(t); }
    if (remaining === 0) await OUT.settle(ctx);
    if (ctx.stop) remaining = 0;   // an older screen asks for the next batch while anything remains
  } catch (e) { threw = true; throw e; } finally {
    await PAUSE.afterRun({ run }, conn, { results, threw, stop: ctx.stop }).catch(e => console.error("[qbo-pause]", e.message));
    const sentNow = results.some(r => r.status === "synced");
    const kept = threw || !(ctx.stop || ctx.answered) ? undefined : await OUT.after(conn, ctx.stop, { sent: sentNow });
    if (kept) stopped = await OUT.stateOf(orgId, { ...conn, sync_stop: kept }, org);
    // FIX-296: a day without QuickBooks, or a sign-in it won't take, is the connection's to say, before any one gift.
    const problem = stopped && (stopped.long || stopped.why === "signin") ? stopped.sentence : null;   // FIX-296 item 6: gifts with a problem are counted by standing.js, live
    await run(
      `UPDATE bookkeeping_connections SET last_sent_at=CASE WHEN ? THEN NOW() ELSE last_sent_at END,
              last_error=?, last_error_at=CASE WHEN ? THEN NOW() ELSE last_error_at END, updated_at=NOW()
        WHERE id=? AND org_id=?`, [sentNow, problem, !!problem, conn.id, orgId]);
    await dropLease(conn, ctx.lease);
  }
  if (changed) return refuse("changed", changed);
  const count = s => results.filter(r => r.status === s).length;
  const synced = count("synced"), failed = count("failed") + count("needs_mapping") + count("does_not_foot"), asks = count("asks"), already = count("already");
  // What went, in cents: a deposit at what reached the bank, a refund as minus.
  const sentCents = BG.total(results.filter(r => r.status === "synced"), r => r.cents || 0);
  return {
    ok: true, synced, failed, already, asks, results, remaining, sentCents, stopped: stopped || (ctx.stop ? { why: ctx.stop.why, sentence: plainError(ctx.stop.why === "lost" ? { kind: "lost" } : { kind: "auth", sentence: "QuickBooks was disconnected, so Steward stopped. Nothing more was sent." }) } : null),
    runStartedAt: runStartedAt && !isNaN(new Date(runStartedAt)) ? new Date(runStartedAt).toISOString() : new Date(runNow).toISOString(),
    batchSize: Math.max(1, Math.min(Number(limit) || RUN_LIMIT, 500)),
    sentence: stopped || ctx.stop ? [synced ? `${synced} sent to QuickBooks.` : null, stopped ? stopped.sentence : null].filter(Boolean).join(" ") || "Steward stopped before anything was sent."
      : !results.length ? "Nothing was waiting. Every gift in Pending is already in QuickBooks or skipped."
      : [synced ? `${synced} sent to QuickBooks` : null,
         failed ? `${failed} could not go yet and ${failed === 1 ? "stays" : "stay"} in Pending with the reason` : null,
         asks ? `${asks} ${asks === 1 ? "waits" : "wait"} for your answer about who it is` : null,
         already ? `${already} already there, not sent again` : null].filter(Boolean).join("; ").concat(".").replace(/^\.$/, "Nothing could go yet. Pending says why beside each one."),
  };
}

// ── FIX-34 Q · WHAT WAS SENT: THE ONE COUNT ──────────────────────────────
// The QuickBooks card on Connections and the sync panel both say how much has
// gone, and both read THIS: gifts whose sync row is `synced` for the company
// the connection points at, since a day. The card read INT-2's deposit table,
// which this path never writes, and so said "0 deposits sent" after a send.
async function sentSummary(orgId, sinceDate) {
  const [r] = await query(
    `SELECT COUNT(DISTINCT s.qbo_id)::int AS entries, COUNT(*)::int AS gifts,
            COALESCE(SUM(s.amount_cents), 0)::bigint AS cents, MAX(s.synced_at) AS last_at
       FROM gift_bookkeeping_syncs s
      WHERE s.org_id=? AND s.vendor='${VENDOR}' AND s.status='synced'
        AND s.realm_id = (SELECT COALESCE(bc.realm_id, '') FROM bookkeeping_connections bc
                           WHERE bc.org_id = s.org_id AND bc.vendor = '${VENDOR}' AND bc.status <> 'disconnected' LIMIT 1)
        AND ${orgTime.orgDayWindowSql("s.synced_at", orgTime.orgTzSql("s.org_id"), "?", null)}`, [orgId, sinceDate]);
  return { entries: Number(r && r.entries) || 0, gifts: Number(r && r.gifts) || 0,
           cents: Number(r && r.cents) || 0, lastAt: (r && r.last_at) || null };
}
// What the card's line under the name says: what the code sends, per mode.
function sendsSentence(map) {
  return map && map.mode === "deposit"
    ? "Each payout becomes one deposit in QuickBooks. Nothing is sent twice."
    : "Each gift becomes one sales receipt in QuickBooks. Nothing is sent twice.";
}

// ── THE LISTS FOR THE MAPPING SCREEN ──────────────────────────────────────
// The real chart of accounts and classes, asked of the company itself, so
// staff choose from what exists rather than typing an id from memory.
async function fetchLists(ctx) {
  const a = await qboQuery(ctx, "select Id, Name, FullyQualifiedName, AccountType, AccountSubType, Active from Account where Active = true maxresults 1000");
  if (!a.ok) return { ok: false, sentence: plainError(a) };
  // A company with class tracking off answers the class query with nothing
  // or a refusal; either way there are simply no classes to offer.
  const c = await qboQuery(ctx, "select Id, Name, FullyQualifiedName, Active from Class where Active = true maxresults 1000");
  const accounts = (a.rows.Account || []).map(x => ({ id: String(x.Id), name: x.FullyQualifiedName || x.Name,
    type: x.AccountType || null, subType: x.AccountSubType || null }));
  const classes = c.ok ? (c.rows.Class || []).map(x => ({ id: String(x.Id), name: x.FullyQualifiedName || x.Name })) : [];
  const byName = (p, q2) => String(p.name).localeCompare(String(q2.name));
  // QBO-2 item 2: locations, which QuickBooks' API calls departments. The same rule: none to offer is not an error.
  const loc = await qboQuery(ctx, "select Id, Name, FullyQualifiedName, Active from Department where Active = true maxresults 1000");
  // FIX-296 item 7: a company can keep a class on each line, one for a whole entry, or none at all.
  const pref = await qboCall(ctx, "GET", "preferences"), acc = ((pref.ok && pref.body && pref.body.Preferences) || {}).AccountingInfoPrefs || null;
  const classPer = !acc || (acc.ClassTrackingPerTxn == null && acc.ClassTrackingPerTxnLine == null) ? null : acc.ClassTrackingPerTxnLine ? "line" : acc.ClassTrackingPerTxn ? "entry" : "none";
  const locations = loc.ok ? (loc.rows.Department || []).map(x => ({ id: String(x.Id), name: x.FullyQualifiedName || x.Name })) : [];
  return { ok: true, accounts: accounts.sort(byName), classPer, classes: classPer === "none" ? [] : classes.sort(byName), locations: locations.sort(byName),
    income: accounts.filter(x => /income/i.test(x.type || "")).sort(byName),
    deposit: accounts.filter(x => /^(bank|other current asset)$/i.test(x.type || "")).sort(byName),
    expense: accounts.filter(x => /expense|cost of goods/i.test(x.type || "")).sort(byName) };
}

// ── WHAT STEWARD CAN SEE ──────────────────────────────────────────────────
// INT-PROD-1: right after a connect, the proof that it is the right company
// and that reading works: the company's name, how many customers and payments
// it holds, and the latest five of each. Four GETs; nothing is written to
// QuickBooks and nothing is stored in Steward.
async function fetchCompanyName(ctx) {
  const info = await qboCall(ctx, "GET", `companyinfo/${encodeURIComponent(ctx.realmId)}`);
  const ci = (info.ok && info.body && info.body.CompanyInfo) || {};
  return ci.CompanyName || ci.LegalName || null;
}
async function fetchPreview(ctx) {
  const info = await qboCall(ctx, "GET", `companyinfo/${encodeURIComponent(ctx.realmId)}`);
  if (!info.ok) return { ok: false, sentence: plainError(info) };
  const ci = (info.body && info.body.CompanyInfo) || {};
  const count = async entity => {
    const r = await qboQuery(ctx, `select count(*) from ${entity}`);
    return r.ok && Number.isFinite(Number(r.rows.totalCount)) ? Number(r.rows.totalCount) : null;
  };
  const cust = await qboQuery(ctx, "select Id, DisplayName, MetaData from Customer orderby MetaData.LastUpdatedTime desc maxresults 5");
  const pay = await qboQuery(ctx, "select Id, TxnDate, TotalAmt, CustomerRef from Payment orderby TxnDate desc maxresults 5");
  return {
    ok: true,
    company: { name: ci.CompanyName || ci.LegalName || null, country: ci.Country || null },
    customerCount: await count("Customer"),
    paymentCount: await count("Payment"),
    customers: cust.ok ? (cust.rows.Customer || []).map(x => ({ id: String(x.Id), name: x.DisplayName || null })) : [],
    payments: pay.ok ? (pay.rows.Payment || []).map(x => ({ id: String(x.Id), date: x.TxnDate || null,
      amount: x.TotalAmt != null ? Number(x.TotalAmt) : null, customer: (x.CustomerRef && x.CustomerRef.name) || null })) : [],
  };
}

module.exports = {
  docNumber, qstr, codeOf, VENDOR, NO_FUND, MINOR_VERSION, apiBase, environment, appHost, txnLink,
  RUN_LIMIT, readMapping, startDateOf, landingFor, pendingWhere, pendingRowsSql, plainError, requestId,
  undatedWaiting, UNDATED_REASON, buildSalesReceipt, buildPayoutDeposit, syncGifts, readyToSync, previewSync: o => require("./syncPlan").previewSync(o), lastMapping: (...a) => require("./lastMapping").lastMapping(...a), mappingGaps, lastDaySent: require("../finance/booksFacts").lastDaySent, sentSummary, sendsSentence, receiptMemo, fetchLists, fetchPreview, fetchCompanyName, qboCall, qboQuery, safeName,
  takeLease, dropLease, itemFor, describe, PLACES,   // FIX-296 part 2 (changed.js)
};
