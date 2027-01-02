// server/auth/ownerSees.js · FIX-253. WILL THE PERSON THIS TASK IS GIVEN TO SEE IT?
//
// Somebody set to see only the people assigned to them never sees a task about anybody else (server/auth/portfolio.js
// taskSql). Whoever hands it over is told, in one sentence, before and after saving. It warns: the task is always saved,
// nobody's access changes and nobody is assigned. The answer comes from the same rule that hides the task, so the two
// can't disagree. Told only to somebody who sees everyone: the sentence names the person the task is about, and a limited
// person can't be told that somebody they can't see exists.
"use strict";
const { query } = require("../../db");
const PF = require("./portfolio");
const OU = require("./orgUsers");

const NO_NOTE = null;
const first = name => String(name || "").trim().split(/\s+/)[0];

// The person it would go to, as the gate reads them, or null when there is nothing to say: no such colleague, or one who
// sees everyone. `viewer` is whoever is asking.
async function limitedOwner(viewer, orgId, ownerId) {
  if (!ownerId || !viewer || PF.isScoped(viewer)) return null;
  const { ok, user } = await OU.orgUser(orgId, ownerId);
  if (!ok || !user) return null;
  const role = await require("./access").liveRoleIn(user.id, orgId);
  const as = { userId: user.id, orgId, role, portfolio: await PF.accessFor(user.id, orgId) };
  return PF.isScoped(as) ? { as, called: first(user.name) || "This person" } : null;
}

// One task, saved or not yet: the person and the household it is about.
async function noteFor(viewer, orgId, ownerId, { donorId = null, householdId = null } = {}) {
  if (!donorId && !householdId) return NO_NOTE;   // about nobody: it shows for whoever it is given to
  const o = await limitedOwner(viewer, orgId, ownerId);
  if (!o) return NO_NOTE;
  // The household first: a task about both stays hidden after its one person is assigned.
  if (householdId && await PF.recordHidden(o.as, orgId, "household", householdId))
    return `${o.called} sees only people assigned to them, and not everybody in this household is. This task won't show for ${o.called}.`;
  if (donorId && await PF.recordHidden(o.as, orgId, "donor", donorId)) {
    const [d] = await query("SELECT name, kind FROM donors WHERE id = ? AND org_id = ? AND erased_at IS NULL", [String(donorId), orgId]);
    if (!d) return NO_NOTE;
    const them = d.kind === "organisation" ? d.name : first(d.name);
    return `${o.called} sees only people assigned to them, and ${d.name} isn't one of them. This task won't show for ${o.called} until ${them} is assigned to them.`;
  }
  return NO_NOTE;
}

// Several saved tasks at once: how many of them won't show.
async function noteForMany(viewer, orgId, ownerId, taskIds) {
  const ids = [...new Set((taskIds || []).filter(Boolean).map(String))].slice(0, 200);
  const o = ids.length ? await limitedOwner(viewer, orgId, ownerId) : null;
  if (!o) return NO_NOTE;
  const n = (await PF.hiddenTasks(o.as, orgId, ids, { given: true })).length;
  if (!n) return NO_NOTE;
  const about = n === 1 ? "it is about somebody who isn't assigned to them." : "they are about people who aren't assigned to them.";
  if (ids.length === 1) return `This task won't show for ${o.called}: ${about}`;
  return `${n === ids.length ? `All ${n} of these tasks` : `${n} of these ${ids.length} tasks`} won't show for ${o.called}: ${about}`;
}

// A saved row with its note, for an answer. A read that fails says nothing: the task is already saved.
async function withNote(req, row, ownerId = row && row.assigned_to) {
  const note = row ? await noteFor(req.user, req.user.orgId, ownerId, { donorId: row.donor_id, householdId: row.household_id }).catch(() => NO_NOTE) : NO_NOTE;
  return note ? { ...row, ownerNote: note } : row;
}

module.exports = { noteFor, noteForMany, withNote };
