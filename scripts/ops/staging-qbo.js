// scripts/ops/staging-qbo.js · QBO-2 item 1. THE WALK ORG ON INTUIT'S SANDBOX.
//
// staging-seed.js runs this for org_stagewalk, and `--qbo-only` runs it alone. Three steps, each safe to repeat:
//   keep     before a rebuild, the walk org's QuickBooks sign-in (sealed, never opened or printed) is set aside, and put back
//            on the org made again under the same id, so a person signs in to the sandbox once and not after each rebuild;
//   on       QuickBooks is switched on for the walk org (orgs.qbo_sync_enabled), on staging only;
//   map      once somebody has signed in, every fund and every kind of sale is mapped to one of the sandbox company's own
//            accounts, through the app's own routes.
// It refuses any QuickBooks but Intuit's sandbox. The sign-in itself is a person's: docs/needs-jonathan/QBO-2.md.
"use strict";

const SANDBOX = /^https:\/\/sandbox-quickbooks\.api\.intuit\.com\/?$/;

async function keep(q, org) {
  const [row] = await q(`SELECT * FROM bookkeeping_connections WHERE org_id=$1 AND vendor='quickbooks' AND status <> 'disconnected' AND credentials_sealed IS NOT NULL`, [org]);
  return row || null;
}
async function putBack(q, row) {
  if (!row) return;
  // Every column it had, so the token's expiry and refresh day come with it. JSON goes back as JSON.
  const cols = Object.keys(row).filter(k => /^[a-z_]+$/.test(k) && row[k] !== null);
  const value = v => (v && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);
  await q(`INSERT INTO bookkeeping_connections (${cols.join(",")}) VALUES (${cols.map((_, i) => "$" + (i + 1)).join(",")}) ON CONFLICT DO NOTHING`, cols.map(k => value(row[k])));
}

// The sandbox company's accounts, by what Intuit names them there; any income account when a name is missing.
function choose(lists, funds, saleKinds) {
  const pick = (list, re, i = 0) => list.find(a => re.test(a.name)) || list[i % (list.length || 1)] || null;
  const as = a => ({ accountId: a.id, accountName: a.name }), income = lists.income || [], cls = (lists.classes || [])[0];
  const gifts = pick(income, /donation|contribution|^services$/i), sale = [/ticket|sales of product/i, /member|fees billed/i, /auction|other income|^sales$/i];
  return { depositAccount: pick(lists.deposit || [], /^checking$/i), feeAccount: pick(lists.expense || [], /merchant|processing|bank charges|commissions/i),
    funds: Object.fromEntries([{ id: "__none" }, ...funds].map(f => [f.id, { ...as(gifts), ...(cls ? { classId: cls.id, className: cls.name } : {}) }])),
    types: Object.fromEntries(saleKinds.map((k, i) => [k.id, as(pick(income, sale[i] || sale[0], i + 1))])) };
}

async function seedQbo({ q, api, token, org, base = process.env.INTUIT_API_BASE || "" }) {
  if (!SANDBOX.test(base)) return { ok: false, sentence: "INTUIT_API_BASE isn't Intuit's sandbox on this server, so the walk org was left alone." };
  await q(`UPDATE orgs SET qbo_sync_enabled = true WHERE id = $1`, [org]);
  if (!(await keep(q, org))) return { ok: true, mapped: false, sentence: "QuickBooks is on, and nobody has signed in to the sandbox company yet (docs/needs-jonathan/QBO-2.md)." };
  const lists = await api("POST", "/qbo/lists", token, {}), now = await api("GET", "/qbo", token);
  if (lists.status !== 200 || !(lists.body.income || []).length) return { ok: false, sentence: `The sandbox company's accounts couldn't be read (${lists.status}): ${(lists.body && lists.body.sentence) || "no sentence"}` };
  const m = now.body.mapping, want = choose(lists.body, (now.body.funds || []).filter(f => f.id !== "__none"), now.body.saleKinds || []);
  const r = await api("PUT", "/qbo/mapping", token, { mode: m.mode, bankChosen: true, startDate: m.startDate, campaigns: m.campaigns || {}, ...want });
  return r.status === 200 ? { ok: true, mapped: true, sentence: `QuickBooks is on and mapped: ${Object.keys(want.funds).length} funds and ${Object.keys(want.types).length} kinds of sale.` }
    : { ok: false, sentence: `The mapping wasn't saved (${r.status}).` };
}

module.exports = { keep, putBack, choose, seedQbo, SANDBOX };
