// server/core/bell.js · FIX-77 item 4. THE BELL RINGS FOR MONEY.
//
// Jarvis (20 to 21 Dec): a gift, a refund, an import and an import undo left the bell as it was; it showed only Atlas's
// lines, and no setting anywhere said what rings it. Five kinds of notice now, each a line in the bell (GET
// /atlas/activity) that opens its record:
//   gift           a gift of the org's big-gift size or more (orgs.call_gift_floor_cents, Home's Calls to make size,
//                  $250 until somebody changes it) that came in by a person or a processor, not a file
//   refund         a refund, any size                       → the gift it refunds, on the donor's page
//   card_failed    a monthly gift's card declined            → the plan, on the donor's page
//   import         an import that finished                    → the import, in Settings > Imports
//   import_undone  an import that was undone                  → the same
// Each person turns each kind off or on in Settings > Notifications (users.bell_prefs; a kind not named is on). The
// notices are not stored: each is read off its own row as it stands now (shared/numbers/bellMoney.js, the imports
// table, the recurring.failed signal), so a gift deleted, a refund undone or a person erased is gone from the bell too.
// Nothing here sends an email: the bell is read when the page asks.
"use strict";
const { bellGifts } = require("../../shared/numbers/bellMoney");
const { formatCentsPlain: usd } = require("../money/cents");
const orgTime = require("../../shared/numbers/orgTime");

const KINDS = ["gift", "refund", "card_failed", "import", "import_undone"];
const DAYS = 14;                       // a notice stays in the bell this long
const DEFAULT_FLOOR_CENTS = 25000;     // server/ai/why.js BIG_GIFT_FLOOR_CENTS, the same size of gift

// The kinds this person has on: { gift: true, … } from users.bell_prefs.
const prefsOf = row => { const p = (row && row.bell_prefs) || {}; return Object.fromEntries(KINDS.map(k => [k, p[k] !== false])); };
const floorOf = org => { const v = org && org.call_gift_floor_cents != null ? Number(org.call_gift_floor_cents) : null; return v && v > 0 ? v : DEFAULT_FLOOR_CENTS; };

const line = (kind, at, text, link, id) => ({ id: `bell:${kind}:${id}`, kind, by: "Steward", state: "done", waits: false, undoable: false, line: text, at, link });

// Every notice this person's bell shows, newest first. `user` is req.user (its portfolio decides whose gifts she sees).
async function bellNotices(query, user, { jobs = [] } = {}) {
  const orgId = user.orgId;
  const [[me], [org]] = await Promise.all([query("SELECT bell_prefs FROM users WHERE id = ?", [user.userId]), query("SELECT call_gift_floor_cents FROM orgs WHERE id = ?", [orgId])]);
  const on = prefsOf(me), P = require("../auth/portfolio"), people = P.visiblePeople(user, orgId), scoped = P.isScoped(user);
  const out = [];
  if (on.gift || on.refund) {
    for (const g of await bellGifts(query, orgId, { floorCents: floorOf(org), days: DAYS, people })) {
      if (!on[g.kind]) continue;
      const link = { tab: "donor", donorId: g.donorId, anchor: `gift-${g.giftId}` };
      out.push(g.kind === "gift"
        ? line("gift", g.at, `${g.name} gave ${usd(g.cents)}${g.by ? `, recorded by ${g.by}` : ""}.`, link, g.rowId)
        : line("refund", g.at, `${usd(g.cents)} was refunded to ${g.name}${g.by ? ` by ${g.by}` : ""}.`, link, g.rowId));
    }
  }
  if (on.card_failed) {
    const since = orgTime.addDays(orgTime.civilOf(new Date().toISOString()), -DAYS);
    const failed = await require("./signals").recentSignals(orgId, { kinds: ["recurring.failed"], since, live: true, rowsOnly: true });
    const hidden = people ? new Set(await P.hiddenOf(user, orgId, failed.map(s => s.personId))) : new Set();
    const names = new Map((failed.length ? await query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, [...new Set(failed.map(s => s.personId))]]) : []).map(d => [d.id, d.name]));
    for (const s of failed) {
      if (!s.facts.monthly || hidden.has(s.personId) || !names.has(s.personId)) continue;
      const amt = Number.isSafeInteger(s.facts.cents) && s.facts.cents > 0 ? ` for ${usd(s.facts.cents)}` : "";
      const link = s.ref && s.ref.kind === "plan" ? { tab: "donor", donorId: s.personId, anchor: `plan-${s.ref.id}` } : { tab: "donor", donorId: s.personId };
      out.push(line("card_failed", s.at, `${names.get(s.personId)}'s monthly gift${amt} was declined by the card.`, link, s.sourceId));
    }
  }
  // Imports are closed to someone who sees only their own people (as the big jobs' lines are).
  if (!scoped && (on.import || on.import_undone)) {
    const told = new Set(jobs.map(j => `${j.link && j.link.importId}|${String(j.id).startsWith("job:undo") ? "import_undone" : "import"}`));
    for (const i of await require("./bigJobs").noticeLines(query, orgId, { days: DAYS })) {
      if (!on[i.kind] || told.has(`${i.importId}|${i.kind}`)) continue;
      out.push(line(i.kind, i.at, i.by ? `${i.line} By ${i.by}.` : i.line, { tab: "imports", importId: i.importId }, i.importId));
    }
  }
  return out.sort((a, b) => new Date(b.at) - new Date(a.at));
}

// Settings > Notifications: what this person has on, and the gift size the org set.
async function bellSettings(query, user) {
  const [[me], [org]] = await Promise.all([query("SELECT bell_prefs FROM users WHERE id = ?", [user.userId]), query("SELECT call_gift_floor_cents FROM orgs WHERE id = ?", [user.orgId])]);
  return { kinds: prefsOf(me), giftFloorCents: floorOf(org), days: DAYS };
}
async function saveBellSettings(query, user, body) {
  const next = {};
  for (const k of KINDS) if (body && typeof body[k] === "boolean") next[k] = body[k];
  if (!Object.keys(next).length) return null;
  await query("UPDATE users SET bell_prefs = COALESCE(bell_prefs, '{}'::jsonb) || ?::jsonb WHERE id = ? AND org_id = ? RETURNING id", [JSON.stringify(next), user.userId, user.orgId]);
  return bellSettings(query, user);
}

module.exports = { KINDS, DAYS, bellNotices, bellSettings, saveBellSettings, prefsOf };
