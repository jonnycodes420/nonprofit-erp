// server/donors/giftSignals.js · SIGNALS-1. WHAT A CHANGE TO A GIFT TELLS CORE, FOR EVERY DOOR THAT CHANGES ONE.
//
//   changed(orgId, what, before, after, who, { on })   gift.changed: edited, deleted, restored, confirmed, refund undone
//   changedMany(orgId, what, [[before, after]], who)   the same for many gifts, in one statement
//   thanked(orgId, giftIds, who, write, opts)          the "Thanked" stamp, its thanks.sent and the thank-you task and
//                                                      step it closes (FIX-70, server/thanks/giftCloses.js), saved together
//   unthanked(orgId, giftIds, who)                     the stamp was taken back: what it closed is open again
//
// An edit that moved nothing the gift states (the same amount, day, fund, kind, campaign, method) tells nothing.
"use strict";
const SIG = require("../core/signals");
const { civilOf } = require("../../shared/numbers/orgTime");
const { newId } = require("../shared/newId");
const { storedCents } = require("../money/cents");
const { moveOldLetter } = require("../../shared/numbers/thanks");

const cents = g => (g ? storedCents(g.amount) : null);
const civil = g => (g && /^\d{4}-\d{2}-\d{2}/.test(String(g.date || "")) ? String(g.date).slice(0, 10) : null);
const STATES = ["amount", "date", "type", "campaign", "campaign_id", "event_id", "fund_id", "payment_method", "notes", "appeal_id", "giving_page_id", "peer_fundraiser_id", "anonymous", "property_description", "stock_shares", "stock_ticker"];
const said = (g, k) => (k === "amount" ? cents(g) : k === "anonymous" ? g[k] === true : String(g[k] ?? ""));
const moved = (a, b) => STATES.some(k => said(a, k) !== said(b, k));

function changeOf(what, before, after) {
  const g = after || before;
  if (!g || !g.donor_id) return null;
  if (what === "edited" && !moved(before, after)) return null;
  const was = what === "edited" ? { wasCents: cents(before), wasGiftDate: civil(before) } : {};
  return { personId: g.donor_id, kind: "gift.changed", facts: { what, cents: cents(g), giftDate: civil(g), ...was },
    sourceId: g.id, key: `${g.id}:${newId("chg")}`, importId: g.import_id || null };
}
// `list`: [[before, after], ...], told in one statement (FIX-209: a group's decision changes up to 2,000).
const changedMany = (orgId, what, list, who, { on = null } = {}) => SIG.signalMany(orgId, list.map(([b, a]) => changeOf(what, b, a)), who, { on });
async function changed(orgId, what, before, after, who, opts = {}) {
  const [w] = await changedMany(orgId, what, [[before, after]], who, opts);
  return w ? w.id : null;
}
// The same for a promise to give: its amount, its day or its standing.
async function pledgeChanged(orgId, before, after, who) {
  const c = storedCents(after.amount), due = civilOf(after.due_date);
  if (!before.donor_id || (c === storedCents(before.amount) && due === civilOf(before.due_date) && after.status === before.status)) return null;
  return SIG.signal(before.donor_id, "pledge.made", { what: "changed", cents: c, dueDate: due }, who, { orgId, sourceId: before.id, key: `${before.id}:${newId("chg")}` });
}
const thanked = (orgId, giftIds, who, write, opts = {}) => SIG.together(async () => {
  await require("../core/thankable").thanking(require("../db/query").query, orgId, giftIds);   // FIX-285: held in one order before any is written
  await moveOldLetter(require("../db/query").run, orgId, giftIds);   // FIX-156: a tax letter's mark never says who thanked
  const out = await write();
  await SIG.tell(orgId, "thanks.sent", giftIds, who);
  const closed = await closes().close(orgId, giftIds, who, opts);
  if (opts.onClosed) opts.onClosed(closed);
  return out;
});
const unthanked = (orgId, giftIds, who) => closes().reopen(orgId, giftIds, who);
// Outreach owns the tasks, steps and drafts, so it says what a thanked gift closes; the one file that names every product
// (server/boot/signalReaders.js) loads it.
let CLOSES = null;
const onThanks = impl => { CLOSES = impl; };
const closes = () => { if (!CLOSES) require("../boot/signalReaders"); return CLOSES; };
module.exports = { changed, changedMany, pledgeChanged, thanked, unthanked, onThanks };
