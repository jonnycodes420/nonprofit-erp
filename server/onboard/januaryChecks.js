// server/onboard/januaryChecks.js · ONBOARD-6. WILL EACH ORG'S FIRST DAY OF THE YEAR GO RIGHT, AND IF NOT, WHY NOT.
//
// Six checks for one org, each read from the function the real run uses, never a second copy of its rule:
//
//   charge       BILL-1's next charge (server/billing/nextCharges.js, the row /admin's Next charges shows), and the card
//                Stripe would charge, read from Stripe: green only when a signed order or close link is behind it, Steward
//                and Stripe agree on the amount and the day, a card is on file and it doesn't expire before that day.
//   statements   YEAREND-2's gate (shared/receiptsReady.js, the same fields the run refuses on) and the statement plan
//                (server/receipts/statementPlan.js): how many statements, their total, and who can't be reached: no email
//                the year-end mail decision lets through, and no postal address for print.
//   data         MIGRATE-1's signed sheet and what changed since (server/imports/migrations/latestSigned.js), else
//                ONBOARD-3's "Looks right" (orgs.data_in_at, which only that answer writes).
//   thanks       the thank-you queue (shared/numbers/thankBacklog.js backlog, from the day the org started with Steward,
//                reportHooks.thanksSince: FIX-63's rule), Home's Thank-yous card's own count.
//   mail         the org's donor-mail decision for a receipt (routes/email.js orgMaySendEmail), tax receipts on, the
//                receipt and year-end email types on (routes/mailTypes.js adminTypes), the sending address, and the hard
//                bounces and spam complaints of the last 30 days.
//   people       an admin signed in within 14 days, and no invite expired or waiting.
//
// Each check is { key, state, line, rows, total }. state is green, amber, red or none (nothing due: "No charge in
// January"). rows are what the line counts, each { id, type, name, date, cents, detail }, at most ROWS of them; total is
// how many there are in all. Reads only: nothing here writes a row, sends, or charges.
//
// The functions of other products (Money, Outreach, Imports) arrive in `deps` from the boot wiring, so this Core module
// imports none of them (PRODUCTS-1).
"use strict";
const F = require("../../shared/numbers/orderFigures");
const { orgToday, DEFAULT_TZ } = require("../../shared/numbers/orgTime");
const TB = require("../../shared/numbers/thankBacklog");
const YEAR = require("../../shared/numbers/statementYear");
const { centsOf } = require("../../shared/numbers/amount");

const ROWS = 100;
const DAY = 86400000;
const SIGN_IN_DAYS = 14;
const MAIL_DAYS = 30;
const CHARGING = new Set(["scheduled", "due", "renews", "past_due"]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const usd = c => F.usdCents(c);
const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${Number(k) === 1 ? one : many || one + "s"}`;
const civil = (v, tz = DEFAULT_TZ) => (v ? (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : orgToday({ timezone: tz }, new Date(v))) : null);
const day = (v, tz) => { const d = civil(v, tz); return d ? `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}` : null; };
const check = (key, state, line, rows = [], total = rows.length) => ({ key, state, line, rows: rows.slice(0, ROWS), total });
const WORST = ["red", "amber", "green", "none"];
const worst = states => WORST.find(s => states.includes(s)) || "none";

// The January the card is about: this one while it is January, else the next.
function januaryOf(today) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  return `${m === 1 ? y : y + 1}-01`;
}

// ── 1 · Charge ─────────────────────────────────────────────────────────────
// The card Stripe would charge for a subscription, with its expiry: the subscription's own, else the customer's default
// (the order stripeDates.cardOf reads them in).
function cardOfSub(sub) {
  const cus = sub && typeof sub.customer === "object" ? sub.customer : null;
  const pm = (sub && typeof sub.default_payment_method === "object" && sub.default_payment_method)
    || (cus && cus.invoice_settings && typeof cus.invoice_settings.default_payment_method === "object" && cus.invoice_settings.default_payment_method) || null;
  const c = pm && pm.card;
  return c ? { last4: c.last4 || null, expMonth: Number(c.exp_month) || null, expYear: Number(c.exp_year) || null } : null;
}
// The last day a card works: the end of its expiry month.
const lastCardDay = c => (c && c.expMonth && c.expYear ? new Date(Date.UTC(c.expYear, c.expMonth, 0)).toISOString().slice(0, 10) : null);
const expWords = c => `${String(c.expMonth).padStart(2, "0")}/${String(c.expYear).slice(-2)}`;

// row: the org's nextCharges row (or null). card: cardOfSub of its subscription, or null when it has none.
// jan: "2027-01". stripeRead: whether Stripe could be read at all.
function chargeCheck({ row, card, jan, stripeRead, stripeError }) {
  if (!row || !row.on || !row.on.startsWith(jan + "-") || !(CHARGING.has(row.state) || ["sent", "expired", "signed_no_card"].includes(row.state))) {
    return check("charge", "none", "No charge in January.");
  }
  const tz = row.tz || DEFAULT_TZ, when = day(row.on, tz), what = row.amountCents == null ? "an amount nobody has set" : usd(row.amountCents);
  const src = row.source && row.source.kind === "order" ? `order ${row.source.number || "(no number)"}` : row.source && row.source.kind === "close_link" ? "the close link she signed" : null;
  const rows = [{ id: row.orgId, type: "charge", name: row.plan || "Steward", date: row.on, cents: row.amountCents, detail: [src ? `From ${src}` : "No signed order or close link behind it", row.card && row.card.last4 ? `card ending ${row.card.last4}` : "no card on file"].join(", ") }];
  const red = line => check("charge", "red", line, rows);
  if (row.state === "sent" || row.state === "expired") return red(`${what} is agreed for ${when}, but the order isn't signed${row.state === "expired" ? " and its link has expired" : ""}. Nothing is charged until she signs and saves a card.`);
  const byCheck = row.payBy === "check";   // PAYCHECK-1
  if (row.state === "signed_no_card" && byCheck) return red(`Signed for ${what} on ${when}, paying by check, but Stripe has no invoice set up for it yet.`);
  if (row.state === "signed_no_card") return red(`Signed for ${what} on ${when}, but no card is saved, so the charge will fail.`);
  if (row.state === "past_due") return red(byCheck ? `The invoice is past due: ${what} is still owed, by check.` : `The last payment failed: ${what} is still owed.`);
  if (row.problems && row.problems.length) return red(`Steward and Stripe disagree: ${row.problems.join(" ")}`);
  if (byCheck) return stripeRead ? check("charge", "green", `${what} on ${when}, paying by check${src ? `, from ${src}` : ""}. Stripe emails the invoice that day.`, rows)
    : check("charge", "amber", `${what} on ${when}, paying by check, but Stripe couldn't be read, so the invoice isn't confirmed. ${stripeError || ""}`.trim(), rows);
  if (!row.card || !row.card.onFile) return red(`No card on file for the ${when} charge of ${what}.`);
  if (!stripeRead) return check("charge", "amber", `${what} on ${when}, but Stripe couldn't be read, so the card and amount aren't confirmed. ${stripeError || ""}`.trim(), rows);
  const last = lastCardDay(card);
  if (!last) return check("charge", "amber", `${what} on ${when}. Stripe gave no expiry for the card, so it isn't confirmed.`, rows);
  if (last < row.on) return red(`Card expires ${expWords(card)}, before the ${when} charge of ${what}.`);
  if (!src) return check("charge", "amber", `${what} on ${when} on card ending ${card.last4}, but no signed order or close link is behind it.`, rows);
  return check("charge", "green", `${what} on ${when}, card ending ${card.last4} (expires ${expWords(card)}), from ${src}. Stripe agrees.`, rows);
}

// ── 2 · Statements ─────────────────────────────────────────────────────────
async function statementsCheck({ query, deps, org, today }) {
  const PLAN = deps.statementPlan, R = await deps.receiptsReady();
  const year = PLAN.defaultYear(today);
  const p = await PLAN.planYear(query, org.id, year, { today });
  const all = p.all || [];
  if (!all.length) return check("statements", "none", `No ${year} statements to make: nobody has a gift in ${year}.`);
  // The year-end email decision for each person the run would email, without the org's switch (the Mail check says that).
  const to = all.filter(e => e.emailTo).map(e => ({ id: e.emailTo.donorId, email: e.emailTo.email }));
  const said = to.length ? await deps.mail.donorMailDecisions("year_end", to, org.id, { personOnly: true }) : new Map();
  const decision = e => (e.emailTo ? (said.get ? said.get(e.emailTo.donorId) : said[e.emailTo.donorId]) || null : null);
  const mayEmail = e => { const d = decision(e); return !!(d && d.send); };
  const cant = all.filter(e => !mayEmail(e) && !e.mailable);
  // The run's own count and total: the plan's entries, added with the run's own `add` (statementRuns.js counts them so).
  const totalCents = YEAR.add(all, e => e.totalCents);
  const made = `The run would make ${n(all.length, "statement")} for ${year}, ${usd(totalCents)} in all.`;
  const missing = R.statementFieldsMissing(org);
  const rows = cant.map(e => ({ id: e.people[0].id, type: "donor", name: e.name, date: null, cents: e.totalCents,
    detail: e.emailTo ? `Email can't be used (${(decision(e) || {}).reason || "refused"}), and ${e.returned ? "mail to their address came back" : "no postal address"}` : e.returned ? "No email, and mail to their address came back" : "No email and no postal address" }));
  const bits = [];
  // The fields the run refuses on (statementRuns.js refusal), each with its own reason.
  if (missing.length) bits.push(`The run would refuse: ${missing.map(m => m.why).join(" ")}`);
  if (!org.receipts_enabled) bits.push("Tax receipts are not turned on, so no statement can be made.");
  if (cant.length) bits.push(`${n(cant.length, "donor")} of ${all.length.toLocaleString("en-US")} ${cant.length === 1 ? "has" : "have"} neither an email nor an address mail reaches.`);
  return check("statements", bits.length ? "red" : "green", `${bits.join(" ")}${bits.length ? " " : ""}${made}`, rows);
}

// ── 3 · Data ───────────────────────────────────────────────────────────────
async function dataCheck({ query, deps, org }) {
  const tz = org.timezone || DEFAULT_TZ;
  const m = await deps.migrations.latestSigned(query, org.id);
  if (m.signed) {
    const s = m.signed, on = day(s.signedAt, tz);
    const rows = s.rows.map(r => ({ id: r.id, type: "gift", name: r.name, date: r.date, cents: null, detail: r.detail }));
    if (rows.length) return check("data", "amber", `Changed since signed on ${on}: ${n(rows.length, "gift")} differ from the sheet ${s.signer || "she"} signed.`, rows);
    return check("data", "green", `The migration sheet was signed on ${on}${s.signer ? ` by ${s.signer}` : ""}, and nothing has changed since.`);
  }
  if (m.moves) return check("data", "red", `${n(m.moves, "migration")} in Steward, and no sheet signed. Nobody has confirmed the numbers match the old system.`);
  if (org.data_in_at) return check("data", "green", `"Does this match your old system?" was answered Looks right on ${day(org.data_in_at, tz)}.`);
  return check("data", "red", "Nobody has confirmed the numbers: no signed migration sheet, and \"Does this match your old system?\" was never answered Looks right.");
}

// ── 4 · Thank-yous ─────────────────────────────────────────────────────────
async function thanksCheck({ query, org, today, since }) {
  const b = await TB.backlog(query, org.id, since);
  if (!b.n) return check("thanks", "green", `No gift since ${day(since)} is waiting for a thank-you.${b.before.n ? ` ${TB.beforeWords(b)}` : ""}`);
  // Home's Thank-yous card reads the same two (server/reports/homeCards.js): the count and dollars, and the oldest first.
  const { rows: list } = await TB.waitingOlderThan(query, org.id, since, today);
  const rows = list.map(g => ({ id: g.id, type: "gift", name: g.name, date: civil(g.date), cents: centsOf(String(g.amount)), detail: g.fund ? `Fund: ${g.fund}` : null }));
  return check("thanks", "red", `${n(b.n, "gift")} since ${day(since)} ${b.n === 1 ? "is" : "are"} waiting for a thank-you, ${usd(b.cents)} in all, the oldest from ${day(rows[0] && rows[0].date)}.`, rows, b.n);
}

// ── 5 · Mail ───────────────────────────────────────────────────────────────
async function mailCheck({ query, deps, org, now }) {
  const tz = org.timezone || DEFAULT_TZ, red = [], amber = [], good = [];
  const d = await deps.mail.orgMaySendEmail(org.id, "donor", "receipt");
  if (!d.send) red.push(deps.mailPolicy.REASON_SENTENCE[d.reason] || "This organization's donor email is refused.");
  if (!org.receipts_enabled) red.push("Tax receipts are not turned on.");
  const types = ((await deps.mailTypes.adminTypes(org.id)) || {}).types || [];
  const on = k => (types.find(t => t.key === k) || {}).on === true;
  if (!on("gift_receipt")) red.push("Gift receipts are off in Settings, Automatic email, so a receipt isn't sent.");
  if (!on("year_end")) amber.push("Year-end statements by email are off, so statements go on paper only.");
  const verified = !!(org.sending_domain && org.sending_domain_status === "verified" && org.sending_from_email);
  if (verified) good.push(`Sends from ${org.sending_from_email}, verified.`);
  else if (org.sending_domain) amber.push(`${org.sending_domain} isn't verified with Resend yet, so mail goes from Steward's shared address.`);
  else good.push("Sends from Steward's shared address.");
  // Hard bounces not yet looked at in Data health, and spam complaints, in the last 30 days.
  const from = civil(new Date(now - MAIL_DAYS * DAY), tz);
  const bounced = await query(
    `SELECT d.id, d.name, d.email, d.email_unreachable_at AS at FROM donors d
      WHERE d.org_id = ? AND d.email_unreachable IS TRUE AND d.email_unreachable_at >= ? AND d.deleted_at IS NULL AND d.erased_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM data_health_dismissals x WHERE x.org_id = d.org_id AND x.kind = 'email_bounced' AND x.key = d.id || ':' || COALESCE(d.email, ''))
      ORDER BY d.email_unreachable_at DESC`, [org.id, new Date(now - MAIL_DAYS * DAY).toISOString()]);
  const spam = await query(
    `SELECT i.id, i.donor_id, d.name, i.date FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
      WHERE i.org_id = ? AND d.erased_at IS NULL AND i.created_by = 'system:resend-webhook' AND i.note LIKE '% marked this as spam:%' AND i.date >= ?
      ORDER BY i.date DESC`, [org.id, from]);
  const rows = [...bounced.map(b => ({ id: b.id, type: "donor", name: b.name, date: civil(b.at, tz), cents: null, detail: `Hard bounce: ${b.email}` })),
    ...spam.map(s => ({ id: s.donor_id, type: "donor", name: s.name, date: civil(s.date, tz), cents: null, detail: "Marked an email as spam" }))];
  if (bounced.length) amber.push(`${n(bounced.length, "hard bounce")} in the last 30 days not yet looked at in Data health.`);
  if (spam.length) amber.push(`${n(spam.length, "spam complaint")} in the last 30 days.`);
  const state = red.length ? "red" : amber.length ? "amber" : "green";
  return check("mail", state, [...red, ...amber, ...(state === "green" ? ["Receipts and year-end statements are on.", ...good] : good)].join(" "), rows);
}

// ── 6 · People ─────────────────────────────────────────────────────────────
async function peopleCheck({ query, deps, org, now }) {
  const tz = org.timezone || DEFAULT_TZ;
  const admins = await query(
    `SELECT u.id, u.name, u.email, (SELECT MAX(s.created_at) FROM user_sessions s WHERE s.user_id = u.id) AS last_in
       FROM users u WHERE u.org_id = ? AND u.role = 'admin' AND u.deactivated_at IS NULL AND u.is_super_admin IS NOT TRUE
      ORDER BY last_in DESC NULLS LAST, u.id`, [org.id]);
  const invites = await query(
    `SELECT id, email, role, created_at, expires_at FROM invites WHERE org_id = ? AND accepted_at IS NULL AND revoked_at IS NULL ORDER BY created_at`, [org.id]);
  const expired = invites.filter(i => new Date(i.expires_at).getTime() < now), waiting = invites.filter(i => new Date(i.expires_at).getTime() >= now);
  const last = admins.find(a => a.last_in), lastMs = last ? new Date(last.last_in).getTime() : null;
  const rows = [...admins.map(a => ({ id: a.id, type: "user", name: a.name || a.email, date: civil(a.last_in, tz), cents: null, detail: a.last_in ? `Admin, last signed in ${day(a.last_in, tz)}` : "Admin, never signed in" })),
    ...invites.map(i => ({ id: i.id, type: "invite", name: i.email, date: civil(i.created_at, tz), cents: null, detail: `${i.role || "staff"} invite sent ${day(i.created_at, tz)}, ${new Date(i.expires_at).getTime() < now ? `expired ${day(i.expires_at, tz)}` : "not accepted yet"}` }))];
  const red = [], amber = [];
  if (!admins.length) red.push("The org has no admin.");
  else if (!last) red.push("No admin has ever signed in.");
  else if (now - lastMs > SIGN_IN_DAYS * DAY) red.push(`Last admin sign-in ${day(last.last_in, tz)}.`);
  const sent = l => l.map(i => day(i.created_at, tz)).filter((x, k, a) => a.indexOf(x) === k).join(", ");
  if (expired.length) red.push(`${n(expired.length, "invite")} expired without being accepted (sent ${sent(expired)}).`);
  // Item 7: the person who signed the order is who Steward calls about billing or anything urgent.
  const signer = deps && deps.signer ? await deps.signer.latestSigner(query, org.id) : null;
  if (signer && !String(signer.phone || "").trim()) {
    amber.push(`${signer.name || signer.email}, who signed the order, has no mobile number on file.`);
    rows.push({ id: signer.email, type: "signer", name: signer.name || signer.email, date: civil(signer.signedAt, tz), cents: null, detail: `Signed the order ${day(signer.signedAt, tz)}, no mobile number` });
  }
  if (waiting.length) amber.push(`${n(waiting.length, "invite")} not accepted (sent ${sent(waiting)}).`);
  if (red.length || amber.length) return check("people", red.length ? "red" : "amber", [...red, ...amber].join(" "), rows);
  return check("people", "green", `${last.name || last.email} signed in ${day(last.last_in, tz)}, and no invite is waiting.`, rows);
}

// All six for one org. `ctx`: { query, deps, org (its orgs row), row (its nextCharges row or null), card, jan, stripeRead,
// stripeError, now }. A check that throws is amber with its error, never green, and the others still run.
const KEYS = ["charge", "statements", "data", "thanks", "mail", "people"];
async function checksFor(ctx) {
  const tz = ctx.org.timezone || DEFAULT_TZ, today = orgToday({ timezone: tz }, new Date(ctx.now));
  const since = await ctx.deps.thanksSince(ctx.org.id);
  const c = { ...ctx, today, since: civil(since, tz) };
  const safe = async (key, fn) => { try { return await fn(c); } catch (e) { console.warn(`[onboard6] ${key} for ${ctx.org.id}: ${e.message}`); return check(key, "amber", `This check couldn't be read: ${String(e.message || e).slice(0, 160)}`); } };
  const out = await Promise.all([
    safe("charge", x => chargeCheck(x)), safe("statements", statementsCheck), safe("data", dataCheck),
    safe("thanks", thanksCheck), safe("mail", mailCheck), safe("people", peopleCheck),
  ]);
  return { checks: Object.fromEntries(out.map(x => [x.key, x])), state: worst(out.map(x => x.state)) };
}

module.exports = { checksFor, chargeCheck, cardOfSub, lastCardDay, januaryOf, worst, KEYS, ROWS };
