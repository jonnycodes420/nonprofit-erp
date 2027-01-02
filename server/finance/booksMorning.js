// server/finance/booksMorning.js · BOOKS-1. THE MORNING CHECK'S ROUTES, AND THE JOB THAT RUNS IT.
//
//   GET  /qbo/morning               the card: the latest check of the company connected now, its three figures and rows
//   POST /qbo/morning/run           Check now (admin). It reads QuickBooks; nothing is sent
//   PUT  /qbo/morning/auto          the admin's switch for the 5 AM check { on }
//   POST /qbo/morning/record        { rowId, donorId }: a gift that is only in QuickBooks, from a person somebody picks,
//                                   through the one gift path. The amount and day are the check's, never the request's
//   POST /qbo/sync/preview          { giftIds } or { all }: every row Sync would send, to the cent (server/qbo/syncPlan.js)
//
// The engine is server/qbo/morningCheck.js and only reads QuickBooks. bookkeeping.js mounts this with its own routes.
"use strict";
const express = require("express");
const MC = require("../qbo/morningCheck");
const BG = require("../../shared/numbers/booksGifts");
const { orgOf, checkedOrgs, setCheck, once } = require("../org/booksSwitch");
const { formatCents } = require("../money/cents");
const T = require("../../shared/numbers/orgTime");

const routers = { r0: express.Router() };
const CHECK_HOUR = 5;
const JOB = { id: "system:qbo/morning-check", name: "Steward (QuickBooks morning check)" };
const BUCKETS = {
  agree: { label: "Agree", sentence: "Money that is in both Steward and QuickBooks at the same amount, from the entries this check looked at. Refunds and processing fees count as minus." },
  qbo_only: { label: "In QuickBooks, not in Steward", sentence: "Donation entries in QuickBooks that match no gift in Steward by its QuickBooks id, or by amount, date and payer. Refunds count as minus." },
  steward_only: { label: "In Steward, not in QuickBooks", sentence: "Gifts on a deposit in Steward that no QuickBooks entry matches. Gifts you skipped are left out." },
};
let shared = null;

function mount(ctx) {
  const { accessTokenFor, actor, checkWriteAccess, orgToday, orgTz, query, recordGift, requireAdmin, requireAuth, run, wrap } = ctx;
  const app = routers.r0;
  const QS = () => require("../qbo/qboSync");
  const tokenFor = orgId => (conn, force) => accessTokenFor(orgId, conn, "intuit", { force });
  const connOf = async orgId => (await query("SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='quickbooks' AND status <> 'disconnected' LIMIT 1", [orgId]))[0] || null;
  const isDemo = (org, conn) => require("../orgs/orgKind").isDemoOrg(org) || (conn && QS().readMapping(conn).demo);
  // "5:02 AM on Dec 17", on the org's clock.
  const when = (at, tz) => {
    const d = new Date(at), zone = (tz && tz.timezone) || "America/New_York";
    return `${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone })} on ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: zone })}`;
  };

  app.get("/qbo/morning", requireAuth, wrap(async (req, res) => {
    const { orgId } = req.user, org = await orgOf(orgId);
    if (!org || org.qbo_sync_enabled !== true) return res.json({ state: "none" });
    const tz = await orgTz(orgId), conn = await connOf(orgId);
    const role = req.user.support ? "admin" : await require("../auth/access").liveRoleIn(req.user.userId, orgId);
    const base = { title: "QuickBooks this morning", can: { send: role === "admin", record: !!role && role !== "viewer" }, auto: org.qbo_morning_check === true, cantSee: MC.CANT_SEE };
    if (!conn) {
      const [was] = await query("SELECT finished_at FROM books_checks WHERE org_id=? AND status='ok' ORDER BY started_at DESC LIMIT 1", [orgId]);
      const [ever] = await query("SELECT 1 AS yes FROM bookkeeping_connections WHERE org_id=? AND vendor='quickbooks' LIMIT 1", [orgId]);
      if (!ever) return res.json({ state: "none" });
      return res.json({ ...base, state: "disconnected", fix: "reconnect",
        sentence: `QuickBooks is disconnected, so the morning check has stopped.${was ? ` It last ran at ${when(was.finished_at, tz)}.` : ""}` });
    }
    if (isDemo(org, conn)) return res.json({ ...base, state: "demo", sentence: "This is the demo's example connection, so there is no QuickBooks company to check each morning." });
    const realm = String(conn.realm_id || "");
    // FIX-93: a refused sign-in is said before anything else; accounts can't be chosen without one.
    if (!(await MC.needsSignIn(query, orgId, conn)) && !Object.keys(MC.accountsOf(conn, orgToday(tz)).accounts).length) return res.json({ ...base, state: "needs_accounts", fix: "map", sentence: MC.NEEDS_ACCOUNTS });   // ORG_TZ_SEAM_OK
    const [last] = await query("SELECT * FROM books_checks WHERE org_id=? AND realm_id=? ORDER BY started_at DESC LIMIT 1", [orgId, realm]);
    if (!last) return res.json({ ...base, state: "waiting", sentence: base.auto
      ? "No check of this QuickBooks company yet. The first one runs at 5 AM tomorrow and looks at the day before."
      : "No check of this QuickBooks company yet, and the morning check is off." });
    // Signed in again since: the failed try says nothing about the sign-in held now.
    if (MC.signedInSince(last, conn))   // FIX-93: the same answer Connections and Home read
      return res.json({ ...base, state: "waiting", sentence: `QuickBooks is connected again. Press Check now${base.auto ? ", or the next check runs in the morning" : " to compare the two"}.` });
    if (last.status !== "ok") {
      const [good] = await query("SELECT finished_at FROM books_checks WHERE org_id=? AND realm_id=? AND status='ok' ORDER BY started_at DESC LIMIT 1", [orgId, realm]);
      return res.json({ ...base, state: "failed", fix: last.error === "does_not_foot" ? "again" : "reconnect", at: last.finished_at,
        sentence: `${last.sentence} Tried at ${when(last.finished_at, tz)}.${good ? ` The last full check was at ${when(good.finished_at, tz)}.` : ""}` });
    }
    const rows = (await query(`SELECT * FROM (${MC.liveRowsSql()}) x ORDER BY x.day, x.id`, [orgId, last.id])).map(r => ({ ...r, cents: BG.whole(r.cents) }));
    const figures = {};
    for (const k of Object.keys(BUCKETS)) {
      const mine = rows.filter(r => r.bucket === k), cents = BG.total(mine);
      figures[k] = { key: k, label: BUCKETS[k].label, definition: BUCKETS[k].sentence, count: mine.length, cents, value: cents / 100, kind: "money",
        source: { key: "books-morning", params: { check: last.id, bucket: k } } };
    }
    // Which of Steward's rows can go: exactly the ones Sync has waiting, under its own rule.
    const only = rows.filter(r => r.bucket === "steward_only"), theirs = only.map(r => r.gift_id).filter(Boolean);
    const q = QS().pendingRowsSql(orgId, QS().startDateOf(conn, QS().readMapping(conn)), { giftIds: theirs });
    const sendable = new Set(theirs.length ? (await query(q.sql, q.args)).map(g => g.id) : []);
    // QBO-2: and a refund waiting to go, by its own id.
    if (only.some(r => r.kind === "refund")) (await require("../qbo/entries").refundsWaiting(orgId, realm, QS().startDateOf(conn, QS().readMapping(conn)))).forEach(x => x.waits || sendable.add(x.id));
    const idOf = r => r.gift_id || r.line_key;
    const row = r => ({ id: r.id, kind: r.kind, cents: r.cents, words: formatCents(r.cents), day: r.day, name: r.name || (r.kind === "refund" ? "A refund" : "No name in QuickBooks"), customer: r.donor_id ? null : r.name || null,
      donorId: r.donor_id || null, giftId: r.gift_id || null, reason: r.reason,
      entry: r.txn_type ? MC.ENTITY_WORDS[r.txn_type] || null : null, link: ["Deposit", "SalesReceipt", "RefundReceipt"].includes(r.txn_type) ? QS().txnLink(r.txn_type, r.txn_id) : null });
    const today = orgToday(tz);   // ORG_TZ_SEAM_OK
    const span = last.window_from === last.window_to ? T.civilLocale(last.window_from, { month: "short", day: "numeric" })
      : `${T.civilLocale(last.window_from, { month: "short", day: "numeric" })} to ${T.civilLocale(last.window_to, { month: "short", day: "numeric" })}`;
    const left = [last.skipped ? `${last.skipped} skipped ${last.skipped === 1 ? "gift" : "gifts"} left out` : null,
      last.other_accounts ? `${last.other_accounts} QuickBooks ${last.other_accounts === 1 ? "line" : "lines"} on other accounts not compared` : null].filter(Boolean);
    const n = figures.qbo_only.count + figures.steward_only.count;
    res.json({ ...base, state: "ok", checkId: last.id, at: last.finished_at, late: base.auto && last.org_day < today && T.orgClock(tz).hour > CHECK_HOUR,   // ORG_TZ_SEAM_OK
      sentence: figures.agree.count + n === 0 ? `Nothing to compare: no donation entry in QuickBooks and no deposit in Steward for ${span}.`
        : n === 0 ? `Everything this check looked at is in both, to the cent.` : `${n} ${n === 1 ? "entry doesn't" : "entries don't"} line up.`,
      checked: `Checked at ${when(last.finished_at, tz)}, for ${span} and anything changed or still open since the check before.`,
      leftOut: left.length ? `${left.join("; ")}.` : null, figures,
      qboOnly: rows.filter(r => r.bucket === "qbo_only").map(r => ({ ...row(r), recordable: r.recordable === true })),
      stewardOnly: only.map(r => ({ ...row(r), sendable: sendable.has(idOf(r)) })),
      sendIds: only.map(idOf).filter(id => sendable.has(id)) });
  }));

  async function gate(req, res) {
    const org = await orgOf(req.user.orgId);
    if (!org || org.qbo_sync_enabled !== true) { res.status(403).json({ error: "qbo_not_enabled", sentence: "QuickBooks sync is not turned on for this organization yet." }); return null; }
    const conn = await connOf(req.user.orgId);
    if (!conn) { res.status(409).json({ error: "not_connected", sentence: "QuickBooks is disconnected, so there is nothing to check. Connect it again first." }); return null; }
    if (isDemo(org, conn)) { res.status(409).json({ error: "demo", sentence: "This is the demo's example connection. It reads nothing from QuickBooks." }); return null; }
    return { org, conn };
  }

  app.post("/qbo/morning/run", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const g = await gate(req, res); if (!g) return;
    const { orgId } = req.user;
    const out = await once(orgId, () => MC.checkOrg({ orgId, conn: g.conn, today: orgTodayNow(g.org), tz: g.org, who: actor(req), tokenFor: tokenFor(orgId) }));
    if (!out) return res.status(409).json({ error: "busy", sentence: "A check is already running. Look again in a minute." });
    if (req.audit) req.audit.summary(out.ok ? "Checked Steward against QuickBooks" : "Tried to check Steward against QuickBooks");
    if (!out.ok && !out.checkId) return res.status(out.status).json({ error: out.error, sentence: out.sentence });
    res.json({ ok: out.ok, checkId: out.checkId });   // the card says what it found, once
  }));

  app.put("/qbo/morning/auto", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const on = !!(req.body && req.body.on === true);
    await setCheck(req.user.orgId, on);
    if (req.audit) req.audit.summary(`Turned the QuickBooks morning check ${on ? "on" : "off"}`);
    res.json({ ok: true, auto: on });
  }));

  // ── RECORD THIS GIFT ──────────────────────────────────────────────────
  // The claim (qbo_read_gifts, one row per QuickBooks line ever recorded) is taken before the gift, as the QuickBooks read
  // takes it, so the same line can't be two gifts whichever door it comes through. The row then counts as Agree.
  app.post("/qbo/morning/record", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const g = await gate(req, res); if (!g) return;
    const { orgId } = req.user, who = actor(req), b = req.body || {}, realm = String(g.conn.realm_id || "");
    const QR = require("../qbo/qboRead");
    const [row] = await query(`SELECT x.* FROM books_check_rows x JOIN books_checks c ON c.id = x.check_id AND c.org_id = x.org_id
      WHERE x.org_id=? AND x.id=? AND x.realm_id=? AND c.status='ok' AND x.bucket='qbo_only' AND x.recordable AND x.line_key IS NOT NULL AND x.cents > 0`, [orgId, String(b.rowId || ""), realm]);
    if (!row) return res.status(404).json({ error: "not_found", sentence: "That QuickBooks entry is not one this card can record. Reload the card." });
    const [d] = await query(BG.PERSON, [String(b.donorId || ""), orgId]);
    if (!d) return res.status(400).json({ error: "pick_person", sentence: "Pick the person this gift came from." });
    const cents = BG.whole(row.cents), today = orgTodayNow(g.org), said = day => T.civilLocale(day, { month: "short", day: "numeric", year: "numeric" });
    const [same] = await QR.sameGift(orgId, d.id, cents, row.day);
    if (same) return res.status(409).json({ error: "already_here", giftId: same.id,
      sentence: `${d.name} already has a ${formatCents(cents)} gift dated ${said(same.date)}. Nothing was recorded. If this is a second gift, add it from their page.` });
    const claim = await query(`INSERT INTO qbo_read_gifts (org_id,line_key,realm_id,txn_type,txn_id,customer_id,cents,run_id,status,created_by,created_by_name)
       VALUES (?,?,?,?,?,?,?,?,'recorded',?,?) ON CONFLICT (org_id, line_key) DO NOTHING RETURNING line_key`,
      [orgId, row.line_key, realm, row.txn_type, row.txn_id, row.customer_id, cents, row.check_id, who.id, who.name]);
    const already = () => res.status(409).json({ error: "already_a_gift", sentence: "This QuickBooks entry is already a gift in Steward." });
    if (!claim.length) return already();
    const drop = () => run("DELETE FROM qbo_read_gifts WHERE org_id=? AND line_key=? AND gift_id IS NULL", [orgId, row.line_key]);
    let w;
    try {
      w = await recordGift({ orgId, donorId: d.id, amount: cents / 100, date: row.day, type: "cash", notes: row.memo || "", fundId: row.fund_id || null,
        paymentMethod: row.method || null, checkNumber: row.check_number || null, externalId: `qbo:${row.line_key}`, conflict: "external",
        readFromVendor: "quickbooks", source: "quickbooks", actorId: who.id, actorName: who.name, history: true, liveRead: true, today, door: "qbo_read" });
    } catch (e) { await drop(); throw e; }
    if (!w || w.duplicate || !w.gift) { await drop(); return already(); }
    await run("UPDATE qbo_read_gifts SET gift_id=?, updated_at=NOW() WHERE org_id=? AND line_key=?", [w.gift.id, orgId, row.line_key]);
    res.status(201).json({ ok: true, giftId: w.gift.id, donorId: w.donorId || d.id, sentence: `Recorded the ${formatCents(cents)} gift from ${d.name}, dated ${said(row.day)}. Nothing was sent to QuickBooks.` });
  }));

  app.post("/qbo/sync/preview", requireAuth, requireAdmin, wrap(async (req, res) => {
    const { orgId } = req.user, b = req.body || {};
    const out = await QS().previewSync({ orgId, all: b.all === true, giftIds: Array.isArray(b.giftIds) ? b.giftIds.map(String) : null });
    if (!out.ok) return res.status(out.status || 409).json({ error: out.error, sentence: out.sentence });
    res.json(out);
  }));

  const orgTodayNow = org => orgToday({ timezone: org.timezone });   // ORG_TZ_SEAM_OK

  // ── THE JOB ───────────────────────────────────────────────────────────
  // Every quarter hour it looks for orgs whose own clock has passed 5 AM with no automatic check today. A check that
  // couldn't reach QuickBooks is tried again two hours later, at most three times a day, so one bad minute isn't a lost morning.
  shared = async function processBooksMorning({ now = new Date(), onlyOrgId = null } = {}) {
    const live = await require("../orgs/liveOrgs").liveOrgIds(query);
    const connected = (await query("SELECT DISTINCT org_id FROM bookkeeping_connections WHERE vendor='quickbooks' AND status <> 'disconnected' AND (?::text IS NULL OR org_id = ?::text)", [onlyOrgId, onlyOrgId])).map(r => r.org_id);
    const orgs = await checkedOrgs(connected.filter(id => live.includes(id)));
    const touched = [];
    let ok = 0, failed = 0;
    for (const org of orgs) {
      const clock = T.orgClock({ timezone: org.timezone }, now);   // ORG_TZ_SEAM_OK
      if (clock.hour < CHECK_HOUR) continue;
      const conn = await connOf(org.id);
      if (!conn || isDemo(org, conn)) continue;
      const tries = await query("SELECT status, started_at FROM books_checks WHERE org_id=? AND realm_id=? AND org_day=? AND automatic ORDER BY started_at DESC", [org.id, String(conn.realm_id || ""), clock.date]);
      if (tries.some(t => t.status === "ok") || tries.length >= 3) continue;
      if (tries.length && new Date(now) - new Date(tries[0].started_at) < 2 * 3600e3) continue;
      const r = await once(org.id, () => MC.checkOrg({ orgId: org.id, conn, today: clock.date, tz: org, who: JOB, tokenFor: tokenFor(org.id), automatic: true }))
        .catch(e => { console.error("[books-morning]", org.id, e.message); return null; });
      if (!r || !r.checkId) continue;
      touched.push(org.id); if (r.ok) ok++; else failed++;
    }
    return { detail: `${orgs.length} org(s) with the morning check on; ${ok} checked, ${failed} could not be`, orgs: touched, summary: "Checked Steward against QuickBooks. Nothing was sent." };
  };
}

// The three figures' rows (server/reports/sourceModules.js): the card's own query, one bucket of one check.
const sources = ({ FigureParamError }) => ({
  "books-morning": {
    label: "QuickBooks this morning",
    measure: () => "sum",
    params: { check: "id:required", bucket: "word:required" },
    sentence: p => (BUCKETS[p.bucket] || {}).sentence || "Rows from one QuickBooks check.",
    sql: (orgId, p) => {
      if (!BUCKETS[p.bucket]) throw new FigureParamError("bucket is not one of the check's three.");
      return { sql: `SELECT x.id, CASE WHEN x.gift_id IS NOT NULL THEN 'gift' ELSE 'quickbooks' END AS type, x.donor_id, COALESCE(x.name, 'No name in QuickBooks') AS name, x.day AS date,
          ROUND(x.cents / 100.0, 2) AS amount, x.reason AS detail FROM (${MC.liveRowsSql()}) x WHERE x.bucket = ?`, args: [orgId, p.check, p.bucket] };
    },
  },
});

module.exports = { routers, mount, sources, BUCKETS,
  processBooksMorning: (...args) => { if (!shared) throw new Error("processBooksMorning called before routes/finance mount()"); return shared(...args); } };
