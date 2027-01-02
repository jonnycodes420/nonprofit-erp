// server/outreach/campaignYes.js · FIX-135. WHOSE YES SENDS A CAMPAIGN.
//
// A campaign goes out only when somebody who may say yes sent it, scheduled it or approved it. mayYes() is the ONE place that
// answers who that is (FIX-322): an admin, always. Everybody else on staff too, unless the organization asked for approval
// (server/core/campaignApproval.js: an admin's choice; off until then, except where approval was in use already). Never, either way: a view-only
// person, a volunteer coordinator, or staff who see only their own people. "An admin" below is whoever may say yes.
//
//   1. Only an admin schedules: they schedule it, one that waits for approval too, or they approve one that has a time.
//   2. A yes covers the words, who it goes to, and when. Anyone else's change to one of them waits again.
//   3. A new name alone, or a save that changed nothing, keeps the yes.
//   4. An admin's own edit needs nobody's yes.
//   5. Nothing is thrown away: the words, the people and the time are kept while it waits.
//
// statusFor() is the ONE place that answers "scheduled". Every route that can write it asks here
// (create, save, take-template, approve, withdraw), and a rename from Fundraising; tests/fix135-admin-yes.test.js reads the code
// for any other. Pure.
"use strict";

const { isAdminHere, liveRoleIn } = require("../auth/access");
const { query } = require("../../db");
const { sql } = require("../db/sql");
const APPROVAL = require("../core/campaignApproval");
const EDITABLE = ["draft", "scheduled", "awaiting_approval"];
const YES_GONE = sql`, approved_at=NULL, approved_by=NULL, approved_by_name=NULL`;

// ── WHO MAY SAY YES (FIX-322) ───────────────────────────────────────────────
// Does this organization want an admin's yes on every campaign email?
const approvalFirst = orgId => APPROVAL.approvalFirst(query, orgId);
// Read live, in the organization being worked in. A read that fails throws, so nobody gets a yes from it.
const NEVER = ["viewer", "volunteer_coordinator"];
async function mayYes(req) {
  if (await isAdminHere(req)) return true;
  const { userId, orgId } = req.user, role = await liveRoleIn(userId, orgId);
  if (!role || NEVER.includes(role) || await approvalFirst(orgId)) return false;
  return (await require("../auth/portfolio").accessFor(userId, orgId, { strict: true })).sees === "everyone";
}
const NOT_YOURS = { error: "admin_only", message: "An admin approves campaign emails first in your organization. Ask an admin to approve this one." };
// The door of a route only somebody who may say yes gets through.
const onlyYes = (req, res, next) => mayYes(req).then(yes => (yes ? next() : res.status(403).json(NOT_YOURS)), next);

const parsed = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
// The same thing said in another key order is the same thing (jsonb keeps its own order).
const { plain } = require("../core/plainShape");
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
  // Only a plain list of words is a set. A list inside the list is not the same people: the send finds nobody by it.
  for (const k of ["donorIds", "stages", "tiers"]) if (Array.isArray(s[k]) && s[k].every(x => typeof x === "string")) s[k] = [...new Set(s[k])].sort();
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
//   admin    mayYes(req)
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
  // FIX-134: an admin who presses Schedule on one that waits has said yes to it. Anybody else's save leaves it waiting.
  if (was.status === "awaiting_approval") {
    if (admin && (wants || "draft") === "draft") return to("draft");
    return to(admin && at && wants === "scheduled" ? "scheduled" : "awaiting_approval");
  }
  if (admin) return to(at && wants === "scheduled" ? "scheduled" : "draft");
  const saidYes = was.status === "scheduled" || !!was.approved_at;
  if (saidYes && isChanged) return to("awaiting_approval", true);
  if (was.status === "scheduled") return to("scheduled");   // nothing donors see changed: it still goes
  return wants === "scheduled" ? to("awaiting_approval", true) : to("draft");
}

// ── WHO MADE IT WAIT (FIX-134) ──────────────────────────────────────────────
// What a write adds to its UPDATE when it leaves an email waiting, as a Sql: who, when, and why. Every write that can do that asks here.
//   by      { id, name }, or null when nobody knows
//   press   somebody pressed Ask an admin to approve
//   people  who gets it changed, not the email itself (campaignPeople.js)
// One that waits already keeps who asked, and when, unless it waited over a change and now somebody asks. Approving leaves
// all of it, so an approval taken back brings the same line back. One that waited before this was kept says nothing.
function asked({ was, status, by, press = false, people = false }) {
  if (status !== "awaiting_approval" || (was.status === status && !(press && was.approval_asked_why !== "asked"))) return sql.empty;
  const why = press ? "asked" : people ? "people" : was.status === "scheduled" || was.approved_at ? "changed" : "asked";
  return sql`, approval_asked_at=NOW(), approval_asked_by=${(by && by.id) || null}, approval_asked_by_name=${(by && by.name) || null}, approval_asked_why=${why}`;
}

// Back from the trash after its time passed, a scheduled campaign would go at the next tick, to
// people nobody was thinking of. It comes back as a draft. Inside the restore's transaction.
const PASSED = "Its send time has passed, so it came back as a draft.";
async function restoredLate(runTx, client, id, orgId) {
  const r = await runTx(client, "UPDATE campaigns SET status='draft', updated_at=NOW() WHERE id=? AND org_id=? AND status='scheduled' AND scheduled_at <= NOW()", [id, orgId]);
  return r && r.changes ? PASSED : null;
}

const lateMany = n => (n === 1 ? "One of them came back as a draft, because its send time has passed."
  : `${n} of them came back as drafts, because their send times have passed.`);

// Taking out a campaign an admin said yes to stops it, and putting it back sets it going again. While a yes is at stake, both
// are an admin's. A draft, one that has gone, and one that only holds gifts ("active") can send nothing: they stay as they were.
const AT_STAKE = ["scheduled", "awaiting_approval", "sending"];
const mayMove = (row, admin) => (admin || !row || !AT_STAKE.includes(row.status) ? null
  : "Only an admin can remove a campaign that is scheduled or waiting for approval, or put one back.");

// Fundraising's own edit can rename a campaign too. Where its email says the campaign's name, that is new words.
async function renaming(queryTx, runTx, client, id, orgId, name, admin, by) {
  const [was] = await queryTx(client, "SELECT * FROM campaigns WHERE id=? AND org_id=? FOR UPDATE", [id, orgId]);
  if (!was || !EDITABLE.includes(was.status) || !changed(was, { ...was, name })) return;
  const next = statusFor({ act: "save", admin, was, wants: was.status, at: was.scheduled_at, changed: true });
  const ask = asked({ was, status: next.status, by });
  await runTx(client, sql`UPDATE campaigns SET status=${next.status}${next.yesGone ? YES_GONE : sql.empty}${ask} WHERE id=${id} AND org_id=${orgId}`);
}

require("../core/ownRules").register("campaigns", { mayYes, back: restoredLate, backMany: lateMany, mayMove, renaming });

module.exports = { mayYes, approvalFirst, onlyYes, AT_STAKE, audienceOf, plain, changed, statusFor, asked, restoredLate, PASSED, EDITABLE, YES_GONE };
