// server/billing/freshLink.js · BILL-1 item 2. "MAKE A FRESH LINK": THE SAME DEAL, A LINK THAT WORKS.
//
// The price, the billing and the first charge day are the ones the expired link was sent with, never today's price
// list. It attaches to the organization that exists, never a second one. If the agreed day can't be kept any more
// (Stripe needs 48 hours), nothing is made and Jonathan is told, because a new day is a new agreement.
// The old link opens the fresh one, so the one already in her inbox works too. Nothing is sent.
"use strict";
const { newId } = require("../shared/newId");
const F = require("../../shared/numbers/orderFigures");
const { DEFAULT_TZ, orgToday } = require("../../shared/numbers/orgTime");
const { formatChargeDate } = require("./closeLink");
const CT = require("./closeTerms");
const ORG = require("../orgs/billingOrg");

const DAY_MS = F.DAY_MS;
const no = (status, error, message) => ({ status, body: { error, message } });

// Both kinds end when the link has had its days, or before its first charge gets too close, whichever comes first.
function life(day, tz, now, days) {
  const at = F.noonIn(day, tz);
  return { at, tooLate: at.getTime() < now + CT.LEAD_MS + 3600000, expiresAt: new Date(Math.min(now + days * DAY_MS, at.getTime() - CT.LEAD_MS)) };
}
const tooLate = (name, at, tz) => no(409, "first_charge_passed", `${name}'s agreed first charge was ${formatChargeDate(at, tz)}, and that day is too close or has passed, so a link for it can't be made. Agree a new date with them and make a new order.`);

// The Stripe customer of this key's own mode.
const customerOf = (d, org) => org && org[d.billingCustomerColumn()];

async function freshClose(d, id, who, now = Date.now()) {
  const { query, withTransaction, runTx, billingStripe, publicAppUrl } = d;
  const [found] = await query(`SELECT * FROM close_links WHERE id = ?`, [id]);
  if (!found) return no(404, "not_found", "There is no such link.");
  // The organization that exists now: the link's own, or the one its contact has signed in to since.
  const org = found.target_org_id ? await ORG.orgById(query, found.target_org_id) : await ORG.orgByContact(query, found.contact_email);
  const row = { ...found, timezone: org && org.timezone };
  const state = CT.closeState(row, now);
  if (state !== "expired" && state !== "too_late") return no(409, "not_expired", state === "open" ? "This link still works. Use that one." : state === "completed" ? "This link was signed." : "A newer link already replaced this one.");
  let terms = null, prev = null;
  try {
    if (billingStripe && row.stripe_session_id) prev = await billingStripe.checkout.sessions.retrieve(row.stripe_session_id);
    if (prev && prev.status === "complete") return no(409, "already_signed", "Stripe says this link's Checkout was completed, so it isn't expired. Run scripts/ops/bill1-close-links.js to bring the row up to date.");
    terms = await CT.termsOf(billingStripe, row, now);
  } catch (e) { return no(503, "stripe_unreachable", `Stripe couldn't be read, so the original price can't be confirmed: ${e.message}`); }
  if (!terms || !terms.priceId) return no(409, "terms_unknown", "The price this link was sent with can't be read any more, so no fresh link was made. Make an order with the agreed price.");
  const held = await ORG.runningFor(billingStripe, org, customerOf(d, org));   // FIX-175
  if (held.state === "unread") return no(503, "stripe_unreachable", ORG.UNREAD);
  if (held.state === "running") return no(409, "already_subscribed", held.other ? ORG.notHeld(org.name) : `${org.name} already has a Steward subscription, so no link was made.`);
  const tz = (org && org.timezone) || row.timezone || DEFAULT_TZ, day = CT.agreedDay({ ...row, timezone: tz });
  const l = life(day, tz, now, CT.LINK_DAYS);
  if (l.tooLate) return tooLate(row.org_name, l.at, tz);
  const newRow = newId("cl"), token = require("./closePage").newToken();
  const made = await withTransaction(async client => {
    const tx = (sql, args) => runTx(client, sql, args);
    const claimed = await tx(`UPDATE close_links SET replaced_by = ?, expired_at = COALESCE(expired_at, NOW()) WHERE id = ? AND replaced_by IS NULL AND status = 'open'`, [newRow, row.id]);
    if (!claimed.changes) return false;
    await tx(`INSERT INTO close_links (id, org_name, contact_email, plan, status, created_by, created_by_name, target_org_id, page_token, expires_at, price_cents, billing_every, stripe_price_id, setup_cents, setup_price_id, first_charge_on)
              VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [newRow, org ? org.name : row.org_name, row.contact_email, row.plan, who.id, who.name, org ? org.id : null, token, l.expiresAt.toISOString(), terms.priceCents, terms.every, terms.priceId, terms.setupCents, terms.setupPriceId, day]);
    return true;
  });
  if (!made) return no(409, "raced", "Someone made a fresh link for this a moment ago. Reload the list.");
  if (prev && prev.status === "open") await billingStripe.checkout.sessions.expire(prev.id).catch(e => console.error(`[fresh-link] ${row.id}: the old Checkout was not closed:`, e.message));
  return { status: 201, body: { id: newRow, url: `${publicAppUrl()}/close/${token}`, orgId: org ? org.id : null, priceCents: terms.priceCents, firstChargeOn: day,
    sentence: `${F.usd(terms.priceCents)} a ${terms.every}, first charge ${formatChargeDate(l.at, tz)}, as before${org ? `, for ${org.name}` : ""}. It works until ${formatChargeDate(l.expiresAt, tz)}.${row.page_token ? " The link you already sent opens this one too." : ""} Nothing was sent.` } };
}

async function freshOrder(d, id, who, now = Date.now()) {
  const { query, run, publicAppUrl } = d;
  const SL = require("../onboard/startLink"), ORDER = require("../onboard/orderRoutes");
  const [found] = await query(`SELECT * FROM start_links WHERE id = ?`, [id]);
  const org = found && await ORG.orgById(query, found.org_id);
  const link = org && { ...found, org_name: org.name, timezone: org.timezone };
  if (!link || !link.order_json) return no(404, "not_found", "There is no such order.");
  if (SL.linkState(link, now) !== "expired") return no(409, "not_expired", "This order's link hasn't expired. Use that one.");
  const held = await ORG.runningFor(d.billingStripe, org, customerOf(d, org));   // FIX-175
  if (held.state === "unread") return no(503, "stripe_unreachable", ORG.UNREAD);
  if (held.state === "running") return no(409, "already_subscribed", held.other ? ORG.notHeld(link.org_name) : `${link.org_name} already has a Steward subscription, so no link was made.`);
  if (link.order_json.subscribed) return no(409, "plan_ended", `Order ${link.order_number} was written while ${link.org_name} was already paying, and that subscription has ended. Make a new order, so a card is asked for.`);
  const others = await query(`SELECT order_number FROM start_links WHERE org_id = ? AND id <> ? AND status IN ('open', 'signed') AND expires_at > NOW()`, [link.org_id, id]);
  if (others.length) return no(409, "start_link_open", `${link.org_name} already has a newer order that works, ${others[0].order_number}. Use that one.`);
  const notReady = require("./readiness").refusal();
  if (notReady) return { status: 409, body: notReady };
  const tz = link.timezone || DEFAULT_TZ, o = link.order_json;
  const day = link.first_charge_at ? orgToday({ timezone: tz }, new Date(link.first_charge_at)) : o.startOn || orgToday({ timezone: tz }, F.orderFigures(o, new Date(link.created_at).getTime(), tz).firstChargeAt);
  const l = life(day, tz, now, SL.EXPIRES_DAYS);
  if (l.tooLate) return tooLate(link.org_name, l.at, tz);
  const terms = `${F.priceWords(o.priceCents, o.interval)}, first charge ${formatChargeDate(l.at, tz)}, as before. It works until ${formatChargeDate(l.expiresAt, tz)}.`;
  if (link.signed_at) {   // signed, no card: her signature stands, so the same link is opened again for the card
    await run(`UPDATE start_links SET expires_at = ? WHERE id = ? AND status = 'signed'`, [l.expiresAt.toISOString(), id]);
    return { status: 200, body: { id, url: null, orgId: link.org_id, priceCents: o.priceCents, firstChargeOn: day, sentence: `Order ${link.order_number} is signed and only needs a card, so the link you already sent works again. ${terms} Nothing was sent.` } };
  }
  const claimed = await query(`UPDATE start_links SET status = 'revoked' WHERE id = ? AND status = 'open' AND signed_at IS NULL RETURNING id`, [id]);
  if (!claimed.length) return no(409, "raced", "This order changed a moment ago. Reload the list.");
  const made = await ORDER.insertOrder({ orgId: link.org_id, order: { ...o, startOn: day, freeDays: null }, dealId: link.deal_id, who, expiresAt: l.expiresAt.toISOString() });
  if (!made.ok) { await run(`UPDATE start_links SET status = 'open' WHERE id = ? AND replaced_by IS NULL`, [id]); return { status: 409, body: made }; }
  await ORDER.markReplaced([id], made.id);
  return { status: 201, body: { id: made.id, url: `${publicAppUrl()}/start/${made.token}`, orderNumber: made.number, orgId: link.org_id, priceCents: o.priceCents, firstChargeOn: day,
    sentence: `Order ${made.number} replaces ${link.order_number} for ${link.org_name}: ${terms} The link you already sent opens this one too. Nothing was sent.` } };
}

module.exports = { freshClose, freshOrder };
