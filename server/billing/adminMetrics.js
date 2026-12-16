// server/billing/adminMetrics.js · the super admin's metrics: MRR by month and its target.
//
// SPLIT-7: moved VERBATIM from routes/billing.js. Nothing in it changed.
//
// routes/billing.js mounts it: its router sits inside routes/billing.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");
const ORG_KIND = require("../orgs/orgKind");
const orgTime = require("../../shared/numbers/orgTime");   // CLOCK-1: Steward's own months

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  orgKindFacts, query, requireAuth, requireSuperAdmin, run, withKind, wrap,
} = ctx;
let app = routers.r1;

// The plan line Jonathan set, or the default (orgKind.DEFAULT_TARGET).
async function mrrTarget() {
  const rows = await query("SELECT value FROM admin_settings WHERE key='mrr_target'", []).catch(() => []);
  const v = rows[0]?.value;
  return v && v.start && v.start.month ? v : ORG_KIND.DEFAULT_TARGET;
}

// CLOCK-1: Steward's own months are cut at midnight in Steward's zone (the
// default org zone, New York), not at the server's or the database's midnight.
const STEWARD_CAL = { timezone: orgTime.DEFAULT_TZ };
const monthKey = d => orgTime.orgToday(STEWARD_CAL, d).slice(0, 7);
const monthStart = key => orgTime.localToInstant(`${key}-01T00:00`, STEWARD_CAL.timezone);
const monthEnd = key => { const [y, m] = key.split("-").map(Number);
  return new Date(monthStart(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`).getTime() - 1); };

// Paying customers and MRR at the end of each month, from paid Steward
// invoices: an org counts in month M when a paid invoice's period covers the
// last moment of M (the current month: now). Its MRR is that invoice's
// monthly amount. Then the target line runs on through the plan's last month.
function mrrByMonth(payments, countedIds, target, now = new Date()) {
  const thisKey = monthKey(now);
  const first = payments.length
    ? monthKey(new Date(Math.min(...payments.map(p => new Date(p.paid_at).getTime()))))
    : thisKey;
  const startKey = [first, "2026-10"].sort()[0];
  const lastKey = [thisKey, target.through || "2027-12"].sort().reverse()[0];
  const out = [];
  let [y, m] = startKey.split("-").map(Number);
  for (let guard = 0; guard < 60; guard++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > lastKey) break;
    const future = key > thisKey;
    const at = key === thisKey ? now : monthEnd(key);
    let customers = null, mrrCents = null;
    if (!future) {
      const latest = new Map();
      for (const p of payments) {
        if (!countedIds.has(p.org_id)) continue;
        const start = new Date(p.period_start || p.paid_at).getTime();
        const end = p.period_end ? new Date(p.period_end).getTime() : new Date(p.paid_at).getTime() + 31 * 86400000;
        if (start <= at.getTime() && end >= at.getTime()) {
          const prev = latest.get(p.org_id);
          if (!prev || new Date(p.paid_at) > new Date(prev.paid_at)) latest.set(p.org_id, p);
        }
      }
      customers = latest.size;
      mrrCents = [...latest.values()].reduce((s, p) => s + Number(p.monthly_cents || 0), 0);
    }
    out.push({ month: key, customers, mrr_cents: mrrCents, target: ORG_KIND.targetFor(key, target) });
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

const METRIC_DEFINITIONS = {
  mrr: "The monthly amount on every live Stripe subscription (active or past due) of a Customer or Prospect trial org. Never a plan's list price.",
  arr: "MRR times twelve.",
  paying: "Customer and Prospect trial orgs with a live Stripe subscription that has a monthly amount above zero.",
  trialing: "Customer and Prospect trial orgs whose subscription status is trialing.",
  churned: "Customer and Prospect trial orgs whose subscription ended (canceled or unpaid).",
  conversion: "Paying orgs divided by paying plus churned orgs.",
  left_out: "Demo, Internal test and Fixture orgs, and archived orgs. They never count.",
  counted: "Customer and Prospect trial orgs that are not archived: the only orgs Metrics counts.",
};

app.get("/admin/metrics", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [orgs, facts, target, payments] = await Promise.all([
    query("SELECT * FROM orgs", []),
    orgKindFacts(),
    mrrTarget(),
    query("SELECT org_id, amount_paid_cents, monthly_cents, period_start, period_end, paid_at FROM platform_payments", []),
  ]);
  const now = new Date();
  const startOfMonth = monthStart(monthKey(now));
  const startOfLastMonth = monthStart(orgTime.orgPeriodBounds(STEWARD_CAL, "month", -1, now).start.slice(0, 7));

  const all = orgs.map(o => withKind(o, facts(o.id)));
  const counted = all.filter(o => o.counted);
  const leftOut = all.filter(o => !o.counted);
  // A row a number opens: enough to recognise the org and check the amount.
  const row = o => ({ id: o.id, name: o.name, kind: o.kind, kind_label: o.kind_label, plan: o.plan,
    subscription_status: o.subscription_status, monthly_revenue_cents: o.monthly_revenue_cents,
    stripe_subscription_id: o.stripe_subscription_id || null, created_at: o.created_at, trial_ends_at: o.trial_ends_at,
    reason: o.kind_reason });

  const paying = counted.filter(o => o.monthly_revenue_cents > 0);
  const trialing = counted.filter(o => o.subscription_status === "trialing");
  const churned = counted.filter(o => ORG_KIND.ENDED_STATUSES.has(o.subscription_status));
  const mrrCents = paying.reduce((s, o) => s + o.monthly_revenue_cents, 0);

  const trialDaysLeft = trialing.map(o => {
    if (!o.trial_ends_at) return 30;
    return Math.max(0, Math.ceil((new Date(o.trial_ends_at) - Date.now()) / 86400000));
  });
  const avgTrialDays = trialDaysLeft.length ? Math.round(trialDaysLeft.reduce((a, b) => a + b, 0) / trialDaysLeft.length) : 0;
  const countedIds = new Set(counted.map(o => o.id));
  const newThisMonth = counted.filter(o => new Date(o.created_at) >= startOfMonth);
  const newLastMonth = counted.filter(o => new Date(o.created_at) >= startOfLastMonth && new Date(o.created_at) < startOfMonth);

  const [donors, grants, interactions] = await Promise.all([
    query("SELECT org_id, COUNT(*) AS c FROM donors WHERE deleted_at IS NULL GROUP BY org_id", []),
    query("SELECT org_id, COUNT(*) AS c FROM grants GROUP BY org_id", []),
    query("SELECT org_id, COUNT(*) AS c FROM interactions GROUP BY org_id", []),
  ]);
  const sumCounted = rows => rows.reduce((s, r) => s + (countedIds.has(r.org_id) ? parseInt(r.c, 10) : 0), 0);

  const leftOutBy = { demo: 0, internal_test: 0, fixture: 0, archived: 0 };
  for (const o of leftOut) {
    if (o.archived) leftOutBy.archived++;
    else leftOutBy[o.kind] = (leftOutBy[o.kind] || 0) + 1;
  }
  const parts = [["demo", "demo"], ["internal_test", "internal test"], ["fixture", "fixture"], ["archived", "archived"]]
    .filter(([k]) => leftOutBy[k] > 0).map(([k, w]) => `${leftOutBy[k]} ${w}`);
  const leftOutSentence = leftOut.length
    ? `Left out ${leftOut.length} org${leftOut.length === 1 ? "" : "s"} that are not customers: ${parts.join(", ")}.`
    : "Every org counts: none is a demo, internal test, fixture or archived.";

  const byPlan = {};
  for (const o of paying) {
    const p = o.plan || "unknown";
    byPlan[p] = byPlan[p] || { plan: p, count: 0, mrr_cents: 0 };
    byPlan[p].count++; byPlan[p].mrr_cents += o.monthly_revenue_cents;
  }

  res.json({
    total_orgs: orgs.length,
    counted_orgs: counted.length,
    left_out: leftOutBy,
    left_out_count: leftOut.length,
    left_out_sentence: leftOutSentence,
    paying_customers: paying.length,
    active_subscriptions: paying.length,
    trialing: trialing.length,
    churned: churned.length,
    mrr_cents: mrrCents,
    mrr: mrrCents / 100,
    arr: (mrrCents * 12) / 100,
    avg_trial_days_remaining: avgTrialDays,
    trial_conversion_rate: (paying.length + churned.length) > 0
      ? Math.round((paying.length / (paying.length + churned.length)) * 100)
      : 0,
    new_orgs_this_month: newThisMonth.length,
    new_orgs_last_month: newLastMonth.length,
    total_donors: sumCounted(donors),
    total_grants: sumCounted(grants),
    total_interactions: sumCounted(interactions),
    by_plan: Object.values(byPlan).sort((a, b) => b.mrr_cents - a.mrr_cents),
    by_month: mrrByMonth(payments, countedIds, target, now),
    target,
    definitions: METRIC_DEFINITIONS,
    // EVERY NUMBER OPENS (REPORTS-4): the rows behind each headline, footing.
    rows: {
      mrr: paying.map(row), paying: paying.map(row), trialing: trialing.map(row), churned: churned.map(row),
      conversion: [...paying, ...churned].map(row), counted: counted.map(row), left_out: leftOut.map(row),
      new_this_month: newThisMonth.map(row), new_last_month: newLastMonth.map(row),
    },
  });
}));

// The plan line. Jonathan sets where it starts and how fast it climbs.
app.post("/admin/metrics/target", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const b = req.body || {};
  const month = String(b.startMonth || "").trim();
  const through = String(b.through || "").trim();
  const customers = Number(b.startCustomers), monthlyNet = Number(b.monthlyNet);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(through) || through < month)
    return res.status(400).json({ error: "bad_target", message: "Give the first milestone month and the last month as YYYY-MM, the last on or after the first." });
  if (!Number.isFinite(customers) || customers < 0 || !Number.isFinite(monthlyNet) || monthlyNet < 0)
    return res.status(400).json({ error: "bad_target", message: "Customers and net new a month are numbers, zero or more." });
  const value = { start: { month, customers: Math.round(customers) }, monthlyNet: Math.round(monthlyNet), through };
  await run(`INSERT INTO admin_settings (key, value, updated_at, updated_by) VALUES ('mrr_target', ?, NOW(), ?)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [JSON.stringify(value), req.user.userId]);
  res.json({ ok: true, target: value });
}));
}

module.exports = {
  routers, mount,
};
