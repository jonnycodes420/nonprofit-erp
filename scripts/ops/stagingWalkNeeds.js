// scripts/ops/stagingWalkNeeds.js · WHAT THE STAGING WALK NEEDS IN ITS OWN ORG, PUT BACK BY THE SEED.
//
// The walk (scripts/ci/staging-walk.js) opens Join on a framed membership page, which needs card payments, and Atlas's
// check (scripts/ci/atlas-consistency.js) asks about last month and about a page with no goal. All three were made by hand
// once, so the rebuild of 23 Dec 2026 lost them and turned the walk red on two good merges.
//   keepStripe / connectStripe   the org's Stripe TEST account: the id it had, or the one Stripe lists under NAME
//   lastMonthGift                one gift dated in last month, when there is none
//   oldTestCharges               on a full rebuild only: the account's last three days of test charges, whose gifts the rebuild
//                                wiped, are marked "Not a gift", so /status and Finance don't call them missing (FIX-176)
//   noGoalPage                   the page "Winter Drive", with no goal
//   openQuestions   FIX-110: two "Same gift?" questions from another tool, for the fleet to answer (its own function: CI's walk
//                   doesn't need them). Each is a gift typed in the walk org, sent again through the API with a new reference.
//   practiceCampaign   FIX-171: one campaign, scheduled for 2099, for staff and the fleet to open. The walk itself asks for it
//                      after every merge, so it is there again whatever a tester did to it.
// staging-seed.js runs these on a rebuild, and `--walk-needs-only` runs them alone. Each is safe to repeat. A module, not a
// command: it writes only through the query and the API it is handed. No key and no sign-in link is ever printed.
"use strict";
const { refusal, said, guarded } = require("./stagingWalkPeople");
const { newId } = require("../../server/shared/newId");
const { orgDayOf } = require("../../shared/numbers/orgTime");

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

async function connectStripe({ q, org, kept, key = process.env.STRIPE_SECRET_KEY || "", stripe = null, rebuilt = false }) {
  if (!/^(sk|rk)_test_/.test(key)) return { ok: false, sentence: "STRIPE_SECRET_KEY isn't a Stripe test key here, so card payments were left alone." };
  const client = stripe || new (require("stripe"))(key);
  const id = await findAccount(client, kept);
  if (!id) return { ok: false, sentence: `Stripe has no finished test account named "${NAME}". A person connects one: Settings → Connections → Stripe, as the walk account.` };
  await q(`UPDATE orgs SET stripe_account_id = $2, stripe_connected = TRUE, stripe_connected_at = COALESCE(stripe_connected_at, NOW()) WHERE id = $1`, [org, id]);
  // The walk itself doesn't need this one, so a failure is said and the rebuild goes on.
  const old = !rebuilt ? "" : await oldTestCharges({ q, org, id, stripe: client }).then(n => ` ${n} test ${n === 1 ? "charge" : "charges"} from before the rebuild marked as not a gift.`,
    e => ` Its test charges from before the rebuild were not marked (${e.message}), so /status may call them missing for up to three days.`);
  return { ok: true, id, sentence: `card payments are on, through its Stripe test account.${old}` };
}

// FIX-176 item 4. A rebuild keeps the Stripe test account and wipes the gifts its charges were, so the hourly check
// (server/boot/helpers-6.js, 72 hours back) called them lost. Each succeeded one with no gift is answered as a person
// answers it in Finance. Only after a rebuild: at any other time a charge with no gift is a real finding.
const SEED = { id: "system:staging-seed", name: "Steward (staging rebuild)" };
async function oldTestCharges({ q, org, id, stripe, now = Date.now() }) {
  const [o] = await q(`SELECT timezone FROM orgs WHERE id = $1`, [org]);
  let n = 0;
  for await (const ch of stripe.charges.list({ limit: 100, created: { gte: Math.floor(now / 1000) - 72 * 3600 } }, { stripeAccount: id })) {
    const cents = (ch.amount || 0) - (ch.amount_refunded || 0);
    if (ch.status !== "succeeded" || !ch.payment_intent || cents <= 0) continue;
    if ((await q(`SELECT 1 FROM gifts WHERE org_id = $1 AND stripe_payment_id = $2 LIMIT 1`, [org, ch.payment_intent])).length) continue;
    n += (await q(`INSERT INTO stripe_unrecorded (id, org_id, payment_intent, charge_id, cents, charged_on, status, answered_at, answered_by, answered_by_name, created_by, created_by_name)
        VALUES ($1,$2,$3,$4,$5,$6,'not_a_gift',NOW(),$7,$8,$7,$8)
        ON CONFLICT (org_id, payment_intent) DO UPDATE SET status = 'not_a_gift', answered_at = NOW(), answered_by = EXCLUDED.answered_by, answered_by_name = EXCLUDED.answered_by_name, payer_name = NULL, payer_email = NULL
          WHERE stripe_unrecorded.status = 'open' RETURNING id`,
      [newId("sun"), org, ch.payment_intent, ch.id, cents, orgDayOf(new Date(ch.created * 1000).toISOString(), o || {}), SEED.id, SEED.name])).length;
  }
  return n;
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
async function walkNeeds({ q, api, token, org, kept = null, now, stripe, key, rebuilt = false }) {
  const all = [await connectStripe({ q, org, kept, stripe, rebuilt, ...(key ? { key } : {}) }), await lastMonthGift({ q, api, token, org, now }), await noGoalPage({ q, api, token, org })];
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

// FIX-171 item 3. One campaign that is always scheduled and can never go. What keeps it from going, each enough alone: its
// time is in 2099 and the sender takes only what is due; the walk organization's donor mail is off; so are its campaign
// emails; and staging reaches no real inbox. So this never switches either on, never presses Send, and never touches a
// campaign with another name. An admin's own save schedules it, so it carries an admin's yes (FIX-135).
const PRACTICE = { name: "Practice campaign, never sent", type: "newsletter", subject: "News from the Pine Loop",
  body: "<p>The Pine Loop is open again, and the new benches are in.</p>", segment: { mode: "all" }, scheduledAt: "2099-01-06T10:00", status: "scheduled", emailBlocks: null };
const wallClock = (at, timeZone) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
  .formatToParts(new Date(at)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const parsed = v => { try { return typeof v === "string" ? JSON.parse(v) : v; } catch { return null; } };
// The whole time, on the organization's own clock, and the words and the people too.
const asLeft = (c, tz) => c.status === "scheduled" && !!c.scheduled_at && wallClock(c.scheduled_at, tz) === PRACTICE.scheduledAt
  && c.subject === PRACTICE.subject && c.body === PRACTICE.body && !c.email_blocks && JSON.stringify(parsed(c.segment)) === JSON.stringify(PRACTICE.segment);

const practiceCampaign = guarded(async ({ api, token }) => {
  const no = await refusal({ api, token });
  if (no) return { ok: false, why: no };
  const me = await api("GET", "/me", token), tz = (me.body && me.body.org && me.body.org.timezone) || "America/New_York";
  const list = await api("GET", "/campaigns", token);
  if (list.status !== 200 || !Array.isArray(list.body)) return { ok: false, why: `the campaigns couldn't be read (${said(list)})` };
  // Oldest first, so two walks at the same moment keep the same one.
  const open = list.body.filter(c => c.name === PRACTICE.name && ["draft", "scheduled", "awaiting_approval"].includes(c.status))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || String(a.id).localeCompare(String(b.id)));
  const there = open.find(c => asLeft(c, tz)), keep = there || open[0];
  // One and no more: a second one could be scheduled for any day. Exactly this name, and never one that has gone.
  for (const c of open) if (c !== keep) {
    const gone = await api("DELETE", `/campaigns/${encodeURIComponent(c.id)}`, token);
    if (gone.status !== 200 && gone.status !== 404) return { ok: false, why: `a second "${PRACTICE.name}" couldn't be deleted (${said(gone)})` };
  }
  if (there) return { ok: true, made: open.length > 1, id: there.id, sentence: `"${PRACTICE.name}" is scheduled for 2099.` };
  let r = open.length ? await api("PUT", `/campaigns/${encodeURIComponent(open[0].id)}`, token, PRACTICE) : await api("POST", "/campaigns", token, PRACTICE);
  const id = r.body && r.body.id;
  // An admin's save schedules one that waits for approval (FIX-134). One that still waits is approved.
  if (r.status === 200 && r.body && r.body.status === "awaiting_approval") {
    const a = await api("POST", `/campaigns/${encodeURIComponent(id)}/approve`, token);
    if (a.status !== 200) return { ok: false, why: `"${PRACTICE.name}" couldn't be approved (${said(a)})` };
    r = await api("GET", `/campaigns/${encodeURIComponent(id)}`, token);
  }
  if (r.status !== 200 && r.status !== 201) return { ok: false, why: `"${PRACTICE.name}" couldn't be ${open.length ? "put back" : "made"} (${said(r)})` };
  if (!asLeft(r.body, tz)) return { ok: false, why: `"${PRACTICE.name}" was saved and isn't scheduled for 2099 (it is ${r.body.status})` };
  return { ok: true, made: true, id, sentence: `"${PRACTICE.name}" is ${open.length ? "put back" : "made"}, scheduled for 2099.` };
});

module.exports = { PRACTICE, practiceCampaign, openQuestions, NAME, PAGE, keepStripe, findAccount, connectStripe, oldTestCharges, lastMonth, lastMonthGift, noGoalPage, walkNeeds };
