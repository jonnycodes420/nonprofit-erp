// server/core/mailboxDoors.js · FIX-186. WHO MAY KEEP A MAILBOX CONNECTED, AND THE DOORS THAT CLOSE ONE.
//
// Whether somebody is still on a team is Core's to say (ON_TEAM). The connections are Outreach's, and
// server/mail/mailboxAccess.js does the closing: it registers itself here, so removing somebody, Disconnect and
// the background reads all go through that one file without naming it or its table.
//
//   closeRemoved({ query }, { userId, orgId })             somebody was removed: the line for that history row, or null
//   closeOwn({ query }, { orgId, userId, provider })       somebody disconnects their own
//   closeLeft({ query }, { userId, connectionId, orgId })  close what belongs to anybody who has left
//   stillOpen({ query }, id)                               asked in the middle of a read, before anything is filed
//   watch({ query }, id)                                   the same question for work that takes a while: it throws once the answer is no
//   leftWhile({ query }, id, e)                            did this work stop because its owner left, and not because something failed?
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

const nameOf = async (query, userId) => ((await query("SELECT name FROM users WHERE id=?", [userId]))[0] || {}).name || null;

module.exports = {
  register, ON_TEAM, nameOf,
  closeRemoved: ask("closeRemoved"), closeOwn: ask("closeOwn"), closeLeft: ask("closeLeft"),
  stillOpen: ask("stillOpen"), watch: ask("watch"), leftWhile: ask("leftWhile"), keepToken: ask("keepToken"), markRefused: ask("markRefused"),
};
