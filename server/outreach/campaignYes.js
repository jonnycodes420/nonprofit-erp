// server/outreach/campaignYes.js · FIX-135. WHOSE YES SENDS A CAMPAIGN.
//
// A campaign goes out only when an admin sent it, scheduled it or approved it. Send always asked
// for an admin; a save with a time on it asked nobody, so staff could schedule one themselves, and
// a campaign an admin had scheduled could be given new words, new people and a new time.
//
//   1. Only an admin schedules: they schedule it, or they approve one that has a time.
//   2. A yes covers the words, who it goes to, and when. Anyone else's change to one of them waits again.
//   3. A new name alone, or a save that changed nothing, keeps the yes.
//   4. An admin's own edit needs nobody's yes.
//   5. Nothing is thrown away: the words, the people and the time are kept while it waits.
//
// statusFor() is the ONE place that answers "scheduled". Every route that can write it asks here
// (create, save, take-template, approve, withdraw); tests/fix135-admin-yes.test.js reads the code
// for any other. Pure, except isAdminHere.
"use strict";

// Is this person an admin of the organization they are working in? The question Send asks
// (requireAdmin): the role in this org, never the home org's, and a support session acts as one.
async function isAdminHere(req) {
  if (req.user && req.user.support) return true;
  return await require("../auth/access").liveRoleIn(req.user.userId, req.user.orgId) === "admin";
}

const parsed = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
// The same thing said in another key order is the same thing (jsonb keeps its own order).
function plain(v) {
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, plain(v[k])]));
  return v;
}
const same = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

// Who it goes to, by meaning. A group's name is a label; the picked people, stages and levels are
// sets; {} is "All donors". Anything this does not know stays in, so it reads as a change.
function audienceOf(segment) {
  const raw = parsed(segment);
  if (raw == null || raw === "") return { mode: "all" };
  if (typeof raw !== "object" || Array.isArray(raw)) return { unreadable: raw };
  const s = { ...raw };
  delete s.audienceName;
  if (s.includeNeverGiven !== true) delete s.includeNeverGiven;
  if (s.asks == null) delete s.asks;
  // A stage, level or person left over from another choice is not read by the send (filterBySegment).
  for (const [k, mode] of [["stages", "byStage"], ["tiers", "byTier"], ["donorIds", "manual"]]) if (s.mode && s.mode !== mode) delete s[k];
  for (const k of ["donorIds", "stages", "tiers"]) if (Array.isArray(s[k])) s[k] = [...new Set(s[k].map(String))].sort();
  if (!Object.keys(s).filter(k => k !== "asks" && k !== "includeNeverGiven").length) s.mode = "all";
  return s;
}

const blocksOf = c => { const b = parsed(c.email_blocks); return Array.isArray(b) && b.length ? b : null; };
const minute = at => { if (!at) return null; const t = new Date(at).getTime(); return Number.isFinite(t) ? Math.floor(t / 60000) : "unreadable"; };
// {{campaign}} is the campaign's name in the donor's own email, so there a new name is new words.
const saysItsName = c => /\{\{\s*campaign/i.test(JSON.stringify([c.subject, c.preheader, c.body, c.email_blocks]) || "");

// Does `after` say something else, go to somebody else, or go at another time than `before`?
// Both are campaign rows. `bodyIsCopy`: the save carried blocks, so `body` is only their plain copy.
// `resaved`: the stored blocks as a save that touched nothing would keep them. A campaign started
// from a template holds the template's own shape until its first save, and tidying is not a change.
function changed(before, after, { bodyIsCopy = false, resaved = null } = {}) {
  const b = blocksOf(before), a = blocksOf(after);
  if ((before.subject || "") !== (after.subject || "") || (before.preheader || "") !== (after.preheader || "")) return true;
  if (!same(b, a) && !(resaved && same(resaved, a))) return true;
  if (!(a && bodyIsCopy) && (before.body || "") !== (after.body || "")) return true;
  if (!same(audienceOf(before.segment), audienceOf(after.segment))) return true;
  if (minute(before.scheduled_at) !== minute(after.scheduled_at)) return true;
  return (before.name || "") !== (after.name || "") && (saysItsName(before) || saysItsName(after));
}

// The next status, and whether the yes it had is gone.
//   act      "create" | "save" | "approve" | "withdraw"
//   admin    isAdminHere(req)
//   was      the campaign as it stands (not for "create")
//   wants    the status the save asked for
//   at       when it is set to go, after this write
//   changed  changed(was, after)
function statusFor({ act, admin, was = null, wants = null, at = null, changed: isChanged = false }) {
  const to = (status, yesGone = false) => ({ status, yesGone });
  if (act === "create") return to(admin && at && (wants == null || wants === "scheduled") ? "scheduled" : "draft");
  if (act === "approve") return admin ? to(at ? "scheduled" : "draft") : to(was.status);
  if (act === "withdraw") return to(admin && at && wants === "scheduled" ? "scheduled" : "draft");
  // a save
  if (was.status === "awaiting_approval") return to(admin && (wants || "draft") === "draft" ? "draft" : "awaiting_approval");
  if (admin) return to(at && wants === "scheduled" ? "scheduled" : "draft");
  const saidYes = was.status === "scheduled" || !!was.approved_at;
  if (saidYes && isChanged) return to("awaiting_approval", true);
  if (was.status === "scheduled") return to("scheduled");   // nothing donors see changed: it still goes
  return wants === "scheduled" ? to("awaiting_approval", true) : to("draft");
}

// Back from the trash after its time passed, a scheduled campaign would go at the next tick, to
// people nobody was thinking of. It comes back as a draft. Inside the restore's transaction.
const PASSED = "Its send time has passed, so it came back as a draft.";
async function restoredLate(runTx, client, id, orgId) {
  const r = await runTx(client, "UPDATE campaigns SET status='draft', updated_at=NOW() WHERE id=? AND org_id=? AND status='scheduled' AND scheduled_at <= NOW()", [id, orgId]);
  return r && r.changes ? PASSED : null;
}

require("../core/putBack").register("campaigns", restoredLate);

module.exports = { isAdminHere, audienceOf, changed, statusFor, restoredLate, PASSED };
