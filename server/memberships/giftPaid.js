// server/memberships/giftPaid.js · FIX-272. THE GIFT THAT PAID FOR A MEMBERSHIP IS DELETED OR REFUNDED IN FULL, AND COMES BACK.
//
// A membership is paid by one gift (memberships.gift_id). It is either a first payment, and then she may cancel the membership or keep
// it, or a renewal, and then canceling would take away days that were already paid for before it: she may undo the renewal, which
// gives the old end date back (renewalBack.js giveBack), or keep the new one. Asked through server/core/renewalBack.js, which says when.
"use strict";
const MC = require("./cancel"), SR = require("./stopReminders"), BACK = require("./renewalBack");
const GIFTS = require("../core/giftStarts"), { orgRow } = require("../core/orgRow"), { newId } = require("../shared/newId");
const whose = m => (m.donor_name ? `${m.donor_name}'s` : "their"), cap = s => s.replace(/^./, c => c.toUpperCase());
const changedSince = m => `${cap(whose(m))} membership was changed since, so it stays as it is.`;

// The current membership this gift pays for, and whether its renewal can be undone (giveBack's own rule).
async function paidFor(db, orgId, giftId) {
  const [r] = await db.query("SELECT id FROM memberships WHERE org_id = ? AND gift_id = ? AND status IN ('active','grace') ORDER BY starts_on DESC, id LIMIT 1", [orgId, giftId]);
  if (!r) return null;
  const m = await MC.load(db.query, orgId, r.id);
  const [old] = m.renewed_from ? await db.query("SELECT id, status, expires_on::text AS expires_text FROM memberships WHERE id = ? AND org_id = ?", [m.renewed_from, orgId]) : [];
  return { m, old: old && old.status === "renewed" && old.expires_text && (await BACK.find(db, orgId, [giftId])).back ? old : null };
}

const LABELS = {
  delete: { title: "This gift paid for a membership", renewal: ["Delete and undo the renewal", "Delete, keep the new date"], first: ["Delete and cancel the membership", "Delete, keep the membership"] },
  refund: { title: "This gift paid for a membership", renewal: ["Refund and undo the renewal", "Refund, keep the new date"], first: ["Refund and cancel the membership", "Refund, keep the membership"] },
};
async function ask(db, orgId, giftId, door) {
  const p = await paidFor(db, orgId, giftId);
  if (!p) return null;
  const { m, old } = p, L = LABELS[door], to = m.expires_text ? MC.dayWords(m.expires_text) : "";
  const base = { renewal: !!old, membershipId: m.id, level: m.level_name };
  if (old) {
    const { today } = await orgRow(db.query, orgId), was = MC.dayWords(old.expires_text);
    const back = old.expires_text < today ? `and it goes back to its old end date, ${was}, which has passed.` : `and it ends on ${was} again.`;
    return { ...base, title: "This gift renewed a membership", cancelLabel: L.renewal[0], keepLabel: L.renewal[1],
      message: `This gift renewed ${whose(m)} ${m.level_name} membership${to ? ` to ${to}` : ""}. Undo the renewal too, ${back} Or keep the new date.` };
  }
  return { ...base, title: L.title, cancelLabel: L.first[0], keepLabel: L.first[1],
    message: door === "delete" ? `This gift paid for the ${m.level_name} membership${to ? ` (current to ${to})` : ""}. Cancel the membership too, or keep it?`
      : `This gift paid for ${whose(m)} ${m.level_name} membership${to ? `, which runs to ${to}` : ""}. Cancel the membership too, or keep it?` };
}

// The same key as a renewal takes (personLock.js, "membership"). Held first, because somebody renewing holds it while they write a gift.
async function turn(db, orgId, { giftId = null, kept = null }) {
  const named = kept ? [...(kept.renewal || []).flatMap(r => [r.changed && r.changed.id, r.removed.renewed_from]), kept.cancel && kept.cancel.id].filter(Boolean) : [];
  const rows = await db.query("SELECT DISTINCT donor_id FROM memberships WHERE org_id = ? AND (gift_id = ? OR id = ANY(?::text[]))", [orgId, giftId, named]);
  for (const d of rows.map(r => r.donor_id).sort()) await db.query("SELECT pg_advisory_xact_lock(hashtext(?))", [`membership:${orgId}:${d}`]);
}

async function settle(db, orgId, giftId, who) {
  const p = await paidFor(db, orgId, giftId);
  if (!p) return { kept: null, words: "" };
  const { m, old } = p;
  if (old) {
    const { back } = await BACK.giveBack(db, orgId, [giftId]);
    if (!back.length) return { kept: null, words: changedSince(m) };
    const { today } = await orgRow(db.query, orgId), was = MC.dayWords(old.expires_text);
    return { kept: { renewal: back }, words: `${cap(whose(m))} ${m.level_name} membership ${old.expires_text < today ? `is back to its old end date, ${was}, which has passed.` : `ends on ${was} again.`}` };
  }
  const r = await MC.cancel(db, { orgId, id: m.id, when: "today", who });
  if (r.status !== 200) return { kept: null, words: r.body.sentence };
  return { kept: { cancel: { id: m.id, ...r.body.undo.body } }, words: `The ${m.level_name} membership is canceled.` };
}

// The renewal again, as it was. Left alone when somebody changed the old term, canceled it, renewed it or gave them another since.
async function again(db, orgId, { removed, changed: old, thread }, who) {
  const [now] = await db.query("SELECT * FROM memberships WHERE id = ? AND org_id = ? FOR UPDATE", [removed.renewed_from, orgId]);
  const donorId = now ? now.donor_id : removed.donor_id;
  await GIFTS.hold(db.query, orgId, [donorId]);
  const same = c => String((now || {})[c] ?? "") === String((old || {})[c] ?? "");
  const theirs = now && (!old ? now.status === "lapsed" : ["active", "grace", "lapsed"].includes(now.status) && ["level_id", "expires_on", "starts_on", "ends_at_term", "auto_renew_subscription_id"].every(same));
  const taken = (await db.query("SELECT 1 FROM memberships WHERE org_id = ? AND ((donor_id = ? AND status IN ('active','grace') AND id <> ?) OR renewed_from = ? OR id = ?) LIMIT 1", [orgId, donorId, removed.renewed_from, removed.renewed_from, removed.id])).length;
  const m = await MC.load(db.query, orgId, now ? now.id : removed.id) || { donor_name: "" };
  if (!theirs || taken) return changedSince(m);
  // The reminder of the old term first. The one the gift had closed is closed by it again; one opened since is taken off the list.
  if (thread) await require("../core/takeBack").part("closedAsWas")(db.run, orgId, thread);
  await SR.stop(db, { orgId, membership: now, opId: newId("mfw"), who });
  if (old) await db.run("UPDATE memberships SET status = 'renewed', status_changed_on = ?, renewal_thread_id = ?, renewal_thread_for = ?, updated_at = NOW() WHERE id = ? AND org_id = ?",
    [old.status_changed_on, old.renewal_thread_id, old.renewal_thread_for, now.id, orgId]);
  await db.run("INSERT INTO memberships SELECT * FROM jsonb_populate_record(NULL::memberships, ?::jsonb)", [JSON.stringify({ ...removed, donor_id: donorId })]);
  const to = removed.expires_on ? MC.dayWords(String(removed.expires_on)) : "";
  return `${cap(whose(m))} ${m.level_name} membership runs${to ? ` to ${to}` : ""} again.`;
}
async function forward(db, orgId, kept, who) {
  const words = [];
  for (const r of (kept && kept.renewal) || []) words.push(await again(db, orgId, r, who));
  if (kept && kept.cancel) {
    const { id, op, lineId, planIds } = kept.cancel, m = await MC.load(db.query, orgId, id);
    // Canceled by this and by nobody since: its own Undo may have been pressed, and then somebody canceled it again.
    const [mine] = await require("../effects/writeEffects").standing(db, orgId, "membership_cancel", [String(op)]);
    const other = m && (await db.query("SELECT 1 FROM memberships WHERE org_id = ? AND donor_id = ? AND id <> ? AND status IN ('active','grace') LIMIT 1", [orgId, m.donor_id, id])).length;
    if (m && mine && !other && m.status === "cancelled") words.push((await MC.uncancel({ ...db, advance: async () => {} }, { orgId, id, op, lineId, planIds, who })).body.sentence);
    else if (m && (m.status === "cancelled" || other)) words.push(changedSince(m));
  }
  return { words: words.join(" ") };
}

async function stillRuns(db, orgId, giftId) {
  const p = await paidFor(db, orgId, giftId);
  return p ? `The ${p.m.level_name} membership it paid for still runs${p.m.expires_text ? ` to ${MC.dayWords(p.m.expires_text)}` : ""}.` : "";
}

require("../core/renewalBack").register({ ask, turn, settle, forward, stillRuns });
module.exports = { ask, turn, settle, forward, stillRuns };
