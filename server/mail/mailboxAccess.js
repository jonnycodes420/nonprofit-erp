// server/mail/mailboxAccess.js · FIX-186. A MAILBOX IS READ ONLY WHILE ITS OWNER IS ON THE TEAM.
//
// The consent behind a connected mailbox is one person's, and only they can pause or disconnect it. So
// the connection lasts as long as they can sign in to the organization it is in, and not a read longer.
// ON_TEAM is the one test of that. Everything that closes a connection does it here: Disconnect, removing
// somebody from the team, and every background read, which asks before it reads and closes the connection
// instead when its owner has gone. No admin sees, pauses or reads a colleague's mailbox through any of it.
//
// Closing drops the token and keeps the conversations already filed, as Disconnect always has.
"use strict";

// The owner of connection `m` can sign in to its organization: an account that hasn't been removed, at home
// there or holding a membership that hasn't been ended. (A removed account signs in nowhere, memberships included.)
const ON_TEAM = `EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.deactivated_at IS NULL
    AND (u.org_id = m.org_id OR EXISTS (SELECT 1 FROM org_memberships o
          WHERE o.user_id = u.id AND o.org_id = m.org_id AND o.revoked_at IS NULL)))`;

const APP = { google: "Gmail", microsoft: "Outlook" };

const close = (query, where, args) => query(
  `UPDATE mailbox_connections m SET status='disconnected', credentials_sealed=NULL, token_expires_at=NULL, paused=false, updated_at=NOW()
    WHERE m.status <> 'disconnected' AND ${where} RETURNING m.id, m.org_id, m.user_id, m.provider`, args);

// Somebody disconnects their own. Returns the connections closed; none means there was nothing connected.
const closeOwn = ({ query }, { orgId, userId, provider }) =>
  close(query, "m.org_id=? AND m.user_id=? AND m.provider=?", [orgId, userId, provider]);

// Close every connection whose owner has left its organization: one person's, one connection, one
// organization's, or all of them. `toldIn` is an organization whose history the caller is already writing
// (the removal's own line, which names the admin); every other one gets a line from system:mailbox-close.
async function closeLeft({ query }, { userId = null, connectionId = null, orgId = null, toldIn = null } = {}) {
  const rows = await close(query,
    `(?::text IS NULL OR m.user_id = ?) AND (?::text IS NULL OR m.id = ?) AND (?::text IS NULL OR m.org_id = ?) AND NOT ${ON_TEAM}`,
    [userId, userId, connectionId, connectionId, orgId, orgId]);
  for (const r of rows) {
    if (r.org_id === toldIn) continue;
    const app = APP[r.provider] || "A mailbox";
    await require("../../middleware/auditTrail").insertAuditRow({
      orgId: r.org_id, actorId: "system:mailbox-close", actorName: "Steward", actorKind: "system",
      action: "disconnected", entityType: "mailbox", entityId: r.id, entityLabel: app, changes: {}, before: null, after: null,
      summary: `${app} was disconnected because the person who connected it is no longer on the team.`,
      recordCount: 1, method: null, path: "system:mailbox-close", status: null, ip: null,
    }).catch(e => console.error("[mailbox] close history:", e.message));
  }
  return rows;
}

// Somebody was just removed from `orgId`. Returns the sentence for the removal's own history line, or null when
// they had no mailbox there. The removal stands even if this fails: the next read closes the connection instead.
async function closeRemoved(deps, { userId, orgId }) {
  const rows = await closeLeft(deps, { userId, toldIn: orgId })
    .catch(e => { console.error("[mailbox] closing after a removal:", e.message); return []; });
  const apps = rows.filter(r => r.org_id === orgId).map(r => APP[r.provider] || "mailbox");
  if (!apps.length) return null;
  const [u] = await deps.query("SELECT name FROM users WHERE id=?", [userId]).catch(() => []);
  return `Removed ${(u && u.name) || "somebody"} from the team and disconnected their ${apps.join(" and ")}.`;
}

// Asked in the middle of a read, before anything is filed: a long read can outlast its owner's place on the team.
const stillOpen = async ({ query }, id) =>
  (await query(`SELECT 1 FROM mailbox_connections m WHERE m.id=? AND m.status <> 'disconnected' AND ${ON_TEAM}`, [id])).length > 0;

// A refreshed token is kept only on a connection that is still open, so a refresh that was in flight when it
// closed never puts a token back. False means it closed, and the token must not be used.
const keepToken = async ({ query }, id, sealed, expiresAt) =>
  (await query(`UPDATE mailbox_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW()
                 WHERE id=? AND status <> 'disconnected' RETURNING id`, [sealed, expiresAt, id])).length > 0;
const markRefused = ({ query }, id, sentence) =>
  query(`UPDATE mailbox_connections SET status='error', last_error=?, last_error_at=NOW() WHERE id=? AND status <> 'disconnected' RETURNING id`, [sentence, id]);

module.exports = { closeOwn, closeLeft, closeRemoved, stillOpen, keepToken, markRefused };
