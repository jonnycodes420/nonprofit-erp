// server/memberships/renewalBack.js · FIX-270. A GIFT THAT RENEWED A MEMBERSHIP IS TAKEN BACK, SO THE TERM BEFORE IT IS THE ONE AGAIN.
//
// renewMembership (server/boot/helpers-8.js) ends the old term ("renewed") and writes the next, which points at both the old one
// (renewed_from) and the gift (gift_id). Undoing the deposit took the gift and left the new term, paid by nothing, and the member's
// reminder closed. Asked through server/core/renewalBack.js.
//
//   find       reads only. `back`: how many terms would go back. `kept`: the people whose new term somebody changed since
//   giveBack   removes the new term and makes the old one current, with the standing its dates give it today. A reminder this
//              gift closed opens again; if it can't, the next check opens one. Answers the rows it took out and changed, as they were.
//
// `source`: whose doing the renewal was (memberships.source). A deposit asks for "payment": a gift Steward recognised as the
// renewal. The staff Renew button's own payment isn't one, and is left to whoever undoes that.
// CALL IT FIRST in the transaction that removes the gifts, before their timeline lines go (a reminder is known by the line that
// closed it) and before their rows are held. It takes each person's "membership" turn, as a renewal does (personLock.js, the same
// key), and somebody renewing holds that turn while they write to their gift: held the other way round, each would wait for the other.
"use strict";
const GIFTS = require("../core/giftStarts"), { orgRow, namesOf } = require("../core/orgRow"), STEPS = name => require("../core/takeBack").part(name);
const LIVE = ["active", "grace", "lapsed"];   // still the term the gift made; renewed or canceled is somebody's doing

const termsOf = (db, orgId, giftIds, source, only = null) => db.query(`SELECT n.*,
      EXISTS (SELECT 1 FROM memberships x WHERE x.org_id = n.org_id AND x.renewed_from = n.id) AS renewed_since
    FROM memberships n
   WHERE n.org_id = ? AND n.gift_id = ANY(?::text[]) AND n.renewed_from IS NOT NULL AND (?::text IS NULL OR n.source = ?)
     AND (?::text[] IS NULL OR n.id = ANY(?::text[])) ORDER BY n.id`, [orgId, giftIds, source, source, only, only]);
// `ending`: a term set to end at its date is still taken back, and the term before it is then set to end at its own.
const changed = (t, ending = false) => !LIVE.includes(t.status) || t.renewed_since || (t.ends_at_term === true && !ending) || !!t.auto_renew_subscription_id;
// Named in the order of their names, for the sentence.
const named = async (query, orgId, terms) => { const m = await namesOf(query, orgId, terms.map(t => t.donor_id)); return terms.map(t => ({ donorId: t.donor_id, name: m.get(t.donor_id) || "Somebody" })).sort((a, b) => a.name.localeCompare(b.name)); };

async function find(db, orgId, giftIds, { source = null, ending = false } = {}) {
  const terms = giftIds.length ? await termsOf(db, orgId, giftIds, source) : [];
  return { back: terms.filter(t => !changed(t, ending)).length, kept: await named(db.query, orgId, terms.filter(t => changed(t, ending))) };
}

async function giveBack(db, orgId, giftIds, { source = null, ending = false } = {}) {
  const { query, run } = db, out = { back: [], kept: [] }, kept = [];
  const first = giftIds.length ? await termsOf(db, orgId, giftIds, source) : [];
  if (!first.length) return out;
  const people = [...new Set(first.map(t => t.donor_id))].sort();
  for (const d of people) await query("SELECT pg_advisory_xact_lock(hashtext(?))", [`membership:${orgId}:${d}`]);
  await GIFTS.hold(query, orgId, people);   // people before their rows, as a merge takes them
  const MB = await import("../../shared/membership.js");
  const { org, today } = await orgRow(query, orgId), graceDays = org.membership_grace_days == null ? MB.DEFAULT_GRACE_DAYS : Number(org.membership_grace_days);

  for (const t of await termsOf(db, orgId, giftIds, source, first.map(x => x.id))) {
    if (changed(t, ending)) { kept.push(t); continue; }
    const { renewed_since: _r, ...removed } = t;
    const [old] = await query("SELECT * FROM memberships WHERE id = ? AND org_id = ? FOR UPDATE", [t.renewed_from, orgId]);
    // Two records of theirs were joined since, and the other holds a membership too: theirs to settle, never two at once.
    if (old && (await query("SELECT 1 FROM memberships WHERE org_id = ? AND donor_id = ? AND status IN ('active','grace') AND id <> ALL(?::text[]) LIMIT 1", [orgId, old.donor_id, [old.id, t.id]])).length) { kept.push(t); continue; }
    await run("DELETE FROM memberships WHERE id = ? AND org_id = ?", [t.id, orgId]);
    const row = { removed, changed: null, thread: null }, ends = t.ends_at_term === true;
    if (old && old.status === "renewed") {
      row.changed = old;
      const status = MB.statusOn({ expiresOn: old.expires_on, today, graceDays });
      // The day it went into grace is the day after it ended; one lapsed by now lapses today, so its step for a person still opens.
      const since = status === "active" ? null : status === "grace" ? MB.addDaysCivil(old.expires_on, 1) : today;
      await run("UPDATE memberships SET status = ?, status_changed_on = ?, ends_at_term = CASE WHEN ? THEN TRUE ELSE ends_at_term END, updated_at = NOW() WHERE id = ? AND org_id = ?", [status, since, ends, old.id, orgId]);
    }
    const thread = old && old.renewal_thread_id ? await STEPS("closedBy")(query, orgId, old.renewal_thread_id, await GIFTS.lineOf(query, orgId, t.gift_id)) : null;
    if (thread) {
      row.thread = thread;
      if (ends || !await STEPS("openAgain")(db, orgId, thread))   // nobody is asked to renew one that won't be renewed
        await run("UPDATE memberships SET renewal_thread_id = NULL, renewal_thread_for = NULL WHERE id = ? AND org_id = ?", [old.id, orgId]);
    }
    out.back.push(row);
  }
  out.kept = await named(query, orgId, kept);
  return out;
}

require("../core/renewalBack").register({ find, giveBack });
module.exports = { find, giveBack };
