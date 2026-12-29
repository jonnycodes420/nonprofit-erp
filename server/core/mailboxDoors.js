// server/core/mailboxDoors.js · FIX-186. WHO MAY KEEP A MAILBOX CONNECTED, AND THE DOORS THAT CLOSE ONE.
//
// Whether somebody is still on a team is Core's to say (ON_TEAM). The connections are Outreach's, and
// server/mail/mailboxAccess.js does the closing: it registers itself here, so removing somebody, Disconnect and
// the background reads all go through that one file without naming it or its table.
//
//   closeRemoved({ query }, { userId, orgId })             somebody was removed: the line for that history row, or null
//   closeOwn({ query }, { orgId, userId, provider })       somebody disconnects their own
//   closeLeft({ query }, { userId, connectionId, orgId })  close what belongs to anybody who has left
//   mayRead({ query }, id)                                 asked at every door before a read starts: its owner is on the team, and
//                                                          the organization isn't archived. It closes for the first, never the second
//   asleep({ query }, orgId)                               is this organization archived?
//   refuseAsleep({ query }, req, res, what)                a person's press there: if it is archived, answers with ARCHIVED[what] and says true
//   wake({ query }, orgId)                                 brought back: every mailbox there is read now
//   waking(id)                                             is that read still to come, or going on?
//   stillOpen({ query }, id)                               asked in the middle of a read, before anything is filed
//   watch({ query }, id)                                   the same question for work that takes a while: it throws once the answer is no
//   leftWhile({ query }, id, e)                            did this work stop because its owner left or it was archived, not because something failed?
//   keepToken / markRefused({ query }, id, ...)            a refresh writes only to a connection that is still open
//
// If the closing file can't load, these throw, so a read stops rather than going ahead unasked.
"use strict";
let doors = null;
const register = d => { doors = d; };
const ask = name => (...args) => { if (!doors) require("../boot/signalReaders"); return doors[name](...args); };

// The owner of connection `m` can sign in to its organization: an account that hasn't been removed, at home
// there or holding a membership that hasn't been ended. (A removed account signs in nowhere, memberships included.)
const ON_TEAM = `EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.deactivated_at IS NULL
    AND (u.org_id = m.org_id OR EXISTS (SELECT 1 FROM org_memberships o
          WHERE o.user_id = u.id AND o.org_id = m.org_id AND o.revoked_at IS NULL)))`;

// FIX-195: the organization connection `m` is in isn't archived. Archived is asleep, not disconnected: Restore undoes it, so
// every connection and its stored access stay as they are, and nothing is read, filed or written until then. Read from
// the database each time (liveOrgIds remembers its answer for a minute).
const AWAKE = `EXISTS (SELECT 1 FROM orgs g WHERE g.id = m.org_id AND g.archived_at IS NULL)`;

const asleep = async ({ query }, orgId) => (await query("SELECT 1 FROM orgs WHERE id=? AND archived_at IS NOT NULL", [orgId])).length > 0;
// What a person is told there, on the card and by every press that would read or write.
const ARCHIVED = {
  read: "This organization is archived, so Steward isn't reading your email or calendar here. If it's brought back, Steward picks up from where it stopped.",
  connect: "This organization is archived, so an inbox can't be connected here until it's brought back.",
  calendar: "This organization is archived, so Steward can't change your calendar until it's brought back.",
};
async function refuseAsleep(deps, req, res, what) {
  if (!(await asleep(deps, req.user.orgId))) return false;
  res.status(409).json({ error: "org_archived", sentence: ARCHIVED[what] });
  return true;
}

const nameOf = async (query, userId) => ((await query("SELECT name FROM users WHERE id=?", [userId]))[0] || {}).name || null;

module.exports = {
  register, ON_TEAM, AWAKE, nameOf,
  closeRemoved: ask("closeRemoved"), closeOwn: ask("closeOwn"), closeLeft: ask("closeLeft"),
  mayRead: ask("mayRead"), asleep, refuseAsleep, ARCHIVED, wake: ask("wake"), waking: ask("waking"),
  stillOpen: ask("stillOpen"), watch: ask("watch"), leftWhile: ask("leftWhile"), keepToken: ask("keepToken"), markRefused: ask("markRefused"),
};
