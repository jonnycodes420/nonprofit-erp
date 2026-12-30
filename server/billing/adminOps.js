// server/billing/adminOps.js · the super admin's checks: notifications, observability, reconcile,
// failed jobs, data integrity and the donor network's applications.
//
// SPLIT-7: moved VERBATIM from routes/billing.js. Nothing in it changed.
//
// routes/billing.js mounts it: its routers sit inside routes/billing.js's r0 and routes/billing.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");
const ORG_KIND = require("../orgs/orgKind");

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};

function mount(ctx) {
const {
  billingStripe, checkBillingPriceModes, checkWebhookSubscriptions, einLookup, linkEmailToAccounts,
  opsAlert, processNetworkGate, query, reconcileStripeVsGifts, recordTick, requireAdmin, requireAuth,
  requireSuperAdmin, retryFailedNotifications, run, stripeChargesEnabled, wrap,
} = ctx;
let app = routers.r0;

// ── Notification retry (ops/test hook — BUILD-45 / F-2) ────────────────────
// Drives retryFailedNotifications NOW for the caller (drives the exact
// scheduled path; same bar as /pipeline/run-auto-lapse, /workflows/run-sweeps).
// `force` retries due-or-not (for a deterministic test); otherwise honors the
// backoff window. SECURE-1: super admin only. The retry runs over EVERY org's
// failed notifications, so an org admin of a self-signup org could force a
// burst of mail across tenants past the backoff.
app.post("/admin/notifications/retry", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const result = await retryFailedNotifications({ force: !!(req.body && req.body.force) });
  res.json(result);
}));

// ── Sentry test hook (org-admin-gated) ─────────────────────────────────────
// Fires a deliberate test error down one of the two backend reporting paths:
//   ?mode=route      → throws inside a route handler (Express error handler → Sentry)
//   ?mode=rejection  → fire-and-forget rejected promise (process unhandledRejection → Sentry)
// Used to verify events actually arrive in Sentry — safe to keep: admin-only,
// writes nothing, and each call produces exactly one error event.
app.post("/admin/debug/sentry-test", requireAuth, requireAdmin, wrap(async (req, res) => {
  const mode = req.query.mode || "route";
  if (mode === "rejection") {
    setTimeout(() => { Promise.reject(new Error(`[sentry-test] deliberate unhandledRejection by ${req.user.userId} at ${new Date().toISOString()}`)); }, 10);
    return res.json({ ok: true, fired: "rejection" });
  }
  // SECURE-2: an optional note rides in the message, so a test can plant a
  // donor's details here and prove the redactor took them out of the log
  // line and the Sentry event.
  const note = typeof (req.body && req.body.note) === "string" ? " " + req.body.note.slice(0, 300) : "";
  throw new Error(`[sentry-test] deliberate route error by ${req.user.userId} at ${new Date().toISOString()}${note}`);
}));

// Addresses that cannot reach a real person — RFC 2606's reserved names, which
// publish no MX. Everything else is a real mailbox somewhere, which is the
// whole point of the check.
//
// It lives in shared/reservedDomains.js rather than here because
// tests/email-links.test.js bans the LOOPBACK HOSTNAME from server.js
// OUTRIGHT -- no exception list, because the moment a guard grows one it stops
// being checkable. The predicate legitimately has to name that hostname, so it
// went somewhere it can. (And this comment deliberately does not write it
// either: a guard that greps source must strip comments first, or the file
// explaining why a string was removed fails the rule it documents -- a trap
// this repo has already paid for twice.)
let _reservedDomains = null;
async function reservedDomains() {
  return _reservedDomains || (_reservedDomains = await import("../../shared/reservedDomains.js"));
}

// The alert the incident would have tripped on 10 September: a demo org sent
// mail to a real mailbox provider. Run on a tick rather than in the send path,
// so a slow check can never delay or break a send.
async function checkDemoOrgSends() {
  const rows = await query(
    `SELECT e.org_id, o.name AS org_name, e.recipient_domain, COUNT(*)::int AS n
       FROM email_log e JOIN orgs o ON o.id = e.org_id
      WHERE e.created_at >= NOW() - INTERVAL '1 hour'
        AND e.status = 'sent'
        AND (${ORG_KIND.demoOrgSql("o")} OR o.emails_enabled = FALSE)
      GROUP BY e.org_id, o.name, e.recipient_domain`);
  const { reachesARealMailbox } = await reservedDomains();
  const bad = rows.filter(r => r.recipient_domain && reachesARealMailbox(r.recipient_domain));
  if (!bad.length) return "clean";
  await opsAlert("demo_org_send",
    `A demo organization sent mail to a real address`,
    bad.map(b => `${b.org_name} (${b.org_id}) sent ${b.n} to ${b.recipient_domain}`).join("; "));
  return `ALERTED: ${bad.length}`;
}
app = routers.r1;

// THE PAGE. One route, super-admin only, four sections, all reads.
app.get("/admin/observability", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [emails, ticks, sources, agent, demoSends] = await Promise.all([
    // Every outbound email in the last 7 days: org, recipient DOMAIN, template
    // and status. Never the address.
    query(`SELECT e.id, e.org_id, o.name AS org_name, o.org_kind, o.emails_enabled,
                  e.recipient_domain, e.kind, e.subject, e.status, e.error, e.created_at
             FROM email_log e LEFT JOIN orgs o ON o.id = e.org_id
            WHERE e.created_at >= NOW() - INTERVAL '7 days'
            ORDER BY e.created_at DESC LIMIT 500`),
    // Every background tick with its last run and result.
    query(`SELECT DISTINCT ON (name) name, started_at, finished_at, ok, detail, error
             FROM tick_log ORDER BY name, started_at DESC`),
    // Every giving-source sync with rows read and errors.
    query(`SELECT gs.id, gs.org_id, o.name AS org_name, CASE WHEN gs.provider LIKE 'custom-%' THEN gs.display_name ELSE gs.provider END AS provider, gs.status,
                  gs.last_synced_at, gs.last_error
             FROM giving_sources gs LEFT JOIN orgs o ON o.id = gs.org_id
            ORDER BY gs.last_synced_at DESC NULLS LAST LIMIT 200`).catch(() => []),
    // Every agent run with proposals made and withheld.
    query(`SELECT r.id, r.org_id, o.name AS org_name, r.started_at, r.status,
                  r.drafted, r.sent, r.declined, r.withheld, r.withheld_reason, r.error
             FROM agent_runs r LEFT JOIN orgs o ON o.id = r.org_id
            WHERE r.started_at >= NOW() - INTERVAL '7 days'
            ORDER BY r.started_at DESC LIMIT 200`).catch(() => []),
    query(`SELECT COUNT(*)::int AS n FROM email_log e JOIN orgs o ON o.id = e.org_id
            WHERE e.created_at >= NOW() - INTERVAL '7 days' AND e.status='sent'
              AND (${ORG_KIND.demoOrgSql("o")} OR o.emails_enabled = FALSE)`),
  ]);

  // THE ONE LINE THAT WOULD HAVE ENDED THE INCIDENT ON DAY ONE.
  const { reachesARealMailbox } = await reservedDomains();
  const realProviderFromDemo = emails.filter(e =>
    e.status === "sent" && e.recipient_domain && reachesARealMailbox(e.recipient_domain)
    && (ORG_KIND.isDemoOrg(e) || e.emails_enabled === false));

  res.json({
    window: "7 days",
    emails,
    // Counted separately so it is a HEADLINE, not a row somebody has to spot.
    alarm: {
      demoOrgRealSends: realProviderFromDemo.length,
      demoOrgSendsAny: (demoSends && demoSends[0] && demoSends[0].n) || 0,
      failedTicks: ticks.filter(t => t.ok === false).map(t => t.name),
      sourceErrors: (sources || []).filter(x => x.last_error).map(x => x.id),
      sentence: realProviderFromDemo.length
        ? `${realProviderFromDemo.length} message${realProviderFromDemo.length === 1 ? "" : "s"} ` +
          `reached a real mailbox provider from an organization marked as demonstration data.`
        : "",
    },
    ticks, sources, agentRuns: agent,
    // What the alert would do, and to whom, stated rather than assumed.
    alerting: { to: process.env.FOUNDER_EMAIL || null,
                configured: !!process.env.FOUNDER_EMAIL,
                triggers: ["a demo org sending to a real address", "a background tick failing", "a 5xx burst"] },
  });
}));

// Drives the demo-org check now, for ops and for the suite.
app.post("/admin/observability/run-checks", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const demo = await recordTick("demo-org-send-check", checkDemoOrgSends);
  res.json({ ok: true, demo });
}));

// MAIL-1: the founder onboarding drip that lived here is gone. Jonathan writes
// and sends onboarding himself; see mailPolicy.js.
// Ops/test hook (super-admin — the guard reads across every org's connected
// account, so it is a platform operation, not an org-scoped one). Returns the
// full divergence detail so a human can act: charge id, account, amount, age.
app.post("/admin/reconcile/run", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const result = await reconcileStripeVsGifts();
  res.json(result);
}));
// BUILD-63 Part 2 — on-demand manifest-vs-live-subscription diff (super-admin).
// Returns the full per-endpoint diff (missing/extra event types) so Jonathan can
// fix the subscription list in one pass. Read-only.
app.post("/admin/webhook-subscriptions/check", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const result = await checkWebhookSubscriptions();
  res.json(result);
}));

app.get("/admin/billing-diagnostic", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const status = await checkBillingPriceModes();
  res.json({
    billingConfigured: !!billingStripe,
    ...status,
    hint: status.ok === false
      ? "The billing key and price IDs are in different Stripe modes. Align them (all test or all live)."
      : undefined,
  });
}));

// SCALE-1 · A JOB THAT FAILED FIVE TIMES STOPS, AND IS LISTED HERE with its
// org and its error. Retry puts it back on the queue with its tries reset.
app.get("/admin/jobs/failed", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const JQ = require("../jobs/jobQueue");
  res.json({ jobs: await JQ.deadJobs(200), health: await JQ.refreshHealth() });
}));
app.post("/admin/jobs/:id/retry", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const out = await require("../jobs/jobQueue").retry(req.params.id);
  if (!out) return res.status(404).json({ error: "not_found" });
  res.json({ ok: true, ...out });
}));

// ── Data integrity diagnostics (super admin) ────────────────────────────────
// Ad hoc maintenance tool: reports (and can fix) drift left behind by manual
// edits directly in the DB — orgs with no users left to log in, and TEXT
// columns that reference a user_id/donor "logged by" style but aren't real
// FK constraints, so deleting a user row via Table Editor never errors and
// silently leaves dangling references behind.
const DANGLING_USER_REF_CHECKS = [
  { table: "interactions", col: "created_by" },
  { table: "donors", col: "assigned_to" },
  { table: "donor_materials", col: "uploaded_by" },
  { table: "milestone_drafts", col: "reviewed_by" },
  { table: "note_reminders", col: "sent_by" },
  { table: "board_reports", col: "generated_by" },
  // fin_audit_log is NOT here: a removed user's id in the log is the point of
  // the log (FIX-12), and the append-only trigger would refuse the fix anyway.
  { table: "ai_log", col: "user_id" },
  { table: "invites", col: "invited_by" },
];
// NOT NULL + UNIQUE(user_id)/user_id columns — can't null these, the whole
// row is dead once the user is gone (an OAuth connection or reset token
// nobody can use), so a dangling reference here means DELETE the row, not
// null the column.
const DANGLING_USER_ROW_CHECKS = [
  { table: "gmail_connections", col: "user_id", hasOrgId: true },
  { table: "password_reset_tokens", col: "user_id", hasOrgId: false },
];

app.get("/admin/data-integrity", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const orphanedOrgs = await query(
    `SELECT o.id, o.name, o.created_at, o.stripe_customer_id, o.stripe_subscription_id, o.subscription_status, o.plan
     FROM orgs o WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id) ORDER BY o.created_at DESC`,
    []
  );

  const danglingRefs = [];
  for (const c of DANGLING_USER_REF_CHECKS) {
    const rows = await query(
      `SELECT id, org_id, ${c.col} AS dangling_value FROM ${c.table}
       WHERE ${c.col} IS NOT NULL AND ${c.col} NOT IN (SELECT id FROM users)
       LIMIT 5`,
      []
    ).catch(() => []);
    const countRows = await query(
      `SELECT COUNT(*) AS c FROM ${c.table} WHERE ${c.col} IS NOT NULL AND ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => [{ c: 0 }]);
    const count = parseInt(countRows[0]?.c || 0, 10);
    if (count > 0) danglingRefs.push({ table: c.table, column: c.col, count, samples: rows });
  }

  const danglingRows = [];
  for (const c of DANGLING_USER_ROW_CHECKS) {
    const cols = c.hasOrgId ? `id, org_id, ${c.col} AS dangling_value` : `id, ${c.col} AS dangling_value`;
    const rows = await query(
      `SELECT ${cols} FROM ${c.table} WHERE ${c.col} NOT IN (SELECT id FROM users) LIMIT 5`,
      []
    ).catch(() => []);
    const countRows = await query(
      `SELECT COUNT(*) AS c FROM ${c.table} WHERE ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => [{ c: 0 }]);
    const count = parseInt(countRows[0]?.c || 0, 10);
    if (count > 0) danglingRows.push({ table: c.table, column: c.col, count, samples: rows });
  }

  res.json({ orphanedOrgs, danglingRefs, danglingRows });
}));

// Fixes only what's unambiguously safe: nulls a dangling "who did this"
// reference (never touches the parent row's real content), or deletes a
// row that is ENTIRELY about a now-nonexistent user (a dead OAuth
// connection, an unusable reset token) — never touches donors, gifts, or
// any row containing real org data.
app.post("/admin/data-integrity/fix", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const results = { nulled: [], deleted: [] };
  for (const c of DANGLING_USER_REF_CHECKS) {
    const affected = await run(
      `UPDATE ${c.table} SET ${c.col}=NULL WHERE ${c.col} IS NOT NULL AND ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => ({ changes: 0 }));
    if (affected.changes) results.nulled.push({ table: c.table, column: c.col, count: affected.changes });
  }
  // donors.assigned_to_name is a paired display-name column with no FK
  // reference of its own — clear it wherever assigned_to just got nulled
  // above so the two don't fall out of sync (an assigned_to_name with no
  // assigned_to would otherwise look like a UI bug).
  await run(`UPDATE donors SET assigned_to_name=NULL WHERE assigned_to IS NULL AND assigned_to_name IS NOT NULL`, []).catch(() => {});
  await run(`UPDATE board_reports SET generated_by_name=NULL WHERE generated_by IS NULL AND generated_by_name IS NOT NULL`, []).catch(() => {});

  for (const c of DANGLING_USER_ROW_CHECKS) {
    const affected = await run(
      `DELETE FROM ${c.table} WHERE ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => ({ changes: 0 }));
    if (affected.changes) results.deleted.push({ table: c.table, column: c.col, count: affected.changes });
  }
  res.json(results);
}));
async function linkOrgJoinsNetwork(orgId) {
  // Org just became portal-enabled/approved: link every verified account whose
  // email matches one of this org's donor records.
  const rows = await query(
    `SELECT DISTINCT LOWER(d.email) AS em FROM donors d
     WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.email IS NOT NULL AND d.email <> ''`, [orgId]);
  for (const r of rows) await linkEmailToAccounts(orgId, r.em);
}

// ── Admin review queue — a human approves EVERYTHING (auto-approve nothing) ─
app.get("/admin/network/applications", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const status = String(req.query.status || "pending");
  const rows = await query(
    `SELECT na.*, o.name AS org_name, o.org_slug, o.stripe_account_id, o.stripe_connected, u.email AS admin_email
     FROM network_applications na
     JOIN orgs o ON o.id = na.org_id
     LEFT JOIN users u ON u.org_id = na.org_id AND u.role = 'admin'
     WHERE na.status = ? ORDER BY na.created_at ASC LIMIT 100`, [status]);
  res.json(rows);
}));

app.post("/admin/network/applications/:id/decide", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const action = String(req.body?.action || "");
  const reason = String(req.body?.reason || "").slice(0, 500);
  if (!["approve", "hold", "reject"].includes(action)) return res.status(400).json({ error: "action must be approve | hold | reject" });
  const [appRow] = await query(`SELECT * FROM network_applications WHERE id = ?`, [req.params.id]);
  if (!appRow) return res.status(404).json({ error: "not_found" });
  if (action === "approve") {
    // The gate holds even against the approver: EIN verified-and-ok AND
    // Stripe onboarding ACTUALLY complete, or the approve is refused. The EIN
    // is re-checked LIVE (the registry refreshes monthly — the signup-time
    // snapshot is display evidence, never the gate). BUILD-58 (BUILD-57 W-1):
    // Stripe is re-checked LIVE too — `stripe_connected` is set at LINK
    // creation, before any onboarding happens, so the gate now asks Stripe
    // for charges_enabled instead of trusting our own flag. Unreachable
    // Stripe = refuse (an approval must verify; the human retries).
    const liveEin = await einLookup(appRow.ein);
    const [org] = await query(`SELECT stripe_account_id, stripe_connected FROM orgs WHERE id = ?`, [appRow.org_id]);
    const stripeChk = await stripeChargesEnabled(org?.stripe_account_id);
    const gate = {
      einFound: liveEin.found === true && (liveEin.status || "ok") === "ok",
      stripe: stripeChk.ok,
      stripeReason: stripeChk.reason,
      notDispute: appRow.status !== "dispute" || !!req.body?.resolveDispute,
    };
    if (!gate.einFound || !gate.stripe || !gate.notDispute) {
      // A refused approval is a decision too — log it (§3.2 "log every decision").
      const refused = (typeof appRow.decisions === "string" ? JSON.parse(appRow.decisions || "[]") : (appRow.decisions || []));
      refused.push({ at: new Date().toISOString(), by: req.user.userId, action: "approve_refused", gate });
      await run(`UPDATE network_applications SET decisions = ?, updated_at = NOW() WHERE id = ?`, [JSON.stringify(refused), req.params.id]);
      return res.status(400).json({ error: "gate_unmet", gate, message: "EIN verification, Stripe onboarding, and dispute resolution must all pass before approval." });
    }
    // Refresh the stored evidence with the live result the approval relied on.
    await run(`UPDATE network_applications SET ein_result = ? WHERE id = ?`,
      [JSON.stringify({ ...liveEin, checkedAt: new Date().toISOString() }), req.params.id]);
  }
  const newStatus = action === "approve" ? "approved" : action === "hold" ? "held" : "rejected";
  const decisions = (typeof appRow.decisions === "string" ? JSON.parse(appRow.decisions || "[]") : (appRow.decisions || []));
  decisions.push({ at: new Date().toISOString(), by: req.user.userId, action, reason: reason || null });
  await run(`UPDATE network_applications SET status = ?, decisions = ?, updated_at = NOW() WHERE id = ?`,
    [newStatus, JSON.stringify(decisions), req.params.id]);
  if (action === "approve") {
    await run(
      `UPDATE portal_settings SET enabled = true, network_listed = true, updated_at = NOW() WHERE org_id = ?`, [appRow.org_id]);
    linkOrgJoinsNetwork(appRow.org_id).catch(e => console.error("[network] join-link job:", e.message));
  } else {
    await run(`UPDATE portal_settings SET enabled = false, network_listed = false, updated_at = NOW() WHERE org_id = ?`, [appRow.org_id]);
  }
  res.json({ ok: true, status: newStatus });
}));
app.post("/admin/network/run-gate-sweep", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  res.json(await processNetworkGate());
}));
}

module.exports = {
  routers, mount,
};
