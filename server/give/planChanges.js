// server/give/planChanges.js · FIX-199. A MONTHLY GIFT IS STOPPED, PAUSED, STARTED AGAIN OR GIVEN A NEW AMOUNT IN ONE PLACE, ONE AT A TIME.
//
// Four doors change a plan: the donor's portal, staff on Recurring giving, a proposal the donor confirms, and automatic
// renewal on Your page. Each used to ask Stripe and write Steward's row by itself, so a donor's stop could be undone by
// staff pressing Resume in the same second, and a refusal by Stripe could still read "Saved". They all call change() now.
//
//   1. One change at a time: `portal-sub:<plan id>`, on the lock keeper's own connection. Stripe is waited for with no
//      connection of the pool in hand, so twenty at once leave the pool to everybody else.
//   2. The plan is read again inside the lock and held against what the person saw. Different: refused, nothing changed.
//      A donor's own stop is never refused for that.
//   3. Already as asked: "saved", with no second line, loss, task or email.
//   4. What is asked is kept on the plan (pending_change), then Stripe is asked, with one key for the press.
//   5. The row, its history, the timeline and the log are saved in one transaction, only by the one whose key is still there.
//
// Stripe didn't answer: the plan is read back. It shows the change: it is saved. It doesn't: it is not, and that is said.
// It can't be read, or Stripe may still be doing it (a wait that ran out, a 409, a 5xx): nobody is told either way, and
// settleDue() finishes it later, email included. Until SETTLE_AFTER_MS another press may finish it and never lets it go.
// A page never settles one when it opens: a GET changes nothing.
//
// STOP ends the plan in Stripe now, with nothing billed for the days between, and its unpaid invoice is voided. PAUSE voids
// the unpaid invoice first: a pause leaves those being tried. An invoice that couldn't be put away is tried again by settleDue().
"use strict";
const { query, run, withTransaction, queryTx, runTx } = require("../../db");
const LOCK = require("../shared/lockKeeper");
const PL = require("../donors/planLines");
const { storedCentsOr0 } = require("../money/cents");
const { periodEndOf } = require("../billing/stripeDates");
const { lineMoney, intervalWords } = require("../donors/timelineLine");
const { orgDayOf } = require("../../shared/numbers/orgTime");
const { newId } = require("../shared/newId");

const WAIT_MS = 20000, SETTLE_AFTER_MS = 120000, QUICK_MS = 5000;
const LIMITS = { askMs: 15000, readMs: 10000, cardMs: 10000 };   // how long a change waits for Stripe's answer; a question that changes nothing; and a new card, for all it asks together. The longest it can hold the plan (askNow) is 16 seconds, less than WAIT_MS, so a donor's Stop is never turned away by it
const PAY_MS = 4000;   // a payment isn't asked for with less than this left
const RUNNING = ["active", "recovered"], LATE = ["past_due", "recovering"], ENDED = ["canceled", "incomplete_expired"];
const SYSTEM = { id: "system:plan-changes", name: "Steward", kind: "system" };
const MEMBERSHIP_PRICE = "This gift renews a membership, so its amount is the membership's price.";
const STOPPED_CARD = "This gift has stopped, so there is no card to change.";

let stripe = null, tools = {};
function mount(t) { stripe = t.stripe; tools = t; }
// What a door says to the donor once its change is saved, from any process: door(name, async ({ orgId, donorId, plan, data }) => …).
const doors = {};
const door = (name, told) => { doors[name] = told; };

const centsOf = r => storedCentsOr0(r.amount);
const sum = cents => lineMoney(cents / 100);
const each = (cents, interval) => `${sum(cents)} ${intervalWords(interval)}`;
const group = s => (RUNNING.includes(s) ? "running" : LATE.includes(s) ? "late" : s);
const secondsOf = d => (d ? Math.floor(new Date(d).getTime() / 1000) : null);
const yearly = i => (i === "year" ? "year" : "month");
const load = async (orgId, id) => (await query("SELECT * FROM recurring_subscriptions WHERE id = ? AND org_id = ?", [id, orgId]))[0] || null;
// The plan as the page that was pressed showed it, when it says; else as it was read just now.
const seenIn = (body, row) => { const s = body && body.seen; return s && typeof s.status === "string" && Number.isFinite(s.amount) ? { status: s.status, amount: s.amount } : row; };
const asking = r => !!r.pending_change && r.pending_change.action !== "clean";   // "clean" is an invoice still to be put away: it holds nobody up
// Paused in Stripe: collection is paused (the status stays as it was), or the plan itself is, which is Stripe's newer way.
const pausedThere = s => !!s.pause_collection || s.status === "paused";
// Set to end when the days already paid for are over. Stripe says it as a day (cancel_at) or, the older way, as a yes. A day
// further on is a gift still running.
const endsSoon = s => { const end = periodEndOf(s); return !!s.cancel_at_period_end || (!!s.cancel_at && (!end || s.cancel_at * 1000 <= Date.parse(end))); };
const missing = e => !!e && e.code === "resource_missing";
const noAnswer = e => !["StripeInvalidRequestError", "StripeCardError", "StripeAuthenticationError", "StripePermissionError", "StripeRateLimitError"].includes(e && e.type);
// Stripe may still do it: the wait ran out, the same key is still in use, or it broke half way. A line that dropped at once isn't that.
const mayStill = (e, tookMs) => e.statusCode === 409 || e.statusCode >= 500 || e.type === "StripeIdempotencyError"
  || (noAnswer(e) && (tookMs > QUICK_MS || (e.detail && e.detail.code === "ETIMEDOUT") || /timeout being reached/.test(e.message || "")));

// ── Stripe ──
// An answer that starts and stops half way is never given up on by Stripe's own client, and the plan would stay locked until a
// restart (FIX-239). So every question asked under the lock goes through here: `ms` is after all of the client's own tries.
// It counts as a wait that ran out: Stripe may have done it.
function inTime(what, ms, answer) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(`Stripe's answer never finished: ${what}`), { detail: { code: "ETIMEDOUT" } })), ms); });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}
// Asked once, and once more by Stripe's client with the same key.
const twice = (what, acct, timeout, f, key) => inTime(what, 2 * timeout + 1000, f({ stripeAccount: acct, timeout, maxNetworkRetries: 1, ...(key ? { idempotencyKey: key } : {}) }));
const read = (sub, acct, client = stripe) => twice("how a plan is", acct, LIMITS.readMs, o => client.subscriptions.retrieve(sub, {}, o));
const unpaid = async (sub, acct, status) => (await twice("its invoices", acct, LIMITS.readMs, o => stripe.invoices.list({ subscription: sub, status, limit: 100 }, o))).data;
const priceOf = s => { const i = s && s.items && s.items.data && s.items.data[0]; return i ? { item: i.id, price: i.price || {}, rec: (i.price && i.price.recurring) || {} } : null; };

const ask = (p, row, acct) => twice(`to ${p.action} a plan`, acct, LIMITS.askMs, opts => {
  const id = row.stripe_subscription_id;
  if (p.action === "stop") return stripe.subscriptions.cancel(id, { prorate: false, invoice_now: false }, opts);
  if (p.action === "pause") return stripe.subscriptions.update(id, { pause_collection: { behavior: "void", ...(p.resumesAt ? { resumes_at: p.resumesAt } : {}) } }, opts);
  if (p.action === "resume") return stripe.subscriptions.update(id, { pause_collection: "" }, opts);
  return stripe.subscriptions.update(id, { items: [{ id: p.item, price_data: { currency: p.currency, product: p.product,
    recurring: { interval: p.interval, interval_count: p.count }, unit_amount: p.cents } }], proration_behavior: "none" }, opts);
}, p.key);
// Does the plan, as Stripe has it, already look like what was asked?
function shows(p, s) {
  if (p.action === "stop") return ENDED.includes(s.status);
  if (ENDED.includes(s.status)) return false;
  if (p.action === "pause") return !!s.pause_collection && (s.pause_collection.resumes_at || null) === (p.resumesAt || null);
  if (p.action === "resume") return !s.pause_collection;
  const at = priceOf(s);
  return !!at && at.price.unit_amount === p.cents && (at.rec.interval || p.interval) === p.interval && (at.rec.interval_count || 1) === p.count;
}
// Voids what is still being tried. True when nothing is left; the ids it voided go in `voided`.
async function voidOpen(key, sub, acct, voided = []) {
  for (const inv of await unpaid(sub, acct, "open")) {
    try { await twice("to void an invoice", acct, LIMITS.askMs, o => stripe.invoices.voidInvoice(inv.id, {}, o), `${key}:${inv.id}`); }
    catch (e) {   // no answer, or it was paid or voided a moment ago: read it before calling it still open
      const now = await twice("how an invoice is", acct, LIMITS.readMs, o => stripe.invoices.retrieve(inv.id, {}, o)).catch(() => null);
      if (!now || now.status === "open") throw e;
    }
    voided.push(inv.id);
  }
}
// After a stop or a pause: no invoice made before it is collected. An open one is voided and a draft is left unsent.
async function putAway(key, sub, acct) {
  try {
    await voidOpen(key, sub, acct);
    for (const inv of await unpaid(sub, acct, "draft")) if (inv.auto_advance !== false)
      await twice("to hold a draft", acct, LIMITS.askMs, o => stripe.invoices.update(inv.id, { auto_advance: false }, o), `${key}:hold:${inv.id}`);
    return true;
  } catch (e) { console.error(`[plan] ${sub}: an unpaid invoice is still to be put away:`, e.message); return false; }
}

// ── What is said ──
const no = (why, status, error, message) => ({ ok: false, why, status, error, message });
const NOTHING = "Nothing you pressed was saved.";
const waits = () => no("wait", 503, "not_known_yet", "We can't tell yet if that was saved. The payment company didn't answer. There is no need to press again. Open this page again in a few minutes and it will say.");
const unsaved = row => no("unsaved", 502, "not_saved", `That was not saved. The gift is as it was, ${each(centsOf(row), row.interval)}. Try again in a few minutes.`);
const NOW = { running: "It is now running.", late: "Its last payment didn't go through.", paused: "It is now paused.", canceled: "It is now stopped." };
const LOGGED = { running: /^(resumed|recovered)$/, paused: /^paused$/, canceled: /^canceled/, amount: /^amount/ };
// Somebody changed it first. Staff hear who and what; a donor sees their own page as it is now.
async function changedFirst(orgId, row, seen, actor) {
  const what = group(row.status) !== group(seen.status) ? group(row.status) : "amount";
  if (actor.kind !== "staff") return no("changed", 409, "changed", `${NOTHING} Your gift changed while this page was open. Here is how it is now.`);
  const [last] = await query("SELECT kind, actor, actor_name FROM recurring_change_log WHERE org_id = ? AND subscription_id = ? ORDER BY created_at DESC, id DESC LIMIT 1", [orgId, row.id]);
  const known = last && LOGGED[what] && LOGGED[what].test(last.kind) ? last : null;
  const name = known && known.actor === "donor" ? ((await PL.who(orgId, row.donor_id)) || {}).name : known && known.actor === "staff" ? known.actor_name : null;
  return no("changed", 409, "changed", `${name ? `${name} just changed this gift.` : "This gift just changed."} ${what === "amount" ? `It is now ${each(centsOf(row), row.interval)}.` : NOW[what] || ""} ${NOTHING}`);
}

// ── Saving ──
// Sentences the database runs, whole and fixed. Each needs the status and amount that were read a line above it.
const HELD = "WHERE id = ? AND org_id = ? AND status = ? AND amount IS NOT DISTINCT FROM ? RETURNING *";
const SAVE = {
  stop: `UPDATE recurring_subscriptions SET status = 'canceled', canceled_at = COALESCE(?::timestamptz, NOW()), next_dunning_at = NULL, pending_change = NULL, updated_at = NOW() ${HELD}`,
  pause: `UPDATE recurring_subscriptions SET status = 'paused', paused_at = NOW(), resume_at = to_timestamp(?::float8), next_dunning_at = NULL, pending_change = NULL, updated_at = NOW() ${HELD}`,
  resume: `UPDATE recurring_subscriptions SET status = 'active', paused_at = NULL, resume_at = NULL, pending_change = NULL, updated_at = NOW() ${HELD}`,
  amount: `UPDATE recurring_subscriptions SET cover_fee_amount = CASE WHEN amount IS DISTINCT FROM ?::numeric THEN 0 ELSE cover_fee_amount END, amount = ?, interval = ?, pending_change = NULL, updated_at = NOW() ${HELD}`,
};
const LET_GO = "UPDATE recurring_subscriptions SET pending_change = ?::jsonb, updated_at = NOW() WHERE id = ? AND org_id = ?";
const LET_GO_PAID = "UPDATE recurring_subscriptions SET pending_change = NULL, status = 'active', next_dunning_at = NULL, updated_at = NOW() WHERE id = ? AND org_id = ?";
const PUT_BACK = "UPDATE recurring_subscriptions SET pending_change = ?::jsonb WHERE id = ? AND org_id = ?";
// The unpaid invoice an earlier pause left (p.left), once this press is over: it waits again as long as the plan is paused.
const leftOf = (p, status) => (p.left && ["paused", "canceled"].includes(status) ? JSON.stringify(p.left) : null);
const history = (c, orgId, row, kind, { from = null, to = null, interval, actor }) => runTx(c,
  "INSERT INTO recurring_change_log (id, org_id, subscription_id, donor_id, kind, old_amount, new_amount, sub_interval, actor, actor_name) VALUES (?,?,?,?,?,?,?,?,?,?)",
  [newId("rcl"), orgId, row.id, row.donor_id, kind, from == null ? null : from / 100, to == null ? null : to / 100, interval, actor.kind, actor.kind === "staff" ? actor.name : null]);

async function finish(orgId, id, key) {
  const saved = await withTransaction(async c => {
    const [row] = await queryTx(c, "SELECT * FROM recurring_subscriptions WHERE id = ? AND org_id = ? FOR UPDATE", [id, orgId]);
    const p = row && row.pending_change;
    if (!p || p.key !== key || row.status === "canceled") return null;
    const was = centsOf(row), held = [id, orgId, row.status, row.amount];
    const [now] = await queryTx(c, SAVE[p.action], [...(p.action === "stop" ? [p.at] : p.action === "pause" ? [p.resumesAt || null] : p.action === "amount" ? [p.cents / 100, p.cents / 100, p.interval] : []), ...held]);
    if (!now) return null;
    if (leftOf(p, now.status)) await runTx(c, PUT_BACK, [leftOf(p, now.status), id, orgId]);   // a stop or a pause puts it away itself, just after
    const kept = { interval: now.interval, actor: p.by };
    if (p.action === "stop") await history(c, orgId, now, "canceled_voluntary", { from: was, ...kept });
    if (p.action === "pause") await history(c, orgId, now, "paused", { from: was, ...kept });
    if (p.action === "resume") await history(c, orgId, now, "resumed", { to: was, ...kept });
    if (p.action === "amount" && p.cents !== was) await history(c, orgId, now, p.cents > was ? "amount_up" : "amount_down", { from: was, to: p.cents, ...kept });
    if (p.action === "stop") await PL.term().unhook(c, orgId, id);
    if (p.proposalId) await runTx(c, "UPDATE recurring_proposals SET status = 'completed', completed_at = NOW(), updated_at = NOW() WHERE id = ? AND org_id = ?", [p.proposalId, orgId]);
    if (p.closes) await runTx(c, "UPDATE recurring_proposals SET status = 'canceled', updated_at = NOW() WHERE subscription_id = ? AND org_id = ? AND status = 'pending'", [id, orgId]);
    await PL.record(c, { orgId, donorId: now.donor_id, status: p.action === "stop" ? "canceled" : null, line: { note: p.note, by: p.lineBy || p.by, meta: p.meta } });
    if (p.log) await runTx(c, "INSERT INTO portal_audit_log (id, org_id, donor_id, email, action, ip, meta) VALUES (?,?,?,?,?,?,?)",   // the portal's own log, when the donor did it there
      [newId("pal"), orgId, now.donor_id, p.log.email || null, p.log.action, p.log.ip || null, JSON.stringify(p.log.meta || {})]);
    return { p, plan: now };
  });
  if (saved && saved.p.action === "stop") await require("../donors/planHistory").ended(orgId, id);   // FIX-87: its welcome task goes with it
  return saved;
}
const clean = (orgId, id, key, tries) => run(`UPDATE recurring_subscriptions SET pending_change = ?::jsonb WHERE id = ? AND org_id = ? AND status IN ('canceled','paused')
    AND (pending_change IS NULL OR pending_change->>'action' = 'clean')`, [tries == null ? null : JSON.stringify({ action: "clean", key, tries, at: new Date().toISOString() }), id, orgId]);
// Stripe has done it: save it, put its unpaid invoice away, and say so once.
async function done(orgId, id, key, sub, acct) {
  const saved = await finish(orgId, id, key);
  if (saved && ["stop", "pause"].includes(saved.p.action) && !(await putAway(key, sub, acct))) await clean(orgId, id, key, 1);
  return saved;
}
// It wasn't done: the plan is as it was. A late one whose unpaid invoice went before its pause was refused isn't late any more.
// Judged by the plan as it is now: a late-card email may have been saved while Stripe was being asked.
async function letGo(orgId, row, p) {
  const paidUp = await withTransaction(async c => {
    const [now] = await queryTx(c, "SELECT donor_id, status FROM recurring_subscriptions WHERE id = ? AND org_id = ? AND pending_change->>'key' = ? FOR UPDATE", [row.id, orgId, p.key]);
    if (!now) return false;
    if (!((p.voided || []).length && LATE.includes(now.status))) { await runTx(c, LET_GO, [leftOf(p, now.status), row.id, orgId]); return false; }
    await runTx(c, LET_GO_PAID, [row.id, orgId]);
    await PL.record(c, { orgId, donorId: now.donor_id, status: "active" });
    return true;
  });
  if (paidUp) await require("../core/cardFailed").letGo(orgId, row.id);
  const out = unsaved(row);
  if (paidUp) out.message = `The pause was not saved. The ${sum(centsOf(row))} that didn't go through won't be tried again, and the next gift will be charged on its usual day.`;
  return out;
}
// Reads the plan back. Done: saved. Not done: let go. No answer, or `young` and not done yet: it waits, and `null` says so.
async function settle(orgId, row, acct, young = false) {
  const p = row.pending_change;
  if (p.action === "clean") {   // each try has a key of its own: Stripe answers a used one with the old refusal
    if (["canceled", "paused"].includes(row.status) && !(await putAway(`${p.key}:${p.tries || 0}`, row.stripe_subscription_id, acct))) await clean(orgId, row.id, p.key, (p.tries || 0) + 1);
    else await run("UPDATE recurring_subscriptions SET pending_change = NULL WHERE id = ? AND org_id = ? AND pending_change->>'key' = ?", [row.id, orgId, p.key]);
    return {};
  }
  let s; try { s = await read(row.stripe_subscription_id, acct); } catch (e) { if (!missing(e)) return null; s = {}; }
  if (shows(p, s)) return { saved: await done(orgId, row.id, p.key, row.stripe_subscription_id, acct) };
  return young ? null : { refused: await letGo(orgId, row, p) };
}
async function tell(orgId, saved, extra = {}) {
  const { p, plan } = saved, told = doors[p.door];
  if (!told) return null;
  try { return await told({ orgId, donorId: plan.donor_id, action: p.action, key: p.key, plan, was: { cents: p.was, interval: p.wasInterval }, data: p.data || {}, ...extra }); }
  catch (e) { console.error("[plan] the email about a change:", e.message); return false; }
}

// ── The one way in ──
//   plan    { id, orgId }
//   want    { action: "stop" | "pause" | "resume" | "amount", door, seen: { status, amount, interval }, from: [states], cannot: { error, message },
//             cents, interval (a new one only), resumeAt, note(row, data) -> the timeline's words, lineBy, meta, log, data, proposalId,
//             mine: the plan must be this person's, now; closes: true, an open proposal about this plan is closed with it;
//             check(row, acct, data) -> null, or a refusal: a last look, inside the lock. It may correct a day in `data` }
//   `seen` may also carry resume_at, the restart day the page showed (null: none).
//   actor   { kind: "donor" | "staff", id, name }
// -> { ok: true, already, plan, told, firstOn, waiting } | { ok: false, why, status, error, message }
async function change(plan, want, actor) {
  const { id, orgId } = plan;
  const letGoOfLock = await LOCK.take(`portal-sub:${id}`, { waitMs: WAIT_MS });
  if (!letGoOfLock) return no("busy", 409, "busy_changing", `This gift is being changed right now. ${NOTHING}`);
  const mail = [];
  let out;
  try { out = await inside(orgId, id, want, actor, mail); } finally { letGoOfLock(); }
  for (const m of mail) { const told = await tell(orgId, m, { firstOn: out.firstOn || null }); if (m === out.saved) out.told = told; }
  return out;
}

async function inside(orgId, id, want, actor, mail, tries = 3) {
  let row = await load(orgId, id);
  if (!row || (want.mine && row.donor_id !== want.mine)) return no("gone", 404, "not_found", "That gift is no longer on file.");
  const org = await PL.stripeOrg(orgId), acct = org && org.stripe_account_id, sub = row.stripe_subscription_id, { action } = want;
  if (!stripe || !acct) return no("off", 503, "stripe_unavailable", "Payments aren't connected right now, so nothing was saved.");
  if (row.pending_change) {   // the last press never heard its answer, or left an invoice: that is settled first
    const s = await settle(orgId, row, acct, Date.now() - Date.parse(row.pending_change.at) < SETTLE_AFTER_MS);
    if (!s) return waits();
    if (s.saved) mail.push(s.saved);
    row = await load(orgId, id);
  }
  const left = row.pending_change;   // an invoice that still can't be put away. It holds nobody up, and it isn't forgotten
  const interval = action === "amount" ? yearly(want.interval || row.interval) : row.interval;
  const until = want.resumeAt ? Math.floor(want.resumeAt.getTime() / 1000) : null;
  const sameDay = until === secondsOf(row.resume_at);
  if (action === "stop" ? row.status === "canceled" : action === "pause" ? row.status === "paused" && sameDay
    : action === "resume" ? RUNNING.includes(row.status) : row.status !== "canceled" && centsOf(row) === want.cents && interval === yearly(row.interval)) {
    if (want.proposalId) await run("UPDATE recurring_proposals SET status = 'completed', completed_at = NOW(), updated_at = NOW() WHERE id = ? AND org_id = ? AND status = 'pending'", [want.proposalId, orgId]);
    return { ok: true, already: true, plan: row, told: null };
  }
  const seen = want.seen || row, stops = action === "stop";
  const moved = group(seen.status) !== group(row.status) && !(stops && group(seen.status) !== "paused" && LATE.concat(RUNNING).includes(row.status));
  const other = centsOf(seen) !== centsOf(row) || (seen.interval && yearly(seen.interval) !== yearly(row.interval))
    || ("resume_at" in seen && secondsOf(seen.resume_at) !== secondsOf(row.resume_at));
  if ((moved || other) && !(stops && actor.kind === "donor")) return changedFirst(orgId, row, seen, actor);
  if (!want.from.includes(row.status)) return no("cannot", 409, want.cannot.error, want.cannot.message);
  if (action === "amount" && (row.membership_level_id || await PL.term().named(orgId, id)))
    return no("cannot", 409, "membership_plan", MEMBERSHIP_PRICE);
  const last = want.check ? await want.check(row, acct, want.data) : null;
  if (last) return last;

  const p = { key: newId("chg"), action, door: want.door, at: new Date().toISOString(), by: actor, was: centsOf(row), wasInterval: row.interval, note: want.note(row, want.data),
    lineBy: want.lineBy || null, meta: want.meta || null, log: want.log || null, data: want.data || null, proposalId: want.proposalId || null, closes: !!want.closes };
  if (left) p.left = { action: "clean", key: left.key, tries: left.tries || 1, at: left.at };
  if (action === "pause") p.resumesAt = until;
  if (action === "amount") {
    try {   // subscription updates take price_data with a product Stripe already has (BUILD-57 §2a)
      const at = priceOf(await read(sub, acct));
      if (!at) return no("cannot", 409, want.cannot.error, want.cannot.message);
      const same = interval === yearly(at.rec.interval || row.interval);
      Object.assign(p, { cents: want.cents, interval: same ? at.rec.interval || interval : interval, count: same ? at.rec.interval_count || 1 : 1, item: at.item, currency: at.price.currency || "usd",
        product: await inTime("for the product of a gift", 2 * LIMITS.readMs + 1000, tools.ensureRecurringGiftProduct(acct, await tools.donorFacingOrgName(orgId, org.name))) });
    } catch (e) { console.error(`[plan] ${id}: nothing asked yet:`, e.message); return unsaved(row); }
  }
  const [held] = await query(`UPDATE recurring_subscriptions SET pending_change = ?::jsonb WHERE id = ? AND org_id = ? AND status = ? AND amount IS NOT DISTINCT FROM ? AND donor_id = ?
      AND (pending_change IS NULL OR pending_change->>'action' = 'clean') RETURNING id`, [JSON.stringify(p), id, orgId, row.status, row.amount, row.donor_id]);
  // Something that takes no lock was saved since the read above (a late-card email went out, Stripe told of a failed card).
  // Nothing is asked yet, so what is there now is judged again by the same rules, against what the person saw.
  if (!held && tries > 1) return inside(orgId, id, { ...want, seen }, actor, mail, tries - 1);
  if (!held) return changedFirst(orgId, await load(orgId, id) || row, row, actor);

  let answer = null, why = null;
  if (action === "pause") {   // a pause leaves an unpaid invoice being tried, so it goes first
    const voided = [];
    try { await voidOpen(p.key, sub, acct, voided); }
    catch (e) {
      console.error(`[plan] ${id}: not paused, an invoice couldn't be voided:`, e.message);
      const out = await letGo(orgId, row, { ...p, voided: [] });
      return { ...out, status: 409, error: "invoice_open", message: LATE.includes(row.status) ? `The ${sum(p.was)} that didn't go through is still being tried, so this gift can't be paused yet. Try again in a few minutes.`
        : `Today's ${sum(p.was)} is already on its way, so this gift can't be paused now. Try again tomorrow.` };
    }
    if (voided.length) { p.voided = voided; p.at = new Date().toISOString(); await run("UPDATE recurring_subscriptions SET pending_change = ?::jsonb WHERE id = ? AND org_id = ? AND pending_change->>'key' = ?", [JSON.stringify(p), id, orgId, p.key]); }
  }
  const from = performance.now();
  try { answer = await ask(p, row, acct); } catch (e) { why = e; }
  const tookMs = performance.now() - from;
  if (why) {
    console.error(`[plan] ${id}: Stripe on ${action}: ${why.type || ""} ${why.message}`);
    let back = null, unread = null;
    for (let i = 0; i < (noAnswer(why) ? 2 : 1); i++) {
      if (i) await new Promise(r => setTimeout(r, 1000));   // it may still be at it
      try { back = await read(sub, acct); unread = null; if (shows(p, back)) break; } catch (e) { unread = e; }
    }
    if (back && shows(p, back)) answer = back;
    else if (mayStill(why, tookMs) || (unread && noAnswer(why) && !missing(unread))) return waits();
    else return letGo(orgId, row, p);
  }
  let saved;
  try { saved = await done(orgId, id, p.key, sub, acct); } catch (e) { console.error(`[plan] ${id}: Stripe did it and it isn't saved yet:`, e.message); return waits(); }
  if (!saved) return changedFirst(orgId, await load(orgId, id) || row, row, actor);
  mail.push(saved);
  const out = { ok: true, already: false, plan: saved.plan, saved };
  if (action === "amount" && row.status !== "paused") {
    const end = periodEndOf(answer);
    out.firstOn = end ? orgDayOf(end, org) : null;
    out.waiting = await unpaid(sub, acct, "draft").then(l => l.some(i => i.auto_advance !== false), () => false);   // today's is made already, at the old amount. One an old pause holds isn't today's
  }
  return out;
}

// ── What nobody finished ──
// A pause whose day has come, seen by Stripe's own message or by the job: running again, said once.
async function startedAgain(orgId, id, by) {
  const plan = await withTransaction(async c => {
    const [now] = await queryTx(c, "UPDATE recurring_subscriptions SET status = 'active', paused_at = NULL, resume_at = NULL, pending_change = NULL, updated_at = NOW() WHERE id = ? AND org_id = ? AND status = 'paused' RETURNING *", [id, orgId]);
    if (!now) return null;
    await history(c, orgId, now, "resumed", { to: centsOf(now), interval: now.interval, actor: SYSTEM });
    await PL.record(c, { orgId, donorId: now.donor_id, status: "active", line: { note: "Portal: paused recurring gift auto-resumed on schedule", by, meta: { portal_event: "recurring_autoresume" } } });
    return now;
  });
  return !!plan;
}

// Stripe says the plan has ended (its card never worked, or it was ended in Stripe). Once, and never over a stop that is
// already saved or still being answered: that one is its own loss. Late when it ended is a card that failed; else a choice.
async function endedInStripe(orgId, id, by) {
  const out = await withTransaction(async c => {
    const [row] = await queryTx(c, "SELECT * FROM recurring_subscriptions WHERE id = ? AND org_id = ? FOR UPDATE", [id, orgId]);
    if (!row || row.status === "canceled" || (asking(row) && row.pending_change.action === "stop")) return null;
    const [now] = await queryTx(c, SAVE.stop, [null, id, orgId, row.status, row.amount]);
    const kind = LATE.includes(row.status) ? "canceled_involuntary" : "canceled_voluntary";
    await history(c, orgId, now, kind, { from: centsOf(row), interval: row.interval, actor: by });
    await PL.term().unhook(c, orgId, id);
    await PL.record(c, { orgId, donorId: row.donor_id, status: "canceled" });
    return { plan: now, kind };
  });
  if (out) await require("../donors/planHistory").ended(orgId, id);
  return out;
}
// Did a person end this plan, and not a card that never worked? Asked when money still comes for it.
async function stoppedByChoice(orgId, id) {
  const [l] = await query("SELECT kind FROM recurring_change_log WHERE org_id = ? AND subscription_id = ? AND kind LIKE 'canceled%' ORDER BY created_at DESC, id DESC LIMIT 1", [orgId, id]);
  return !l || l.kind === "canceled_voluntary";
}
// Did a person change the amount at or after this moment? Then an older message of Stripe's doesn't put the old one back.
const amountSetSince = async (orgId, id, seconds) => (await query("SELECT 1 AS x FROM recurring_change_log WHERE org_id = ? AND subscription_id = ? AND kind LIKE 'amount%' AND actor <> 'system' AND created_at >= to_timestamp(?::float8) LIMIT 1", [orgId, id, seconds])).length > 0;
// Did a person pause or restart this plan since? Then an older invoice's failure can't be taken at its word.
const changedSince = async (orgId, id, seconds) => (await query("SELECT 1 AS x FROM recurring_change_log WHERE org_id = ? AND subscription_id = ? AND kind IN ('paused','resumed') AND created_at >= to_timestamp(?::float8) LIMIT 1", [orgId, id, seconds])).length > 0;

// Is a late-card email still due? Asked as each one goes: not when it was stopped, paused or paid since, or is being changed now.
const stillDue = async (orgId, id) => (await query("SELECT 1 AS x FROM recurring_subscriptions WHERE id = ? AND org_id = ? AND status IN ('past_due','recovering') AND next_dunning_at <= NOW() AND pending_change IS NULL", [id, orgId])).length > 0;

// The late-card emails are over and somebody should call (FIX-190). The last email leaves a time an hour on, and this takes it
// away at the end, so when Steward stops partway a later pass does it, sending nothing. Before that hour the last email may
// still be going out somewhere, so only the pass that sent it (`mine`) comes in. Rows from before this have no time, so nothing
// opens for them. FIX-199: not when it was stopped, paused or paid meanwhile, or is being changed now (then an hour later).
async function handOver(row, steps, { mine = false, say, open }) {
  const LATE_ROW = "id = ? AND org_id = ? AND status IN ('past_due','recovering') AND dunning_step = ? AND next_dunning_at IS NOT NULL", at = [row.id, row.org_id, steps];
  if (!(await run(`UPDATE recurring_subscriptions SET next_dunning_at = NOW() + INTERVAL '1 hour' WHERE ${LATE_ROW}${mine ? "" : " AND next_dunning_at <= NOW() AND pending_change IS NULL"}`, at)).changes) return;
  const [said] = await query("SELECT 1 AS x FROM payment_recovery_events WHERE org_id = ? AND subscription_id = ? AND type = 'dunning_exhausted' AND created_at >= ? LIMIT 1", [row.org_id, row.stripe_subscription_id, row.first_failed_at]);
  if (!said) await say("dunning_exhausted", { steps });
  await open();
  await run(`UPDATE recurring_subscriptions SET next_dunning_at = NULL WHERE ${LATE_ROW}`, at);
}
// How many late-card emails really went for this failure: not one the mail service never confirmed (FIX-190).
const lateEmailsSent = async (orgId, id) => Number((await query(`SELECT COUNT(*)::int AS n FROM payment_recovery_events e JOIN recurring_subscriptions s ON s.org_id = e.org_id AND s.stripe_subscription_id = e.subscription_id
   WHERE s.id = ? AND s.org_id = ? AND e.type = 'dunning_sent' AND e.created_at >= s.first_failed_at`, [id, orgId]))[0].n);

// The job, every two minutes. A change that has waited, an invoice still to be put away, and a pause whose day has come.
async function settleDue({ orgId = null, olderThanMs = SETTLE_AFTER_MS } = {}) {
  if (!stripe) return { orgs: [] };
  const orgs = new Set(), only = orgId ? " AND org_id = ?" : "", at = orgId ? [orgId] : [];
  const due = await query(`SELECT id, org_id FROM recurring_subscriptions WHERE pending_change IS NOT NULL
      AND (pending_change->>'at')::timestamptz <= NOW() - make_interval(secs => ?::float8 * LEAST(60, 1 + COALESCE((pending_change->>'tries')::int, 0)))${only}
      ORDER BY pending_change->>'at' LIMIT 100`, [olderThanMs / 1000, ...at]);
  const over = await query(`SELECT id, org_id FROM recurring_subscriptions WHERE status = 'paused' AND resume_at <= NOW() AND pending_change IS NULL${only} ORDER BY resume_at DESC LIMIT 100`, at);
  for (const d of [...due, ...over]) {
    const letGoOfLock = await LOCK.take(`portal-sub:${d.id}`, { waitMs: 1000 });
    if (!letGoOfLock) continue;   // somebody is on it now
    let saved = null;
    try {
      const row = await load(d.org_id, d.id), org = await PL.stripeOrg(d.org_id);
      if (!row || !org || !org.stripe_account_id) continue;
      if (row.pending_change) { const s = await settle(d.org_id, row, org.stripe_account_id); saved = s && s.saved; if (saved) orgs.add(d.org_id); }
      else if (row.status === "paused" && await stillPaused(row, org.stripe_account_id) === false && await startedAgain(d.org_id, d.id, SYSTEM)) orgs.add(d.org_id);
    } catch (e) { console.error(`[plan] settling ${d.id}:`, e.message); } finally { letGoOfLock(); }
    if (saved) await tell(d.org_id, saved);
  }
  return { orgs: [...orgs] };
}
// Stripe's own word: true, false, or null when it can't be asked. A plan that has ended there is not running again.
async function stillPaused(row, acct, client = stripe) {
  try { const s = await read(row.stripe_subscription_id, acct, client); return pausedThere(s) || ENDED.includes(s.status); } catch { return null; }
}

// ── A donor's new card (FIX-235) ──
// Saved on the plan, and the late payment tried on it once, under the lock every stop and pause takes: whichever was first
// is finished first. Only a gift that is running, in Steward and in Stripe, is charged. A paused one keeps the card.
// Anything unknown before the payment is asked for: nothing is paid, and the message is asked for again (tellAgain, a 500).
// No answer to the payment itself: it may have been taken, so it isn't asked for twice, and Stripe's own message says.
//   seenBefore()   was this message handled already?      written(row)   writes that it was, last, so a message told again still tries
const again = why => Object.assign(new Error(`asked for again: ${why}`), { tellAgain: true });
const unsure = e => noAnswer(e) || e.type === "StripeRateLimitError";   // no answer, or "too busy": not a refusal
async function newCard({ orgId, sub, acct, paymentMethod, event, seenBefore, written }) {
  const [plan] = await query("SELECT id FROM recurring_subscriptions WHERE stripe_subscription_id = ? AND org_id = ?", [sub, orgId]);
  if (!plan) return;
  const letGoOfLock = await LOCK.take(`portal-sub:${plan.id}`, { waitMs: WAIT_MS });
  if (!letGoOfLock) throw again("this plan is being changed");
  const until = performance.now() + LIMITS.cardMs, left = () => Math.floor(until - performance.now());
  // One question, in what is left of the time and never more than half of it: Stripe's own client asks once more, with the
  // same key, when a line drops, and that must be over before a donor's Stop gives up waiting for the lock. An answer that starts and stops half way is never
  // given up on by Stripe's client at all, so it is here, a second after both of its tries would be over.
  const askNow = async (what, least, f) => {
    if (left() < least) throw again(`no time left to ask ${what}`);
    const timeout = Math.min(left(), LIMITS.cardMs / 2);
    return inTime(what, 2 * timeout + 1000, f({ stripeAccount: acct, timeout, maxNetworkRetries: 0 }));
  };
  const sure = async (what, f) => { try { return await askNow(what, 1, f); } catch (e) { if (unsure(e)) throw again(`Stripe didn't say ${what}`); throw e; } };
  try {
    if (await seenBefore()) return;
    const row = await load(orgId, plan.id);
    if (!row || row.status === "canceled") return;
    if (asking(row) && ["stop", "pause"].includes(row.pending_change.action)) throw again("a change to this plan is being answered");
    // A card changed after this one is saved already: this message is late, and the newer card stays.
    if ((await query("SELECT 1 AS x FROM payment_recovery_events WHERE org_id = ? AND subscription_id = ? AND type = 'card_updated' AND (detail->>'told')::float8 > ?::float8 LIMIT 1", [orgId, sub, event.created || 0])).length) return;
    const s = await sure("how this plan is", o => stripe.subscriptions.retrieve(sub, {}, o)).catch(e => { if (missing(e)) return null; throw e; });
    if (!s || ENDED.includes(s.status)) return;
    // Saving the same card twice does no harm, and Stripe answers a used key with its old failure, so each try has its own.
    await sure("whether the card was saved", o => stripe.subscriptions.update(sub, { default_payment_method: paymentMethod }, { ...o, idempotencyKey: `card:${event.id}:save:${newId("try")}` }));
    const runs = [...RUNNING, ...LATE].includes(row.status) && !pausedThere(s) && !endsSoon(s);
    let tried = null;   // what became of a payment tried on it: { is: "paid" | "refused" | "not known", owed: cents }
    if (runs && s.latest_invoice) {
      const inv = await sure("whether anything is owed", o => stripe.invoices.retrieve(s.latest_invoice, {}, o));
      if (inv.status === "open") {
        tried = { is: "not known", owed: inv.amount_remaining ?? inv.amount_due };
        try { if ((await askNow("for the payment", PAY_MS, o => stripe.invoices.pay(inv.id, {}, { ...o, idempotencyKey: `card:${event.id}:pay` }))).status === "paid") tried.is = "paid"; }
        catch (e) {
          if (e.tellAgain) throw e;
          if (e.type === "StripeRateLimitError") throw again("Stripe was too busy to try the payment");
          if (e.type === "StripeCardError") tried.is = "refused";
          console.error(`[plan] ${plan.id}: the late payment on a new card:`, e.type || "", e.message);
        }
      }
    }
    await written(row, tried);
  } finally { letGoOfLock(); }
}

module.exports = { mount, door, change, newCard, again, unsure, seenIn, settleDue, startedAgain, endedInStripe, stoppedByChoice, amountSetSince, changedSince, noAnswer, LIMITS, stillDue, stillPaused, read, asking, priceOf, centsOf, each, RUNNING, LATE, ENDED, pausedThere, endsSoon, STOPPED_CARD, MEMBERSHIP_PRICE, SYSTEM };
require("../core/runningPlans").onPlans(module.exports);
// On a line of its own, so it doesn't clash with every build that shares another name above.
Object.assign(module.exports, { handOver, lateEmailsSent });   // FIX-190
Object.assign(module.exports, { no, secondsOf, twice, unsaved, stands: require("./planWords").stands });   // FIX-199, Your page
