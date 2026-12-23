// scripts/ops/stagingWalkNeeds.js · WHAT THE STAGING WALK NEEDS IN ITS OWN ORG, PUT BACK BY THE SEED.
//
// The walk (scripts/ci/staging-walk.js) opens Join on a framed membership page, which needs card payments, and Atlas's
// check (scripts/ci/atlas-consistency.js) asks about last month and about a page with no goal. All three were made by hand
// once, so the rebuild of 23 Dec 2026 lost them and turned the walk red on two good merges.
//   keepStripe / connectStripe   the org's Stripe TEST account: the id it had, or the one Stripe lists under NAME
//   lastMonthGift                one gift dated in last month, when there is none
//   noGoalPage                   the page "Winter Drive", with no goal
// staging-seed.js runs these on a rebuild, and `--walk-needs-only` runs them alone. Each is safe to repeat. A module, not a
// command: it writes only through the query and the API it is handed. No key and no sign-in link is ever printed.
"use strict";

const NAME = "Staging walk (made-up people)", PAGE = "Winter Drive";
const ready = a => !!a && a.charges_enabled === true && a.details_submitted === true;

async function keepStripe(q, org) {
  const [o] = await q(`SELECT stripe_account_id AS id FROM orgs WHERE id = $1`, [org]);
  return (o && o.id) || null;
}

// The account to link: the one kept, while Stripe still takes cards on it; else the newest ready one with the walk org's name.
async function findAccount(stripe, kept) {
  if (kept) { const a = await stripe.accounts.retrieve(kept).catch(() => null); if (ready(a)) return a.id; }
  for await (const a of stripe.accounts.list({ limit: 100 })) if (ready(a) && a.business_profile && a.business_profile.name === NAME) return a.id;
  return null;
}

async function connectStripe({ q, org, kept, key = process.env.STRIPE_SECRET_KEY || "", stripe = null }) {
  if (!/^(sk|rk)_test_/.test(key)) return { ok: false, sentence: "STRIPE_SECRET_KEY isn't a Stripe test key here, so card payments were left alone." };
  const id = await findAccount(stripe || new (require("stripe"))(key), kept);
  if (!id) return { ok: false, sentence: `Stripe has no finished test account named "${NAME}". A person connects one: Settings → Connections → Stripe, as the walk account.` };
  await q(`UPDATE orgs SET stripe_account_id = $2, stripe_connected = TRUE, stripe_connected_at = COALESCE(stripe_connected_at, NOW()) WHERE id = $1`, [org, id]);
  return { ok: true, id, sentence: "card payments are on, through its Stripe test account." };
}

// "2027-01" → "2026-12". The day is read the way Atlas's check reads it (atlas-consistency.js dates()).
const lastMonth = (now = new Date()) => require("../ci/atlas-consistency").dates(now).from.slice(0, 7);

async function lastMonthGift({ q, api, token, org, now }) {
  const month = lastMonth(now);
  if ((await q(`SELECT 1 FROM gifts WHERE org_id = $1 AND LEFT(date::text, 7) = $2 AND amount > 0 LIMIT 1`, [org, month])).length) return { ok: true, made: false, sentence: `it already has a gift in ${month}.` };
  const [d] = await q(`SELECT id FROM donors WHERE org_id = $1 AND deleted_at IS NULL AND erased_at IS NULL ORDER BY name LIMIT 1`, [org]);
  const g = d ? await api("POST", `/donors/${d.id}/gifts`, token, { amount: 150, date: `${month}-15`, type: "one-time", payment_method: "check" }) : { status: "nobody on file" };
  return g.status === 200 || g.status === 201 ? { ok: true, made: true, sentence: `a $150 gift is on file in ${month}.` } : { ok: false, sentence: `last month's gift was not recorded (${g.status}).` };
}

async function noGoalPage({ q, api, token, org }) {
  if ((await q(`SELECT 1 FROM giving_pages WHERE org_id = $1 AND title = $2 LIMIT 1`, [org, PAGE])).length) return { ok: true, made: false, sentence: `its page "${PAGE}" is there.` };
  const p = await api("POST", "/giving-pages", token, { title: PAGE });
  return p.status === 200 || p.status === 201 ? { ok: true, made: true, sentence: `its page "${PAGE}" is made, with no goal.` } : { ok: false, sentence: `the page "${PAGE}" was not made (${p.status}).` };
}

// All three, each said in one line. { ok, lines }
async function walkNeeds({ q, api, token, org, kept = null, now, stripe, key }) {
  const all = [await connectStripe({ q, org, kept, stripe, ...(key ? { key } : {}) }), await lastMonthGift({ q, api, token, org, now }), await noGoalPage({ q, api, token, org })];
  return { ok: all.every(x => x.ok), lines: all.map(x => x.sentence) };
}

module.exports = { NAME, PAGE, keepStripe, findAccount, connectStripe, lastMonth, lastMonthGift, noGoalPage, walkNeeds };
