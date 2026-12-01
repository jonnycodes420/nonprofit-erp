// fleet: "Billing page renders BLANK for director and officer on staging Harborlight at /app/billing (sidebar and demo banner only, no content, no error, confirmed twice for officer)."
// fixed by: TRUST-3
// inputs: /app/billing typed in the address bar, as the director (admin) and the officer (staff) (made-up data in the test's own org)
//
// /app/billing was never a page: Billing is a section of Settings, so the address parsed as a tab named "billing" that
// nothing draws, for every role (prod had it too; neither PRICING-2 nor ACCESS-4 caused it). The address now opens
// Settings → Billing. An admin's Billing answers with a plan for every kind of org (a demo org, free until a date, a
// price agreed by hand, a quote above 10,000 records); staff get the plan line only, and the page tells them in one
// sentence that Billing is open to the admins.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, api, q, login } = require("../helpers");
const { freshOrg, run, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1130b01";
const ROOT = path.join(__dirname, "..", "..");

run(async () => {
  // 1. The address. parseAppUrl is the one reader of an app path (client/src/lib/appUrls.js).
  const U = await import("../../client/src/lib/appUrls.js");
  for (const p of ["/app/billing", "/app/billing/", "/app/plan"]) {
    const r = U.parseAppUrl(p, "", "");
    ok(`${p} opens Settings → Billing, not a tab nothing draws`, r && r.tab === "settings" && r.opts && r.opts.section === "billing" && r.legacy === true, r);
  }
  const settings = fs.readFileSync(path.join(ROOT, "client/src/components/Settings.jsx"), "utf8");
  ok("someone Billing is not for is told so in one sentence", /section==="billing"&&!isAdmin[\s\S]{0,400}Billing is open to your organization's admins\./.test(settings));
  ok("a Billing read that fails says so instead of loading for ever", /\/billing\/status"\)\.then\(setBilling\)\.catch\(\(\)=>setBilling\(false\)\)/.test(settings));

  // 2. The plan, for an admin, on every kind of org.
  const tok = await freshOrg(ORG, "Fleet W-1130-Billing-01 (test)");
  const plan = async label => {
    const r = await api("GET", "/billing/status", tok);
    ok(`${label}: Billing answers with the plan`, r.status === 200 && r.body && r.body.plan && r.body.priceSource, { status: r.status, body: r.body && { plan: r.body.plan, priceSource: r.body.priceSource } });
    return r.body || {};
  };
  await plan("a plain org");
  await q(`UPDATE orgs SET is_demo_org = true WHERE id = $1`, [ORG]);
  await plan("a demo org");
  await q(`INSERT INTO org_price_terms (id, org_id, kind, until_on, reason, created_by, created_by_name) VALUES ('opt_w1130b01_free', $1, 'free_until', '2027-06-30', 'fleet test', 'system:fleet', 'Fleet test')`, [ORG]);
  const free = await plan("free until a date");
  ok("free until a date says Free", free.priceSource === "free_until" && free.freeUntil === "2027-06-30", free.priceSource);
  await q(`DELETE FROM org_price_terms WHERE org_id = $1`, [ORG]);
  await q(`UPDATE orgs SET custom_price_cents = 12300 WHERE id = $1`, [ORG]);
  const over = await plan("a price agreed by hand");
  ok("the agreed price is the price", over.priceSource === "rate" && over.priceUsd === 123, { src: over.priceSource, usd: over.priceUsd });
  await q(`UPDATE orgs SET custom_price_cents = NULL WHERE id = $1`, [ORG]);
  // Above 10,000 records the plan is a quote. Made-up people with one gift each, in one statement each.
  await q(`INSERT INTO donors (id, org_id, name, created_by, created_by_name)
           SELECT 'd_w1130b01_' || g, $1, 'Quill Number ' || g, 'system:fleet', 'Fleet test' FROM generate_series(1, 10010) g`, [ORG]);
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, created_by, created_by_name)
           SELECT 'g_w1130b01_' || g, $1, 'd_w1130b01_' || g, 10, (CURRENT_DATE - 30)::text, 'one-time', 'system:fleet', 'Fleet test' FROM generate_series(1, 10010) g`, [ORG]);
  const quote = await plan("a quote above 10,000 records");
  ok("above 10,000 records the price is a quote", quote.priceSource === "quote" && !!quote.quoteLine, { src: quote.priceSource, records: quote.records });
  // The made-up 10,010 were written straight to the tables (no stored totals): taken away again, so the battery's
  // after-run check of stored totals reads nothing this file left half-written.
  await q(`DELETE FROM gifts WHERE org_id = $1 AND id LIKE 'g_w1130b01_%'`, [ORG]);
  await q(`DELETE FROM donors WHERE org_id = $1 AND id LIKE 'd_w1130b01_%'`, [ORG]);

  // 3. Staff: the plan line rides every page, and the rest of Billing is refused (ACCESS-4), never blank.
  await q(`INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES ('u_w1130b01_staff', $1, 'staff.w1130b01@fleet.test', $2, 'Odile Staffwell', 'staff')`, [ORG, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = await login("staff.w1130b01@fleet.test", PASSWORD);
  const line = await api("GET", "/billing/status", staff);
  ok("staff get the plan line, cut down", line.status === 200 && line.body && line.body.plan && line.body.records === undefined, line.body);
  const rest = await api("GET", "/billing/invoices", staff);
  ok("staff are refused the rest of Billing", rest.status === 403, rest.status);
});
