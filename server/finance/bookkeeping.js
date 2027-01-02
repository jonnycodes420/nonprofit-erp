// server/finance/bookkeeping.js — sending to the accounting system: the bookkeeping connection, its
// mapping, the send and the agreement, QuickBooks (send and read) and Xero, and
// disconnecting.
//
// SPLIT-4: moved VERBATIM from routes/finance.js. Nothing in it changed.
//
// routes/finance.js mounts it: its router sits inside finance.js's r0 at the place
// its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/finance.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r0: express.Router(),
};

// PARITY-2 Part 5: set by mount() to the QuickBooks auto-sync, so the hourly
// tick runs the same engine the Sync button does.
let sharedProcessQboAutoSync = null;
// QBO-IN: set by mount() to the automatic QuickBooks read.
let sharedProcessQboAutoRead = null;
let sharedProcessXeroAutoSync = null;

function mount(ctx) {
const {
  accessTokenFor, actor, bookkeepingMod, checkWriteAccess, oauthKeyFor, orgTime, orgToday, orgTz, qboSyncMod,
  query, recalcDonorSummary, recalcPledgePayment, recordGift, requireAdmin, requireAuth, revokeIntuit, run,
  wrap,
} = ctx;
let app = routers.r0;
require("../qbo/payouts").useStripe(ctx.stripe || null);   // QBO-2 item 4: the one donation client, to read payouts with
const FIG = require("../qbo/entryFigure"), KINDS = require("../qbo/kinds"), EN = require("../qbo/entries");
// BOOKS-1: the morning check against QuickBooks, and the list Sync shows before it sends.
require("./booksMorning").mount(ctx);
app.use(require("./booksMorning").routers.r0);
require("./qboChanges").mount(ctx); app.use(require("./qboChanges").routers.r0);   // FIX-296 part 2: a gift changed after it went

// The accounting connection, its mapping, and whether it is ready to send.
app.get("/bookkeeping", requireAuth, wrap(async (req, res) => {
  const BK = await bookkeepingMod();
  const orgId = req.user.orgId;
  const rows = await query(
    `SELECT id, vendor, status, realm_id, mapping, donor_names, last_sent_at, last_error, last_error_at
       FROM bookkeeping_connections WHERE org_id=? AND status <> 'disconnected'`, [orgId]);
  const funds = await query(`SELECT id, name, restricted FROM fin_funds WHERE org_id=? ORDER BY name`, [orgId]);
  const sourceRows = await query(
    `SELECT DISTINCT provider, display_name FROM giving_sources WHERE org_id=? AND status <> 'disconnected'`, [orgId]);
  const sourceKeys = sourceRows.map(r => r.provider).concat(["stripe"]);
  const sources = [...new Set(sourceKeys)];
  // FIX-9 Part A.6 — A PROVIDER IS ITS LABEL. The mapping screen printed the
  // raw registry keys ("givebutter settles to", "paypal settles to"), which is
  // the database talking to the person filling in their bank accounts.
  const { sourceLabel } = await import("../../shared/givingSources.js");
  const sourceLabels = Object.fromEntries(sources.map(k => [k, sourceLabel({ provider: k, display_name: (sourceRows.find(r => r.provider === k) || {}).display_name }) || k]));
  const connections = rows.map(r => {
    const mapping = (typeof r.mapping === "string" ? JSON.parse(r.mapping || "{}") : r.mapping) || {};
    const ready = BK.mappingReady({
      funds: funds.map(f => ({ id: f.id, name: f.name, accountId: (mapping.funds || {})[f.id] || null })),
      feeAccountId: mapping.feeAccountId || null,
      depositAccounts: mapping.depositAccounts || {},
    }, { sources });
    const sends = BK.VENDORS[r.vendor]?.sends !== false;
    return { id: r.id, vendor: r.vendor, vendorLabel: BK.VENDORS[r.vendor]?.label || r.vendor, sends,
      secondAxisLabel: BK.VENDORS[r.vendor]?.secondAxisLabel || null,
      status: r.status, realmId: r.realm_id || null, donorNames: r.donor_names === true,
      lastSentAt: r.last_sent_at, lastError: r.last_error, lastErrorAt: r.last_error_at,
      mapping, ...ready,
      // FIX-20 Part 4: a vendor Steward does not send to is never "ready to send".
      ...(sends ? {} : { ready: false, sentence: BK.VENDORS[r.vendor].notSendingSentence }) };
  });
  // PARITY-2 Part 5: where QuickBooks sync is on, its own panel (chosen from
  // the company's real chart of accounts) is the QuickBooks mapping, and this
  // typed-text one stays for Xero.
  const [qboOrg] = await query("SELECT qbo_sync_enabled FROM orgs WHERE id=?", [orgId]);
  res.json({
    qboSyncEnabled: !!(qboOrg && qboOrg.qbo_sync_enabled === true),
    connections, vendors: BK.VENDORS, mappingParts: BK.MAPPING_PARTS,
    funds: funds.map(f => ({ id: f.id, name: f.name, restricted: f.restricted === true })),
    sources, sourceLabels,
    // Said once, here, because it is the sentence an organisation needs before
    // it hands Steward write access to its books.
    definition: "Steward sends one deposit per payout: the gifts inside it split by fund, the processing fee as a negative line, and a net that equals what hit the bank. It never sends the same payout twice, it never sends event or shop takings as donations, and it sends donor names only if you turn that on.",
    donorNamesDefault: "Off. Most organizations do not want their donor list mirrored into a bookkeeping system.",
  });
}));

// The mapping, saved as one document because it is edited as one screen.
// NOTHING IS SENT UNTIL IT IS SAVED, and that is literal: the send route
// re-asks shared/bookkeeping.js and refuses.
app.put("/bookkeeping/:id/mapping", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const BK = await bookkeepingMod();
  const orgId = req.user.orgId;
  const [c] = await query("SELECT id, vendor, mapping FROM bookkeeping_connections WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "Not found" });
  const m = req.body?.mapping;
  if (!m || typeof m !== "object") return res.status(400).json({ error: "mapping_required" });
  // Fund ids are checked against THIS org's funds. An id off a request body is
  // never trusted to be one, for the same reason a campaign id never is.
  const funds = await query("SELECT id FROM fin_funds WHERE org_id=?", [orgId]);
  const mine = new Set(funds.map(f => f.id));
  const clean = {
    funds: Object.fromEntries(Object.entries(m.funds || {}).filter(([k]) => mine.has(k))),
    classes: Object.fromEntries(Object.entries(m.classes || {}).filter(([k]) => mine.has(k))),
    revenueAccounts: m.revenueAccounts && typeof m.revenueAccounts === "object" ? m.revenueAccounts : {},
    feeAccountId: m.feeAccountId ? String(m.feeAccountId) : null,
    depositAccounts: m.depositAccounts && typeof m.depositAccounts === "object" ? m.depositAccounts : {},
  };
  // PARITY-2 Part 5: the QuickBooks sync mapping lives beside this one and is
  // saved by its own route; this save carries it over untouched.
  const prior = (typeof c.mapping === "string" ? JSON.parse(c.mapping || "{}") : c.mapping) || {};
  if (prior.qbo) clean.qbo = prior.qbo;
  const donorNames = req.body?.donorNames === true;
  await run(`UPDATE bookkeeping_connections SET mapping=?::jsonb, donor_names=?, updated_at=NOW()
              WHERE id=? AND org_id=?`, [JSON.stringify(clean), donorNames, req.params.id, orgId]);
  res.json({ ok: true, mapping: clean, donorNames,
    sentence: BK.VENDORS[c.vendor]?.sends === false
      ? `Saved. ${BK.VENDORS[c.vendor].notSendingSentence}`
      : "Saved. Nothing has been sent." });
}));

// ── THE SEND ───────────────────────────────────────────────────────────────
// One payout, once, ever. The ledger row is claimed FIRST: an INSERT that
// conflicts means somebody (or yesterday's scheduled run, or a retry after a
// timeout) already has this payout, and the honest answer is to report that
// rather than to send a second deposit.
app.post("/bookkeeping/:id/send", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const BK = await bookkeepingMod();
  const orgId = req.user.orgId, who = actor(req);
  const [c] = await query("SELECT * FROM bookkeeping_connections WHERE id=? AND org_id=? AND status <> 'disconnected'",
    [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "Not found" });
  // FIX-20 Part 4: a vendor Steward cannot really send to is refused here,
  // before anything is claimed, so no row ever says a deposit went.
  if (BK.VENDORS[c.vendor] && (BK.VENDORS[c.vendor].sends === false || BK.VENDORS[c.vendor].depositSend === false))
    return res.status(409).json({ error: "send_not_available", sentence: BK.VENDORS[c.vendor].notSendingSentence });
  const mapping = { ...((typeof c.mapping === "string" ? JSON.parse(c.mapping || "{}") : c.mapping) || {}),
                    donorNames: c.donor_names === true };

  const payouts = Array.isArray(req.body?.payouts) ? req.body.payouts : [];
  if (!payouts.length) return res.status(400).json({ error: "no_payouts",
    sentence: "Steward had no payouts to send. Payouts arrive from the connections that settle to your bank." });

  const out = { sent: 0, alreadySent: 0, refused: 0, results: [] };
  for (const p of payouts.slice(0, 200)) {
    const payoutId = String(p?.payout?.id || "").trim();
    if (!payoutId) { out.refused++; out.results.push({ payoutId: null, status: "refused", sentence: "A payout with no id cannot be sent once, so it is not sent at all." }); continue; }

    const built = BK.buildDeposit(p.payout, p.gifts || [], p.revenue || [], mapping);
    if (!built.ok) {
      out.refused++;
      out.results.push({ payoutId, status: "refused", sentence: built.sentence, problem: built.problem,
        differenceCents: built.differenceCents ?? null });
      continue;
    }

    // CLAIM IT FIRST. The unique index on (org, vendor, payout) is the
    // guarantee, and a conflict here is the correct, quiet answer to "send
    // everything again".
    const claimed = await query(
      `INSERT INTO bookkeeping_deposits (id,org_id,connection_id,vendor,payout_id,source_key,idempotency_key,
                                         status,net_cents,deposit_on,lines,created_by,created_by_name)
       VALUES (?,?,?,?,?,?,?,'sending',?,?,?::jsonb,?,?)
       ON CONFLICT (org_id, vendor, payout_id) DO NOTHING
       RETURNING id`,
      [newId("bkd"), orgId, c.id, c.vendor, payoutId, built.deposit.sourceKey || null,
       built.deposit.idempotencyKey, built.deposit.netCents, built.deposit.date,
       JSON.stringify(built.deposit.lines), who.id, who.name]);
    if (!claimed.length) {
      const [existing] = await query(
        `SELECT status, vendor_deposit_id, net_cents FROM bookkeeping_deposits
          WHERE org_id=? AND vendor=? AND payout_id=?`, [orgId, c.vendor, payoutId]);
      out.alreadySent++;
      out.results.push({ payoutId, status: "already_sent", vendorDepositId: existing?.vendor_deposit_id || null,
        sentence: "This payout has already been sent to your accounting system. Steward did not send it again." });
      continue;
    }

    // THE VENDOR CALL. Without credentials there is nothing to call, and that
    // is the state every organisation is in until Jonathan's Intuit and Xero
    // apps exist. The ledger row stays, marked, so the next attempt is still
    // the SAME payout rather than a second one.
    // Where to send. The env var still wins, because it is how a sandbox is
    // pointed at; what changed with INT-OAUTH is that an org holding real
    // tokens is connected whether or not anybody set one.
    const base = (c.vendor === "quickbooks" ? process.env.INTUIT_API_BASE : process.env.XERO_API_BASE)
      || (c.credentials_sealed ? (c.vendor === "quickbooks"
            ? "https://quickbooks.api.intuit.com/v3" : "https://api.xero.com/api.xro/2.0") : null);
    if (!base) {
      await run(`UPDATE bookkeeping_deposits SET status='failed', last_error=?, updated_at=NOW()
                  WHERE org_id=? AND vendor=? AND payout_id=?`,
        ["not connected to the accounting system yet", orgId, c.vendor, payoutId]);
      out.refused++;
      out.results.push({ payoutId, status: "not_connected",
        sentence: `Steward built the deposit and did not send it: this organization is not connected to ${BK.VENDORS[c.vendor].label} yet. The deposit is held against this payout, so connecting later sends it once.` });
      continue;
    }
    try {
      // THE TOKEN, REFRESHED BEFORE IT EXPIRES. `accessTokenFor` renews with
      // five minutes to spare; a 401 from the vendor is the one other trigger,
      // and it is retried ONCE against the same claimed deposit row, so a
      // stale token costs a renewal and never a second deposit.
      const post = tok => fetch(`${base}/deposits`, {
        method: "POST",
        headers: { "Content-Type": "application/json",
                   "Idempotency-Key": built.deposit.idempotencyKey,
                   ...(tok ? { Authorization: "Bearer " + tok } : {}),
                   ...(c.realm_id ? { "X-Realm-Id": c.realm_id } : {}) },
        body: JSON.stringify(built.deposit),
      });
      // A connection WITHOUT sealed credentials is one pointed at an explicit
      // base by env: the sandbox and the local mock, which is how INT-2's
      // one-deposit guarantee is exercised and how every org sat before this
      // build. It sends unauthenticated, exactly as it did. A connection that
      // holds tokens takes the token path, and only that path refreshes.
      let tok = c.credentials_sealed ? await accessTokenFor(orgId, c, oauthKeyFor(c.vendor)) : null;
      if (tok && !tok.ok) throw new Error(tok.body.sentence);
      let r = await post(tok ? tok.accessToken : null);
      if (r.status === 401 && tok) {
        tok = await accessTokenFor(orgId, c, oauthKeyFor(c.vendor), { force: tok.accessToken });
        if (!tok.ok) throw new Error(tok.body.sentence);
        r = await post(tok.accessToken);
      }
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        console.error(`[bookkeeping] ${c.vendor} answered ${r.status} for payout ${payoutId}`);
        throw new Error(body?.error || "the accounting system did not accept it");
      }
      await run(`UPDATE bookkeeping_deposits SET status='sent', vendor_deposit_id=?, sent_at=NOW(), last_error=NULL, updated_at=NOW()
                  WHERE org_id=? AND vendor=? AND payout_id=?`,
        [body?.id || null, orgId, c.vendor, payoutId]);
      out.sent++;
      out.results.push({ payoutId, status: "sent", vendorDepositId: body?.id || null, sentence: built.sentence });
    } catch (e) {
      // NOT deleted. A timeout means Steward does not know whether the call
      // landed; deleting the row here is what turns one deposit into two.
      await run(`UPDATE bookkeeping_deposits SET status='failed', last_error=?, updated_at=NOW()
                  WHERE org_id=? AND vendor=? AND payout_id=?`,
        [String(e.message || e).slice(0, 300), orgId, c.vendor, payoutId]);
      out.refused++;
      out.results.push({ payoutId, status: "failed", sentence: `Steward could not finish sending this one: ${e.message}. It is held against this payout, so a retry sends it once, not twice.` });
    }
  }
  await run(`UPDATE bookkeeping_connections SET last_sent_at=NOW(), updated_at=NOW() WHERE id=? AND org_id=?`,
    [c.id, orgId]);
  res.json({ ...out,
    definition: "One deposit per payout, ever. A payout Steward has already sent is reported as already sent and is not sent again." });
}));

// ── DO THE TWO AGREE? ──────────────────────────────────────────────────────
// A month of Steward's deposits beside the accounting system's, matched on the
// payout. Anything on either side with no partner is LISTED rather than netted
// off, because the row that is missing is the whole value of the view.
app.get("/bookkeeping/:id/agreement", requireAuth, wrap(async (req, res) => {
  const BK = await bookkeepingMod();
  const orgId = req.user.orgId;
  const [c] = await query("SELECT * FROM bookkeeping_connections WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "Not found" });
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || "")) ? String(req.query.month)
    : String(orgToday(await orgTz(orgId))).slice(0, 7);                // ORG_TZ_SEAM_OK
  const mine = await query(
    `SELECT payout_id, net_cents, deposit_on, status, vendor_deposit_id FROM bookkeeping_deposits
      WHERE org_id=? AND vendor=? AND deposit_on LIKE ? ORDER BY deposit_on`, [orgId, c.vendor, `${month}%`]);
  // The vendor's side. Without credentials Steward has nothing to compare
  // against and says so rather than showing a one-sided view that reads like
  // agreement.
  let theirs = null;
  const base = c.vendor === "quickbooks" ? process.env.INTUIT_API_BASE : process.env.XERO_API_BASE;
  if (base) {
    try {
      const r = await fetch(`${base}/deposits?month=${encodeURIComponent(month)}`,
        { headers: c.realm_id ? { "X-Realm-Id": c.realm_id } : {} });
      const body = await r.json().catch(() => ({}));
      theirs = Array.isArray(body?.deposits) ? body.deposits : [];
    } catch { theirs = null; }
  }
  const stewardSide = mine.filter(m => m.status === "sent")
    .map(m => ({ payoutId: m.payout_id, netCents: Number(m.net_cents), on: m.deposit_on }));
  const result = theirs
    ? BK.agree(stewardSide, theirs, { month })
    : { month, matched: [], onlyInSteward: stewardSide, onlyInVendor: [], differing: [],
        stewardCents: stewardSide.reduce((t, s) => t + s.netCents, 0), vendorCents: null,
        agreed: null,
        sentence: `Steward sent ${stewardSide.length} deposit${stewardSide.length === 1 ? "" : "s"} this month. It cannot read ${BK.VENDORS[c.vendor].label} back yet, so it is not claiming the two agree.` };
  res.json({ ...result, vendor: c.vendor, vendorLabel: BK.VENDORS[c.vendor].label,
    held: mine.filter(m => m.status !== "sent").map(m => ({ payoutId: m.payout_id, status: m.status, netCents: Number(m.net_cents) })),
    definition: "Every deposit Steward sent this month beside the ones in your accounting system, matched on the payout. Anything on either side with no partner is listed, never quietly netted off." });
}));
async function qboConnection(orgId) {
  const [c] = await query(
    `SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='quickbooks' AND status <> 'disconnected'`, [orgId]);
  return c || null;
}
async function qboEnabled(orgId) {
  const [o] = await query("SELECT qbo_sync_enabled, qbo_auto_sync, org_kind FROM orgs WHERE id=?", [orgId]);
  return o || null;
}
const qboOff = res => res.status(403).json({ error: "qbo_not_enabled",
  sentence: "QuickBooks sync is not turned on for this organization yet. The bookkeeper file on this page works without it." });
const qboTokenFor = orgId => (conn, force) => accessTokenFor(orgId, conn, "intuit", { force });

// The connection, the mapping and the switches.
app.get("/qbo", requireAuth, wrap(async (req, res) => {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) return res.json({ enabled: false,
    sentence: "QuickBooks sync is not turned on for this organization. The bookkeeper file does the same job by hand." });
  const c = await qboConnection(orgId);
  const map = QS.readMapping(c);
  const funds = await query(`SELECT id, name, restricted FROM fin_funds WHERE org_id=? ORDER BY name`, [orgId]);
  const campaigns = await query(
    `SELECT id, name, type FROM campaigns WHERE org_id=? ORDER BY created_at DESC LIMIT 300`, [orgId]);
  const demo = require("../orgs/orgKind").isDemoOrg(org) || map.demo;
  // FIX-20 Part 2 · A DIFFERENT COMPANY. Said once, before the first sync to
  // it: what was sent to the other company is not in this one's books, so
  // this company's sent list starts empty.
  let companySentence = null;
  if (c && c.realm_id) {
    const [n] = await query(
      `SELECT COUNT(*) FILTER (WHERE realm_id = ?)::int AS here, COUNT(*) FILTER (WHERE realm_id <> ?)::int AS elsewhere
         FROM gift_bookkeeping_syncs WHERE org_id=? AND vendor='quickbooks' AND status='synced'`,
      [String(c.realm_id), String(c.realm_id), orgId]);
    if (n && n.here === 0 && n.elsewhere > 0)
      companySentence = `This is a different QuickBooks company from the one Steward sent ${n.elsewhere} ${n.elsewhere === 1 ? "gift" : "gifts"} to before, so nothing has been sent here yet and every gift in Pending goes to this company once, including ones already in the other company.`;
  }
  // FIX-34 Q: what is still to map, and what has been sent (the one count the
  // Connections card reads too).
  const gaps = c ? await QS.mappingGaps(orgId, map) : { ok: false, funds: [], sentence: null };
  const sent = c ? await QS.sentSummary(orgId, "1970-01-01") : null;
  res.json({
    enabled: true, autoSync: org.qbo_auto_sync === true, demo, companySentence,
    paused: c ? require("./qboPause").pausedOf(c, (await query("SELECT timezone FROM orgs WHERE id=?", [orgId]))[0]?.timezone || undefined) : null,   // HONEST-4 item 2
    stopped: c && !demo ? await require("../qbo/outage").stateOf(orgId, c, { ...org, ...(await orgTz(orgId)) }) : null,   // FIX-296 item 3
    mappingReady: gaps.ok, canSync: !!gaps.canSync,
    mappingGaps: gaps.ok ? null : { funds: gaps.funds, depositAccount: gaps.depositAccount, feeAccount: gaps.feeAccount, sentence: gaps.sentence },
    sent,
    mappingOtherCompany: map.otherCompany === true,
    askBank: await require("../qbo/bankChoice").mustChoose(orgId, c, map),   // FIX-296 item 7: how card money reaches the bank, before the first send
    batchSize: QS.RUN_LIMIT,
    environment: QS.environment(),
    connection: c ? { id: c.id, realmId: c.realm_id, companyName: c.company_name || null, signedIn: !!c.credentials_sealed,
      connectedAt: c.created_at, lastSentAt: c.last_sent_at, lastError: c.last_error } : null,
    mapping: { mode: map.mode, startDate: QS.startDateOf(c, map), depositAccount: map.depositAccount,
      feeAccount: map.feeAccount, bankChosen: map.bankChosen, classPer: map.classPer, funds: map.funds, campaigns: map.campaigns, types: map.types },
    // QBO-2 item 2: every kind of income, and whether it needs an account of its own.
    saleKinds: KINDS.SALE_KINDS.map(k => ({ id: k.key, name: k.label })), giftKinds: KINDS.GIFT_KINDS.map(k => ({ id: k.key, name: k.label })),
    funds: [...funds.map(f => ({ id: f.id, name: f.name, restricted: f.restricted === true })),
            { id: QS.NO_FUND, name: "Unrestricted (no fund)", restricted: false }],
    campaigns: campaigns.map(x => ({ id: x.id, name: x.name, type: x.type || null })),
    definition: map.mode === "deposit"
      ? "Each payout becomes one deposit in QuickBooks, a line per gift on the account its campaign or fund is mapped to, less its refunds and the processing fee, at exactly what reached the bank. Nothing is sent until somebody presses Sync, and a payout is never sent twice."
      : "Each gift becomes one sales receipt in QuickBooks, on the account its campaign or fund is mapped to, with the donor as the customer. A refund of one that went becomes one refund receipt. Nothing is sent until somebody presses Sync, and a gift is never sent twice.",
    demoSentence: demo ? "This is the demonstration file's example connection. It shows what would be sent, and sends nothing." : null,
  });
}));

// The Pending list: every gift waiting, with where it will land, and its total
// as a figure whose rows are exactly these.
app.get("/qbo/pending", requireAuth, wrap(async (req, res) => {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) return qboOff(res);
  const c = await qboConnection(orgId);
  // FIX-296 item 6: where every gift stands, once (server/qbo/standing.js). What needs a person comes first, each list 50 at
  // a time until somebody asks for more.
  const ST = require("../qbo/standing"), s = await ST.standing(orgId, c), { map, since, needs, pending: rows, lines: linesByGift } = s;
  const { voided, refunds, sales, open } = await ST.othersOf(orgId, s), show = Math.min(Math.max(50, Math.floor(Number(req.query.show)) || 50), 5000);
  const totalCents = rows.reduce((t, r) => t + Number(r.cents), 0);
  // MOPUP-3: a split gift lands as its fund lines, each where its own fund maps.
  const GP = require("../qbo/giftParts");
  // FIX-296 item 4: the customer QuickBooks has that might be this person. Somebody answers it here.
  const askOf = v => { const a = typeof v === "string" ? JSON.parse(v) : v; return a ? { customerId: a.customerId, customerName: a.customerName } : null; };
  const stuck = rows.filter(r => needs.has(r.id)), going = rows.filter(r => !needs.has(r.id));
  const shown = [...stuck.slice(0, show), ...going.slice(0, show)].map(r => {
    const placed = GP.landingsOf(GP.partsOf(r, linesByGift), map, QS.landingFor), why = needs.get(r.id);
    const landing = placed.ok ? { ok: true, sentence: GP.landsSentence(placed.items) } : placed.landing;
    const where = !landing.ok ? null
      : map.mode === "deposit"
        ? (r.deposit_ref ? `${landing.sentence}, in the deposit for payout ${r.deposit_ref}` : `${landing.sentence}, once it is matched to its payout`)
        : landing.sentence;
    return { giftId: r.id, donorId: r.donor_id, donorName: r.donor_name, date: String(r.date).slice(0, 10),
      amount: Number(r.amount), cents: Number(r.cents), fund: r.fund_name || null, campaign: r.campaign_name || null,
      lands: where, needs: why ? why.act : null, reason: why ? why.reason : null, problem: r.sync_status === "failed" && r.sync_error ? r.sync_error : (landing.ok ? null : landing.sentence),
      tried: r.sync_status === "failed" && !!r.sync_error, ask: askOf(r.ask_customer), source: { key: "one-gift", params: { id: r.id } } };
  });
  const recent = await query(
    `SELECT s.gift_id, s.status, s.qbo_id, s.txn_type, COALESCE(s.synced_at, s.updated_at) AS at, s.created_by_name,
            g.date, ROUND(CASE WHEN s.status = 'synced' AND s.amount_cents IS NOT NULL THEN s.amount_cents::numeric / 100 ELSE g.amount::numeric END, 2) AS amount, s.amount_cents, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
       FROM gift_bookkeeping_syncs s JOIN gifts g ON g.id = s.gift_id AND g.org_id = s.org_id
       LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE s.org_id=? AND s.vendor='quickbooks' AND s.realm_id=? AND s.status IN ('synced','skipped')
      ORDER BY COALESCE(s.synced_at, s.updated_at) DESC LIMIT 25`, [orgId, c && c.realm_id ? String(c.realm_id) : ""]);
  // HARDEN-1: undated gifts are never pending; say how many and why.
  const undated = await QS.undatedWaiting(orgId);
  res.json({
    since, mode: map.mode, count: rows.length, shown: shown.length, undated, slept: await require("../orgs/asleep").sleptWaiting(query, orgId, rows, "quickbooks", org.qbo_auto_sync === true, since, [...refunds, ...sales.rows]),
    standing: { sentence: s.sentence, all: ST.figure(s, "all"), figures: ["in", "waiting", "needs", "not"].map(k => ST.figure(s, k)) },
    changed: s.changed.slice(0, show).map(x => ({ giftId: x.id, donorName: x.donor_name, date: x.date || null, cents: x.cents, amount: x.cents / 100, reason: x.reason, act: x.act, ask: x.ask ? askOf(x.ask) : null,
      link: QS.txnLink(x.txn_type, x.qbo_id), source: { key: "one-gift", params: { id: x.id } } })),
    unread: s.unreadIds.length, waitsFor: require("../qbo/bankChoice").waitsFor(rows.filter(r => !needs.has(r.id)), map),
    more: [s.changed, stuck, going, refunds, sales.rows, voided].some(l => l.length > show) ? show + 50 : null,
    total: { value: totalCents / 100, cents: totalCents, kind: "money", label: "Waiting to go to QuickBooks",
      definition: `Every gift dated on or after ${since} that has not been sent to QuickBooks or skipped, less anything refunded on it. Real money only: never a sample, stock or in-kind, which never reach a bank.`,
      source: require("../../shared/numbers/attach").qboPending(since) },
    rows: shown,
    refunds: refunds.slice(0, show).map(x => ({ id: x.id, name: x.name, cents: x.cents, amount: -x.cents / 100, date: x.day, waits: !!x.waits, update: x.update, giftId: x.giftId, problem: x.waits || x.problem || (x.syncStatus === "failed" ? x.syncError : null), tried: x.syncStatus === "failed" && !!x.syncError,
      source: FIG.ofRefund(x.key) })),
    sales: { count: sales.count, cents: sales.cents, sentence: sales.sentence, rows: sales.rows.slice(0, show).map(x => ({ id: x.id, name: x.name, cents: x.cents, amount: x.cents / 100, date: x.day, source: FIG.of("sale", x.key),
      problem: x.syncStatus === "failed" ? x.syncError : null, tried: x.syncStatus === "failed" && !!x.syncError, ask: askOf(x.ask) })) },
    voided: voided.slice(0, show), open: open.map(x => ({ ...x, cantTell: x.problem === require("../qbo/tries").CANT_TELL })),
    notSent: "In-kind gifts and gifts of stock aren't sent: nothing reached the bank. Your bookkeeper enters those.",
    recent: recent.map(r => ({ giftId: r.gift_id, status: r.status, donorName: r.donor_name, date: String(r.date).slice(0, 10),
      amount: Number(r.amount), qboId: r.qbo_id, link: r.status === "synced" ? QS.txnLink(r.txn_type, r.qbo_id) : null,
      at: r.at, by: r.created_by_name || null,
      source: r.status === "synced" && r.amount_cents != null ? FIG.of("went", r.gift_id) : { key: "one-gift", params: { id: r.gift_id } } })),   // FIX-296: what went, whatever the gift says now
  });
}));

// The mapping, saved as one document. Fund and campaign ids are checked
// against THIS org's own rows; an id off a request body is never trusted.
app.put("/qbo/mapping", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) return qboOff(res);
  const c = await qboConnection(orgId);
  if (!c) return res.status(409).json({ error: "not_connected", sentence: "Connect QuickBooks first, then choose where each gift lands." });
  const b = req.body || {};
  const funds = new Set((await query("SELECT id FROM fin_funds WHERE org_id=?", [orgId])).map(f => f.id).concat([QS.NO_FUND]));
  const camps = new Set((await query("SELECT id FROM campaigns WHERE org_id=?", [orgId])).map(x => x.id));
  const str = (v, n = 200) => (v === null || v === undefined || v === "") ? null : String(v).slice(0, n);
  const pick = (obj, allowed) => {
    const out = {};
    for (const [k, v] of Object.entries(obj && typeof obj === "object" ? obj : {})) {
      if (!allowed.has(k) || !v || typeof v !== "object") continue;
      const accountId = str(v.accountId), classId = str(v.classId), locationId = str(v.locationId);
      if (!accountId && !classId && !locationId) continue;
      out[k] = { accountId, accountName: str(v.accountName), classId, className: str(v.className), ...(locationId ? { locationId, locationName: str(v.locationName) } : {}) };
    }
    return out;
  };
  const acct = v => (v && typeof v === "object" && str(v.id)) ? { id: str(v.id), name: str(v.name) } : null;
  if (b.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.startDate)))
    return res.status(400).json({ error: "bad_date", sentence: "The start date must be written 2026-10-01." });
  const prior = QS.readMapping(c);
  const qbo = {
    mode: b.mode === "deposit" ? "deposit" : "salesreceipt",
    startDate: b.startDate ? String(b.startDate) : prior.startDate,
    depositAccount: acct(b.depositAccount), feeAccount: acct(b.feeAccount),
    funds: pick(b.funds, funds), campaigns: pick(b.campaigns, camps),
    types: b.types === undefined ? prior.types : pick(b.types, KINDS.ALL),
    bankChosen: b.bankChosen === true || prior.bankChosen, classPer: prior.classPer,   // FIX-296 item 7
    items: prior.items, ...(prior.demo ? { demo: true } : {}),
    // FIX-20: the company these account ids belong to.
    realmId: c.realm_id ? String(c.realm_id) : null,
  };
  await run(`UPDATE bookkeeping_connections SET mapping = jsonb_set(COALESCE(mapping, '{}'::jsonb), '{qbo}', ?::jsonb),
                    updated_at=NOW() WHERE id=? AND org_id=?`, [JSON.stringify(qbo), c.id, orgId]);
  res.json({ ok: true, mapping: { ...qbo, items: undefined },
    sentence: "Saved. Nothing has been sent: gifts wait in Pending until somebody presses Sync." });
}));

// The company's own chart of accounts and classes, for the mapping's lists. A
// POST because asking may renew the token, and a GET never changes state.
app.post("/qbo/lists", requireAuth, requireAdmin, wrap(async (req, res) => {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) return qboOff(res);
  const c = await qboConnection(orgId);
  if (!c) return res.status(409).json({ error: "not_connected", fallback: true, sentence: "Connect QuickBooks first, and its accounts appear here to choose from." });
  const map = QS.readMapping(c);
  // The demo has no company to ask: its lists are the names already mapped.
  if (require("../orgs/orgKind").isDemoOrg(org) || map.demo) {
    const accts = new Map(), classes = new Map();
    for (const m of [...Object.values(map.funds), ...Object.values(map.campaigns), ...Object.values(map.types)]) {
      if (m.accountId) accts.set(m.accountId, { id: m.accountId, name: m.accountName || m.accountId, type: "Income" });
      if (m.classId) classes.set(m.classId, { id: m.classId, name: m.className || m.classId });
    }
    const dep = map.depositAccount ? [{ ...map.depositAccount, type: "Bank" }] : [];
    const fee = map.feeAccount ? [{ ...map.feeAccount, type: "Expense" }] : [];
    const income = [...accts.values()];
    return res.json({ ok: true, demo: true, accounts: [...income, ...dep, ...fee], income, deposit: dep, expense: fee,
      classes: [...classes.values()], sentence: "The demonstration file's example accounts. A real company's chart of accounts appears here once it is connected." });
  }
  if (!c.credentials_sealed && process.env.TEST_MODE !== "1")
    return res.status(409).json({ error: "not_signed_in", fallback: true, sentence: "QuickBooks is not signed in yet, so Steward cannot read its accounts. Type them for now, or connect it first." });
  const out = await QS.fetchLists({ orgId, realmId: String(c.realm_id), token: c.credentials_sealed ? qboTokenFor(orgId).bind(null, c) : null });
  if (!out.ok) return res.status(502).json({ error: "lists_failed", fallback: true, sentence: out.sentence });
  if (out.classPer && out.classPer !== map.classPer) await run("UPDATE bookkeeping_connections SET mapping = jsonb_set(mapping, '{qbo,classPer}', to_jsonb(?::text)) WHERE id=? AND org_id=? AND mapping->'qbo' IS NOT NULL", [out.classPer, c.id, orgId]);   // FIX-296 item 7
  res.json({ ok: true, ...out, sentence: `${out.accounts.length} accounts and ${out.classes.length} classes from your QuickBooks company.` });
}));

// INT-PROD-1 · WHAT STEWARD CAN SEE. The company's name and its latest
// customers and payments, read from QuickBooks to prove the connection is the
// right company. Reads only: nothing is sent to QuickBooks and nothing is
// stored. A POST because asking may renew the token, and a GET never changes state.
app.post("/qbo/preview", requireAuth, requireAdmin, wrap(async (req, res) => {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) return qboOff(res);
  const c = await qboConnection(orgId);
  if (!c) return res.status(409).json({ error: "not_connected", sentence: "Connect QuickBooks first, and its company appears here." });
  if (require("../orgs/orgKind").isDemoOrg(org) || QS.readMapping(c).demo)
    return res.json({ ok: true, demo: true, sentence: "The demonstration file has no QuickBooks company to read." });
  if (!c.credentials_sealed && process.env.TEST_MODE !== "1")
    return res.status(409).json({ error: "not_signed_in", sentence: "QuickBooks is not signed in yet, so Steward cannot read it. Connect it again." });
  const out = await QS.fetchPreview({ orgId, realmId: String(c.realm_id), token: c.credentials_sealed ? qboTokenFor(orgId).bind(null, c) : null });
  if (!out.ok) return res.status(502).json({ error: "preview_failed", sentence: out.sentence });
  await require("../qbo/companyName").save(orgId, c.realm_id, out.company.name);   // FIX-86 item 3
  const n = (k, one, many) => k == null ? null : `${k} ${k === 1 ? one : many}`;
  res.json({ ...out, environment: QS.environment(),
    sentence: [`Steward can read ${out.company.name || "this QuickBooks company"}`,
      [n(out.customerCount, "customer", "customers"), n(out.paymentCount, "payment", "payments")].filter(Boolean).join(" and ")]
      .filter(Boolean).join(": ") + ". It only read them; nothing was sent to QuickBooks." });
}));

// SYNC, SYNC ALL AND RETRY are this one route: Retry is Sync on a gift whose
// last try failed, and the engine sends the same request again where the
// outcome was unknown.
app.post("/qbo/sync", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const all = req.body?.all === true;
  const giftIds = Array.isArray(req.body?.giftIds) ? req.body.giftIds.map(String).filter(Boolean) : null;
  // FIX-20 Part 3: Sync all runs in batches. The screen sends back the
  // run's start (the server's own clock, from the first batch's answer) and
  // asks again while `remaining` is above nought.
  const runStartedAt = (all || Array.isArray(req.body?.shown)) && typeof req.body?.runStartedAt === "string" ? req.body.runStartedAt : null;
  // BOOKS-1: the list the person saw before pressing Send (server/qbo/syncPlan.js). Nothing off it is sent.
  const shown = Array.isArray(req.body?.shown) ? req.body.shown.filter(x => x && x.id && x.sig) : null;
  if (shown && !shown.length) return res.status(400).json({ error: "nothing_chosen", sentence: "There was nothing on that list to send." });
  const out = await QS.syncGifts({ orgId, giftIds, all, shown, runStartedAt, who: actor(req), tokenFor: qboTokenFor(orgId) });
  if (!out.ok) return res.status(out.status || 409).json({ error: out.error, sentence: out.sentence, ...(out.stopped ? { stopped: out.stopped } : {}) });
  if (!out.stopped) await require("../qbo/companyName").remember(orgId);   // FIX-86 item 3
  res.json(out);
}));

// FIX-296 item 4 · IS THIS THE SAME PERSON? The answer to a question on the
// list, by an admin and nobody else: auto-sync never gives it. "Add a new
// customer" adds them in QuickBooks now; no gift is sent either way.
app.post("/qbo/customer", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const QS = qboSyncMod(), orgId = req.user.orgId, b = req.body || {};
  if (!b.giftId || !b.customerId || typeof b.same !== "boolean") return res.status(400).json({ error: "bad_answer", sentence: "Say which gift this is about, and whether it's the same person." });
  const ready = await QS.readyToSync({ orgId, all: true });
  if (!ready.ok) return res.status(ready.status).json({ error: ready.error, sentence: ready.sentence });
  const c = ready.conn, out = await require("../qbo/customers").answer({ orgId, realmId: String(c.realm_id), who: actor(req), token: c.credentials_sealed ? force => qboTokenFor(orgId)(c, force) : null },
    { ref: String(b.giftId), customerId: String(b.customerId), same: b.same });
  if (!out.ok) return res.status(out.status).json({ error: "not_answered", sentence: out.sentence });
  res.json(out);
}));

// SKIP: a gift the bookkeeper entered by hand, or one that should never go.
// `restore: true` puts skipped gifts back in Pending. A synced gift is never
// touched by either.
app.post("/qbo/skip", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) return qboOff(res);
  const ids = Array.isArray(req.body?.giftIds) ? [...new Set(req.body.giftIds.map(String))].slice(0, 500) : [];
  if (!ids.length) return res.status(400).json({ error: "nothing_chosen", sentence: "Choose the gifts to skip." });
  const mine = (await query("SELECT id, ROUND(amount::numeric * 100)::bigint AS cents FROM gifts WHERE org_id=? AND id = ANY(?)", [orgId, ids]));
  const c = await qboConnection(orgId);
  const who = actor(req);
  let n = 0;
  // QBO-2 item 3: "Done in QuickBooks", on something voided here after it was sent.
  const realm = c && c.realm_id ? String(c.realm_id) : "";
  if (req.body?.voided === true) {
    n = await EN.voidDone(orgId, realm, ids, who);
    return res.json({ ok: true, done: n, sentence: n ? "Marked as done in QuickBooks." : "That was already marked as done." });
  }
  // FIX-296: a try nobody knows the outcome of is skipped, and put back, whole and as it was (server/qbo/tries.js).
  const TRY = require("../qbo/tries"), moved = c ? await (req.body?.restore === true ? TRY.putBack : TRY.skip)(orgId, realm, ids) : [];
  const entries = ids.filter(id => /^(refund|sale):/.test(id));
  if (entries.length && c) {
    const map = QS.readMapping(c), restore = req.body?.restore === true, k = moved.filter(id => entries.includes(id)).length + await EN.skipEntries(orgId, realm, entries, who, map, QS.startDateOf(c, map), restore);
    if (entries.length === ids.length) return res.json({ ok: true, [restore ? "restored" : "skipped"]: k, sentence: restore ? `${k} back in Pending.` : `${k} skipped. Nothing about ${k === 1 ? "it" : "them"} goes to QuickBooks.` });
  }
  if (req.body?.restore === true) {
    const r = await run(`DELETE FROM gift_bookkeeping_syncs WHERE org_id=? AND vendor=? AND realm_id=? AND status='skipped' AND gift_id = ANY(?)`,
      [orgId, QS.VENDOR, c && c.realm_id ? String(c.realm_id) : "", mine.map(g => g.id)]);
    n = ((r && r.changes) || 0) + moved.length;
    return res.json({ ok: true, restored: n, sentence: `${n} ${n === 1 ? "gift is" : "gifts are"} back in Pending.` });
  }
  for (const g of mine) {
    const r = await run(
      `INSERT INTO gift_bookkeeping_syncs (id,org_id,gift_id,vendor,connection_id,realm_id,status,amount_cents,created_by,created_by_name)
       VALUES (?,?,?,?,?,?,'skipped',?,?,?)
       ON CONFLICT (org_id, gift_id, vendor, realm_id) DO UPDATE SET status='skipped', error=NULL, error_code=NULL, updated_at=NOW()
        WHERE gift_bookkeeping_syncs.status = 'failed' AND NOT ${TRY.OPEN_SQL("gift_bookkeeping_syncs")}`,
      [newId("gbs"), orgId, g.id, QS.VENDOR, c ? c.id : null, c && c.realm_id ? String(c.realm_id) : "", Number(g.cents), who.id, who.name]);
    n += (r && r.changes) || 0;
  }
  n += moved.length;
  res.json({ ok: true, skipped: n, sentence: `${n} ${n === 1 ? "gift" : "gifts"} skipped. ${n === 1 ? "It" : "They"} will not go to QuickBooks unless you put ${n === 1 ? "it" : "them"} back.` });
}));

// AUTO-SYNC, the org admin's own switch. Off by default; on means the hourly
// tick sends what is waiting, exactly as Sync all would.
app.put("/qbo/auto-sync", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) return qboOff(res);
  const on = req.body?.on === true;
  // FIX-34 Q: auto-sync cannot be turned on while anything is unmapped.
  if (on) {
    const QS = qboSyncMod();
    const c = await qboConnection(orgId);
    if (!c) return res.status(409).json({ error: "not_connected", sentence: "Connect QuickBooks first." });
    const gaps = await QS.mappingGaps(orgId, QS.readMapping(c));
    if (!gaps.ok) return res.status(409).json({ error: "needs_mapping", sentence: gaps.sentence });
    const BANK = require("../qbo/bankChoice");
    if (await BANK.mustChoose(orgId, c, QS.readMapping(c))) return res.status(409).json({ error: "needs_bank_choice", sentence: BANK.FIRST });
  }
  await run("UPDATE orgs SET qbo_auto_sync=? WHERE id=?", [on, orgId]);
  res.json({ ok: true, autoSync: on, sentence: on
    ? "Auto-sync is on. Once an hour Steward sends whatever is waiting, as Steward's own entry in the log."
    : "Auto-sync is off. Nothing goes to QuickBooks until somebody presses Sync." });
}));

// THE HOURLY TICK, published to routes/jobs.js. The same engine as the
// button, for every org whose admin turned auto-sync on, as a system actor.
// `onlyOrgId` narrows it to one org: the ops/test door below.
sharedProcessQboAutoSync = async function processQboAutoSync(onlyOrgId = null) {
  const QS = qboSyncMod();
  const orgs = await query(
    `SELECT o.id FROM orgs o
       JOIN bookkeeping_connections c ON c.org_id = o.id AND c.vendor='quickbooks' AND c.status <> 'disconnected'
      WHERE o.qbo_sync_enabled = true AND o.qbo_auto_sync = true AND ${require("../orgs/asleep").CAUGHT_UP()} AND NOT ${require("../orgs/orgKind").demoOrgSql("o")}
        AND (?::text IS NULL OR o.id = ?::text)`, [onlyOrgId, onlyOrgId]);
  const touched = [];
  let sent = 0, waiting = 0;
  for (const { id } of orgs) {
    // FIX-34 Q: the tick sends nothing while any fund is unmapped.
    const r = await QS.syncGifts({ orgId: id, all: true, limit: 50, notSlept: true, tokenFor: qboTokenFor(id), everyFundMapped: true,
      who: { id: "system:qbo/auto-sync", name: "Steward (QuickBooks auto-sync)" } })
      .catch(e => { console.error("[qbo-auto-sync]", id, e.message); return null; });
    if (r && r.ok && (r.synced || r.failed)) { touched.push(id); sent += r.synced; waiting += r.failed; }
  }
  return { detail: `${orgs.length} org(s) with auto-sync on; ${sent} sent, ${waiting} left in Pending`, orgs: touched,
           summary: `QuickBooks auto-sync sent ${sent} and left ${waiting} in Pending.` };
};

// ═══════════════════════════════════════════════════════════════════════════
//  QBO-IN · GIFTS ENTERED IN QUICKBOOKS COME INTO STEWARD, COUNTED ONCE
// ═══════════════════════════════════════════════════════════════════════════
//
// The engine is qboRead.js. It only READS QuickBooks (GETs on the query
// endpoint, the one accounting scope); every write here is to Steward. The
// first read always stops at a review; Save records the gifts through
// recordGift; Undo takes the whole read back. No route takes a row id in its
// path: a run id travels in the body or the query, and every query is scoped
// to the caller's org.
const qboReadMod = () => require("../qbo/qboRead");
const qboReadWho = req => actor(req);
async function qboReadGate(req, res) {
  const QS = qboSyncMod();
  const orgId = req.user.orgId;
  const org = await qboEnabled(orgId);
  if (!org || org.qbo_sync_enabled !== true) { qboOff(res); return null; }
  const c = await qboConnection(orgId);
  if (!c) { res.status(409).json({ error: "not_connected", sentence: "Connect QuickBooks first, and its gifts can be read here." }); return null; }
  const demo = require("../orgs/orgKind").isDemoOrg(org) || QS.readMapping(c).demo;
  return { orgId, c, demo, today: orgToday(await orgTz(orgId)) };
}
const QBO_READ_DEMO = "This is the demonstration file's example connection. It reads nothing from QuickBooks; the example below shows what a read looks like.";

// The settings, the last reads, and the run still waiting for review.
app.get("/qbo/read", requireAuth, wrap(async (req, res) => {
  const R = qboReadMod();
  const QS = qboSyncMod();
  const g = await qboReadGate(req, res); if (!g) return;
  const st = R.readSettings(g.c, g.today);
  const sendMap = QS.readMapping(g.c);
  const funds = await query(`SELECT id, name FROM fin_funds WHERE org_id=? AND COALESCE(is_sample,false)=false ORDER BY name`, [g.orgId]);
  const runs = await query(
    `SELECT id, status, read_from, automatic, summary, import_id, saved_at, undone_at, created_by_name, created_at
       FROM qbo_read_runs WHERE org_id=? AND realm_id=? ORDER BY created_at DESC LIMIT 10`, [g.orgId, String(g.c.realm_id || "")]);
  res.json({
    demo: g.demo, demoSentence: g.demo ? QBO_READ_DEMO : null,
    from: st.from, accounts: st.accounts, auto: st.auto, firstSavedAt: st.firstSavedAt, otherCompany: st.otherCompany,
    ready: Object.keys(st.accounts).length > 0,
    sendFunds: Object.fromEntries(Object.entries(sendMap.funds || {}).filter(([, v]) => v && v.accountId).map(([fid, v]) => [v.accountId, fid])),
    funds,
    runs: runs.map(r => ({ id: r.id, status: r.status, from: r.read_from, automatic: r.automatic === true, summary: r.summary,
      savedAt: r.saved_at, undoneAt: r.undone_at, by: r.created_by_name, at: r.created_at })),
    definition: "Gifts the bookkeeper entered in QuickBooks, read into Steward: only lines on the income accounts ticked as donation accounts, never anything Steward sent itself or already has from another door. Steward only reads; nothing is written to QuickBooks.",
  });
}));

// Which income accounts are donations, which fund each lands on, from when,
// and whether later reads run on their own.
app.put("/qbo/read/settings", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const R = qboReadMod();
  const QS = qboSyncMod();
  const g = await qboReadGate(req, res); if (!g) return;
  if (g.demo) return res.status(409).json({ error: "demo", sentence: QBO_READ_DEMO });
  const b = req.body || {};
  const prior = R.readSettings(g.c, g.today);
  if (b.from != null && b.from !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.from)))
    return res.status(400).json({ error: "bad_date", sentence: "The date must be written 2025-10-01." });
  const funds = new Set((await query(`SELECT id FROM fin_funds WHERE org_id=?`, [g.orgId])).map(f => f.id));
  const sendMap = QS.readMapping(g.c);
  const accounts = {};
  const src = b.accounts && typeof b.accounts === "object" ? b.accounts : prior.accounts;
  for (const [id, v] of Object.entries(src).slice(0, 200)) {
    if (!v || typeof v !== "object" || !String(id).trim()) continue;
    const fundId = v.fundId && funds.has(String(v.fundId)) ? String(v.fundId) : R.defaultFundFor(id, sendMap);
    accounts[String(id).slice(0, 60)] = { name: String(v.name || id).slice(0, 200), fundId: fundId || null };
  }
  const auto = b.auto === undefined ? prior.auto : b.auto === true;
  if (auto && !prior.firstSavedAt)
    return res.status(409).json({ error: "review_first", sentence: "Run the first read and save it from the review first. After that, new gifts can be read automatically." });
  if (auto && !Object.keys(accounts).length)
    return res.status(409).json({ error: "no_accounts", sentence: "Tick at least one donation account first." });
  const read = { from: b.from ? String(b.from) : prior.from, accounts, auto,
                 firstSavedAt: prior.firstSavedAt, realmId: g.c.realm_id ? String(g.c.realm_id) : null };
  await run(`UPDATE bookkeeping_connections
                SET mapping = jsonb_set(COALESCE(mapping, '{}'::jsonb), '{qbo}', COALESCE(mapping->'qbo', '{}'::jsonb) || jsonb_build_object('read', ?::jsonb)),
                    updated_at=NOW() WHERE id=? AND org_id=?`, [JSON.stringify(read), g.c.id, g.orgId]);
  const n = Object.keys(accounts).length;
  res.json({ ok: true, ...read, sentence: n
    ? `Saved. ${n} ${n === 1 ? "account counts" : "accounts count"} as donations, read from ${read.from}.${auto ? " New gifts are read automatically." : ""} Nothing was read yet.`
    : "Saved. No account is ticked, so Steward reads nothing from QuickBooks." });
}));

// READ: asks QuickBooks (reads only) and writes the plan to Steward's own
// run tables. No gift is written until somebody presses Save.
app.post("/qbo/read/preview", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const R = qboReadMod();
  const g = await qboReadGate(req, res); if (!g) return;
  if (g.demo) return res.status(409).json({ error: "demo", sentence: QBO_READ_DEMO });
  if (!g.c.credentials_sealed && process.env.TEST_MODE !== "1")
    return res.status(409).json({ error: "not_signed_in", sentence: "QuickBooks is not signed in yet, so Steward cannot read it. Connect it again." });
  const out = await R.planRead({ orgId: g.orgId, conn: g.c, today: g.today, who: qboReadWho(req), tokenFor: qboTokenFor(g.orgId) });
  if (!out.ok) return res.status(out.status || 409).json({ error: out.error, sentence: out.sentence });
  res.json(await qboReadRunView(g.orgId, out.runId));
}));
async function qboReadRunView(orgId, runId) {
  const R = qboReadMod();
  const [r] = await query(`SELECT * FROM qbo_read_runs WHERE id=? AND org_id=?`, [runId, orgId]);
  if (!r) return null;
  const lines = await R.runLines(orgId, runId, null, 2000);
  const of = b => lines.filter(l => l.bucket === b);
  const sum = r.summary || {};
  // Every count on the review screen is a figure whose rows are these lines.
  const fig = b => ({ count: (sum.buckets && sum.buckets[b] && sum.buckets[b].count) || 0,
    value: ((sum.buckets && sum.buckets[b] && sum.buckets[b].cents) || 0) / 100, kind: "money",
    label: R.BUCKETS[b], source: { key: "qbo-read", params: { run: runId, bucket: b } } });
  return {
    ok: true, runId, status: r.status, from: r.read_from, automatic: r.automatic === true, savedAt: r.saved_at, undoneAt: r.undone_at,
    summary: sum, figures: Object.fromEntries(Object.keys(R.BUCKETS).map(b => [b, fig(b)])),
    byAccount: (sum.byAccount || []).map(a => ({ ...a, source: { key: "qbo-read", params: { run: runId, bucket: "donation", account: a.accountId } } })),
    samples: of("gift").slice(0, 10), ambiguous: of("ambiguous").slice(0, 200), unmatched: of("unmatched").slice(0, 200),
    skipped: [...of("steward_sent"), ...of("already_in_steward"), ...of("payout")].slice(0, 200),
    refunds: [...of("refund"), ...of("refund_unmatched"), ...of("removed")].slice(0, 200),
    already: of("already_read").length,
    leftOut: sum.leftOutSentence || null,
    historyNote: require("../money/historyGifts").HISTORY_NOTE,   // FIX-36
  };
}
app.get("/qbo/read/run", requireAuth, wrap(async (req, res) => {
  const g = await qboReadGate(req, res); if (!g) return;
  const v = await qboReadRunView(g.orgId, String(req.query.id || ""));
  if (!v) return res.status(404).json({ error: "not_found", sentence: "That read is not on this organization." });
  res.json(v);
}));
app.post("/qbo/read/save", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const R = qboReadMod();
  const g = await qboReadGate(req, res); if (!g) return;
  if (g.demo) return res.status(409).json({ error: "demo", sentence: QBO_READ_DEMO });
  const picks = {};
  for (const [k, v] of Object.entries(req.body?.picks && typeof req.body.picks === "object" ? req.body.picks : {}).slice(0, 5000))
    if (v) picks[String(k)] = String(v);
  const out = await R.saveRun({ orgId: g.orgId, runId: String(req.body?.runId || ""), picks, who: qboReadWho(req), today: g.today,
    deps: { recordGift, recalcDonorSummary, recalcPledgePayment } });
  if (!out.ok) return res.status(out.status || 409).json({ error: out.error, sentence: out.sentence });
  // The first save is what lets later reads run on their own.
  await run(`UPDATE bookkeeping_connections
                SET mapping = jsonb_set(mapping, '{qbo,read,firstSavedAt}', to_jsonb(NOW()::text), true)
              WHERE id=? AND org_id=? AND mapping->'qbo'->'read' IS NOT NULL AND (mapping->'qbo'->'read'->>'firstSavedAt') IS NULL`, [g.c.id, g.orgId]);
  res.json({ ...out, view: await qboReadRunView(g.orgId, out.runId) });
}));
app.post("/qbo/read/undo", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const R = qboReadMod();
  const g = await qboReadGate(req, res); if (!g) return;
  const out = await R.undoRun({ orgId: g.orgId, runId: String(req.body?.runId || ""), who: qboReadWho(req), today: g.today,
    deps: { recalcDonorSummary } });
  if (!out.ok) return res.status(out.status || 409).json({ error: out.error, sentence: out.sentence });
  // INTEGRITY-3: one audit row per person the undo moved to the trash
  const { moved = [], ...body } = out;
  if (moved.length && req.audit) req.audit.perRecord(require("../imports/undoMoves").rowsFor(out.importId, moved));
  res.json(body);
}));

// "Read new gifts automatically": after the first reviewed save, the hourly
// tick reads and saves what is matched, as Steward's own entry. Lines that
// need a person (ambiguous, unmatched) wait on that read's review, listed.
sharedProcessQboAutoRead = async function processQboAutoRead(onlyOrgId = null, { catchingUp = false } = {}) {
  const R = qboReadMod();
  const orgs = await query(
    `SELECT o.id, c.id AS conn_id FROM orgs o
       JOIN bookkeeping_connections c ON c.org_id = o.id AND c.vendor='quickbooks' AND c.status <> 'disconnected'
      WHERE o.qbo_sync_enabled = true AND ${require("../orgs/asleep")[catchingUp ? "AWAKE" : "CAUGHT_UP"]()} AND NOT ${require("../orgs/orgKind").demoOrgSql("o")}
        AND c.mapping->'qbo'->'read'->>'auto' = 'true' AND (c.mapping->'qbo'->'read'->>'firstSavedAt') IS NOT NULL
        AND (?::text IS NULL OR o.id = ?::text)`, [onlyOrgId, onlyOrgId]);
  const who = { id: "system:qbo/auto-read", name: "Steward (QuickBooks read)" };
  let saved = 0;
  for (const { id } of orgs) {
    try {
      const c = await qboConnection(id);
      if (!c || (!c.credentials_sealed && process.env.TEST_MODE !== "1")) continue;
      const today = orgToday(await orgTz(id));
      const plan = await R.planRead({ orgId: id, conn: c, today, who, tokenFor: qboTokenFor(id), automatic: true });
      if (!plan.ok) continue;
      const out = await R.saveRun({ orgId: id, runId: plan.runId, picks: {}, who, today,
        deps: { recordGift, recalcDonorSummary, recalcPledgePayment } });
      if (out.ok) saved += out.recorded;
    } catch (e) { console.error("[qbo-auto-read]", id, e.message); }
  }
  return { detail: `${orgs.length} org(s) read automatically; ${saved} gift(s) saved`, summary: `QuickBooks read saved ${saved} gift(s).` };
};
app.post("/qbo/read/auto/run", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  res.json(await sharedProcessQboAutoRead(req.user.orgId));
}));

// FIX-34 Q: the ops/test door onto the hourly QuickBooks tick, this org
// only (the /auctions/run-unpaid-sweep shape). It is the same engine and the
// same rules as the tick: it sends nothing unless auto-sync is on and every
// fund is mapped.
app.post("/qbo/auto-sync/run", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  res.json(await sharedProcessQboAutoSync(req.user.orgId));
}));

// ═══════════════════════════════════════════════════════════════════════════
//  CONNECT-2 Part 3 · XERO SYNC
// ═══════════════════════════════════════════════════════════════════════════
//
// The QuickBooks shape, for Xero. The connection is INT-OAUTH's (granular
// scopes accounting.banktransactions and accounting.settings.read, and the
// organisation chosen at /oauth/xero/tenant); these routes are what it is
// for: "Read from Xero" to prove it is the right organisation and to list its
// accounts, the mapping, and Sync. The engine is xeroSync.js. NOTHING IS SENT
// UNTIL A PERSON PRESSES SYNC, unless the org admin turned on auto-sync, which
// cannot be turned on while any fund is unmapped.
//
// One live Xero connection per org, so no route takes a row id in its path.
const xeroSyncMod = () => require("./xeroSync");
const xeroTokenFor = orgId => (conn, force) => accessTokenFor(orgId, conn, "xero", { force });
const xeroCtx = (orgId, c) => ({ orgId, tenantId: String(c.realm_id || ""),
  token: c.credentials_sealed ? force => accessTokenFor(orgId, c, "xero", { force }) : null });

app.get("/xero", requireAuth, wrap(async (req, res) => {
  const XS = xeroSyncMod();
  const orgId = req.user.orgId;
  const c = await XS.connection(orgId);
  const [org] = await query("SELECT xero_auto_sync, org_kind FROM orgs WHERE id=?", [orgId]);
  const funds = await query(`SELECT id, name, restricted FROM fin_funds WHERE org_id=? AND COALESCE(is_sample,false)=false ORDER BY name`, [orgId]);
  if (!c) return res.json({ connected: false, autoSync: false, funds: [],
    sentence: "Xero is not connected. Connect it, choose the organization, and nothing is sent until you press Sync." });
  const map = XS.readMapping(c);
  const gaps = await XS.mappingGaps(orgId, map);
  const sent = await XS.sentSummary(orgId, c.realm_id);
  const since = XS.startDateOf(c, map);
  const pq = XS.pendingRowsSql(orgId, since);
  const pending = c.realm_id ? await query(pq.sql, pq.args) : [];
  const pendingCents = pending.reduce((t, r) => t + Number(r.cents), 0);
  const undated = await XS.undatedWaiting(orgId);   // HARDEN-1: never pending, never silently missing
  res.json({
    connected: true, id: c.id, signedIn: !!c.credentials_sealed, tenantChosen: !!c.realm_id,
    tenantName: map.tenantName, autoSync: !!(org && org.xero_auto_sync === true), demo: require("../orgs/orgKind").isDemoOrg(org),
    mappingReady: gaps.ok, canSync: !!gaps.canSync && !!c.realm_id,
    mappingGaps: gaps.ok ? null : { funds: gaps.funds, bankAccount: gaps.bankAccount, sentence: gaps.sentence },
    mappingOtherTenant: map.otherTenant,
    mapping: { startDate: since, bankAccount: map.bankAccount, feeAccount: map.feeAccount, funds: map.funds },
    funds: [...funds.map(f => ({ id: f.id, name: f.name, restricted: f.restricted === true })),
            { id: XS.NO_FUND, name: "Unrestricted (no fund)", restricted: false }],
    pending: { count: pending.length, cents: pendingCents, undated, slept: await require("../orgs/asleep").sleptWaiting(query, orgId, pending, "xero", !!(org && org.xero_auto_sync === true), since),
      definition: `Every gift dated on or after ${since} that has not been sent to this Xero organization. Real money only: never a sample, a refund, stock or in-kind.`,
      rows: pending.slice(0, 50).map(r => ({ giftId: r.id, donorName: r.donor_name, date: String(r.date instanceof Date ? orgTime.civilOf(r.date) : r.date).slice(0, 10),
        cents: Number(r.cents), fund: r.fund_name || null, problem: r.sync_status === "failed" ? (r.sync_error || "The last try did not finish.") : r.sync_status === "sending" ? XS.plainError({ kind: "network" }) : null })) },
    sent,
    lastSentAt: c.last_sent_at || null, lastErrorAt: c.last_error_at || null,
    lastError: [c.last_error, await XS.otherAmountsSentence(orgId)].filter(Boolean).join(" ") || null,   // FIX-317
    definition: "Each gift becomes one bank transaction in Xero (money received), on the income account its fund is mapped to, in the bank account you choose, with any processing fee as a negative line. Nothing is sent until somebody presses Sync, and a gift is never sent twice.",
  });
}));

// READ FROM XERO. A POST because asking may renew the token, and a GET never
// changes state. It reads the organisation's name and accounts and keeps only
// the name, so the card can say which books it points at.
app.post("/xero/preview", requireAuth, requireAdmin, wrap(async (req, res) => {
  const XS = xeroSyncMod();
  const orgId = req.user.orgId;
  const c = await XS.connection(orgId);
  if (!c) return res.status(409).json({ error: "not_connected", sentence: "Connect Xero first, and its organization appears here." });
  if (!c.realm_id) return res.status(409).json({ error: "no_tenant", sentence: "Choose which Xero organization to use first." });
  if (!c.credentials_sealed && process.env.TEST_MODE !== "1")
    return res.status(409).json({ error: "not_signed_in", sentence: "Xero is not signed in yet, so Steward cannot read it. Connect it again." });
  const out = await XS.fetchPreview(xeroCtx(orgId, c));
  if (!out.ok) return res.status(502).json({ error: "preview_failed", sentence: out.sentence });
  if (out.organisation.name) {
    await run(`UPDATE bookkeeping_connections SET mapping = jsonb_set(COALESCE(mapping, '{}'::jsonb), '{xero}',
                 COALESCE(mapping->'xero', '{}'::jsonb) || ?::jsonb), updated_at=NOW() WHERE id=? AND org_id=?`,
      [JSON.stringify({ tenantName: out.organisation.name }), c.id, orgId]);
  }
  res.json({ ...out,
    sentence: `Steward can read ${out.organisation.name || "this Xero organization"}: ${out.income.length} income account${out.income.length === 1 ? "" : "s"} and ${out.bank.length} bank account${out.bank.length === 1 ? "" : "s"}. It only read them; nothing was sent to Xero.` });
}));

// The mapping, saved as one document. Fund ids are checked against THIS org's
// own funds; an id off a request body is never trusted.
app.put("/xero/mapping", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const XS = xeroSyncMod();
  const orgId = req.user.orgId;
  const c = await XS.connection(orgId);
  if (!c) return res.status(409).json({ error: "not_connected", sentence: "Connect Xero first, then choose where each gift lands." });
  const b = req.body || {};
  if (b.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.startDate)))
    return res.status(400).json({ error: "bad_date", sentence: "The start date must be written 2026-10-01." });
  const mine = new Set((await query("SELECT id FROM fin_funds WHERE org_id=?", [orgId])).map(f => f.id).concat([XS.NO_FUND]));
  const str = (v, n) => (v === null || v === undefined || v === "") ? null : String(v).slice(0, n);
  const acct = v => (v && typeof v === "object" && (str(v.code, 30) || str(v.id, 64)))
    ? { code: str(v.code, 30), id: str(v.id, 64), name: str(v.name, 200) } : null;
  const funds = {};
  for (const [k, v] of Object.entries(b.funds && typeof b.funds === "object" ? b.funds : {})) {
    if (!mine.has(k)) continue;
    const a = acct(v);
    if (a && a.code) funds[k] = a;
  }
  const prior = XS.readMapping(c);
  const xero = { startDate: b.startDate ? String(b.startDate) : prior.startDate,
    bankAccount: acct(b.bankAccount), feeAccount: acct(b.feeAccount), funds,
    tenantId: c.realm_id ? String(c.realm_id) : null, tenantName: prior.tenantName };
  await run(`UPDATE bookkeeping_connections SET mapping = jsonb_set(COALESCE(mapping, '{}'::jsonb), '{xero}', ?::jsonb),
                    updated_at=NOW() WHERE id=? AND org_id=?`, [JSON.stringify(xero), c.id, orgId]);
  // A mapping that no longer covers every fund turns auto-sync off, so the
  // switch can never be on while a gift has nowhere to land.
  const gaps = await XS.mappingGaps(orgId, XS.readMapping({ ...c, mapping: { xero } }));
  if (!gaps.ok) await run("UPDATE orgs SET xero_auto_sync=false WHERE id=?", [orgId]);
  res.json({ ok: true, mapping: xero, mappingReady: gaps.ok,
    sentence: "Saved. Nothing has been sent: gifts wait in Pending until somebody presses Sync." });
}));

app.post("/xero/sync", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const XS = xeroSyncMod();
  const orgId = req.user.orgId;
  const all = req.body?.all === true;
  const giftIds = Array.isArray(req.body?.giftIds) ? req.body.giftIds.map(String).filter(Boolean) : null;
  const out = await XS.syncGifts({ orgId, giftIds, all, who: actor(req), tokenFor: xeroTokenFor(orgId) });
  if (!out.ok) return res.status(out.status || 409).json({ error: out.error, sentence: out.sentence });
  res.json(out);
}));

// AUTO-SYNC, the org admin's own switch. Off by default, and it cannot be
// turned on until every fund, and "Unrestricted (no fund)", has a Xero account.
app.put("/xero/auto-sync", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const XS = xeroSyncMod();
  const orgId = req.user.orgId;
  const on = req.body?.on === true;
  if (on) {
    const c = await XS.connection(orgId);
    if (!c) return res.status(409).json({ error: "not_connected", sentence: "Connect Xero first." });
    if (!c.realm_id) return res.status(409).json({ error: "no_tenant", sentence: "Choose which Xero organization to use first." });
    const gaps = await XS.mappingGaps(orgId, XS.readMapping(c));
    if (!gaps.ok) return res.status(409).json({ error: "needs_mapping", sentence: gaps.sentence });
  }
  await run("UPDATE orgs SET xero_auto_sync=? WHERE id=?", [on, orgId]);
  res.json({ ok: true, autoSync: on, sentence: on
    ? "Auto-sync is on. Once an hour Steward sends whatever is waiting, as Steward's own entry in the log."
    : "Auto-sync is off. Nothing goes to Xero until somebody presses Sync." });
}));

// THE HOURLY TICK, published to routes/jobs.js: the same engine as the
// button, only for orgs whose admin turned auto-sync on, and only while every
// fund is mapped.
sharedProcessXeroAutoSync = async function processXeroAutoSync(onlyOrgId = null) {
  const XS = xeroSyncMod();
  const orgs = await query(
    `SELECT o.id FROM orgs o
       JOIN bookkeeping_connections c ON c.org_id = o.id AND c.vendor='xero' AND c.status <> 'disconnected'
      WHERE o.xero_auto_sync = true AND ${require("../orgs/asleep").CAUGHT_UP()} AND NOT ${require("../orgs/orgKind").demoOrgSql("o")}
        AND (?::text IS NULL OR o.id = ?::text)`, [onlyOrgId, onlyOrgId]);
  let sent = 0, waiting = 0, found = 0;
  for (const { id } of orgs) {
    const r = await XS.syncGifts({ orgId: id, all: true, limit: 50, notSlept: true, tokenFor: xeroTokenFor(id), everyFundMapped: true,
      who: { id: "system:xero/auto-sync", name: "Steward (Xero auto-sync)" } })
      .catch(e => { console.error("[xero-auto-sync]", id, e.message); return null; });
    if (r && r.ok) { sent += r.synced; waiting += r.failed; found += r.found; }
  }
  const there = found ? ` ${found} ${found === 1 ? "was" : "were"} already there.` : "";
  return { detail: `${orgs.length} org(s) with Xero auto-sync on; ${sent} sent, ${waiting} left in Pending${there && "."}${there}`,
           summary: `Xero auto-sync sent ${sent} and left ${waiting} in Pending.${there}` };
};
app.post("/xero/auto-sync/run", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  res.json(await sharedProcessXeroAutoSync(req.user.orgId));
}));

app.post("/bookkeeping/:id/disconnect", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const [bkc] = await query("SELECT vendor FROM bookkeeping_connections WHERE id=? AND org_id=? AND status <> 'disconnected'",
    [req.params.id, req.user.orgId]);
  if (bkc && bkc.vendor === "quickbooks") await revokeIntuit(req.user.orgId);
  const r = await run(`UPDATE bookkeeping_connections SET status='disconnected', credentials_sealed=NULL, updated_at=NOW()
                        WHERE id=? AND org_id=?`, [req.params.id, req.user.orgId]);
  if (r && r.changes === 0) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true,
    sentence: "Disconnected. Steward will not send anything else. Every deposit it already sent is still in your accounting system, and every record of what it sent is still here." });
}));
}

module.exports = {
  routers, mount,
  processQboAutoSync: (...args) => {
    if (!sharedProcessQboAutoSync) throw new Error("processQboAutoSync called before routes/finance mount()");
    return sharedProcessQboAutoSync(...args);
  },
  processQboAutoRead: (...args) => {
    if (!sharedProcessQboAutoRead) throw new Error("processQboAutoRead called before routes/finance mount()");
    return sharedProcessQboAutoRead(...args);
  },
  processXeroAutoSync: (...args) => {
    if (!sharedProcessXeroAutoSync) throw new Error("processXeroAutoSync called before routes/finance mount()");
    return sharedProcessXeroAutoSync(...args);
  },
};
