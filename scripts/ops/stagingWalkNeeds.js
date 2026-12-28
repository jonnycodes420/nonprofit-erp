// scripts/ops/stagingWalkNeeds.js · WHAT THE STAGING WALK NEEDS IN ITS OWN ORG, PUT BACK BY THE SEED.
//
// The walk (scripts/ci/staging-walk.js) opens Join on a framed membership page, which needs card payments, and Atlas's
// check (scripts/ci/atlas-consistency.js) asks about last month and about a page with no goal. All three were made by hand
// once, so the rebuild of 23 Dec 2026 lost them and turned the walk red on two good merges.
//   keepStripe / connectStripe   the org's Stripe TEST account: the id it had, or the one Stripe lists under NAME
//   lastMonthGift                one gift dated in last month, when there is none
//   noGoalPage                   the page "Winter Drive", with no goal
//   openQuestions   FIX-110: two "Same gift?" questions from another tool, for the fleet to answer (its own function: CI's walk
//                   doesn't need them). Each is a gift typed in the walk org, sent again through the API with a new reference.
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

const OPEN = 2;
const open = (q, org) => q(`SELECT COUNT(*)::int AS n FROM gift_duplicate_questions WHERE org_id = $1 AND door = 'api' AND status = 'open'`, [org]).then(r => Number(r[0].n));
async function openQuestions({ q, api, token, org }) {
  let n = await open(q, org);
  if (n >= OPEN) return { ok: true, made: 0, sentence: `${n} "Same gift?" questions from another tool are open.` };
  // Gifts typed by a person that no question was ever about, so an answered one is not asked again.
  const typed = await q(`SELECT g.id, g.donor_id, g.amount, LEFT(g.date, 10) AS date FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = $1 AND d.deleted_at IS NULL AND d.erased_at IS NULL AND g.type = 'one-time' AND LOWER(g.payment_method) = 'check' AND g.amount > 0 AND g.external_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM gift_duplicate_questions x WHERE x.org_id = g.org_id AND x.existing_gift_id = g.id)
      ORDER BY g.date, g.id LIMIT 6`, [org]);
  const key = await api("POST", "/api-keys", token, { name: "Practice form", scopes: ["write:gifts"] });
  if (!key.body || !key.body.key) return { ok: false, sentence: `the key for its questions was not made (${key.status}).` };
  let made = 0, last = "nothing to ask about";
  for (const g of typed) {
    if (n + made >= OPEN) break;
    const r = await api("POST", "/api/v1/gifts", key.body.key, { personId: g.donor_id, amount: Number(g.amount), date: g.date, type: "check", idempotencyKey: `practice-${g.id}` });
    last = r.status;
    if (r.status === 202) made++;
    if (r.status === 201) break;   // added, not asked: something is wrong with the check, so stop
  }
  // The key has done its one job, and its value was never printed.
  if (key.body.id) await api("DELETE", `/api-keys/${key.body.id}`, token);
  n = await open(q, org);
  return n >= OPEN ? { ok: true, made, sentence: `${n} "Same gift?" questions from another tool are open.` } : { ok: false, made, sentence: `only ${n} "Same gift?" questions are open (last answer: ${last}).` };
}

module.exports = { openQuestions, NAME, PAGE, keepStripe, findAccount, connectStripe, lastMonth, lastMonthGift, noGoalPage, walkNeeds };
