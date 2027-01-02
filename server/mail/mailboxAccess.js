// server/mail/mailboxAccess.js · FIX-186. A MAILBOX IS READ ONLY WHILE ITS OWNER IS ON THE TEAM.
//
// The consent behind a connected mailbox is one person's, and only they can pause or disconnect it. So
// the connection lasts as long as they can sign in to the organization it is in, and not a read longer.
// ON_TEAM (server/core/mailboxDoors.js) is the one test of that. Everything that closes a connection does it
// here: Disconnect, removing somebody from the team, and every background read, which asks before it reads and
// closes the connection instead when its owner has gone. No admin sees, pauses or reads a colleague's mailbox
// through any of it.
//
// FIX-195: and only while that organization isn't archived (AWAKE). Archived is asleep, so nothing is closed for it: the
// connection and its token stay, and bringing the organization back needs no new sign-in. Every read asks `mayRead`
// before it starts and `stillOpen` (through `watch`) as it goes.
//
// Closing drops the token and keeps the conversations already filed, as Disconnect always has.
"use strict";

const DOORS = require("../core/mailboxDoors");
const { ON_TEAM, AWAKE, nameOf } = DOORS;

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
  const left = () => close(query,
    `(?::text IS NULL OR m.user_id = ?) AND (?::text IS NULL OR m.id = ?) AND (?::text IS NULL OR m.org_id = ?) AND NOT ${ON_TEAM}`,
    [userId, userId, connectionId, connectionId, orgId, orgId]);
  // FIX-99: with no connection and no organization named, it closes them wherever the person has left, on purpose.
  const rows = orgId || connectionId ? await left()
    : await require("../db/orgScope").acrossOrgs("somebody who left has their mailbox closed in every organization they left", left);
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
  const name = await nameOf(deps.query, userId).catch(() => null);
  return `Removed ${name || "somebody"} from the team and disconnected their ${apps.join(" and ")}.`;
}

// Asked in the middle of a read, before anything is filed: a long read can outlast its owner's place on the team,
// or the organization being archived.
const stillOpen = async ({ query }, id) =>
  (await query(`SELECT 1 FROM mailbox_connections m WHERE m.id=? AND m.status <> 'disconnected' AND ${ON_TEAM} AND ${AWAKE}`, [id])).length > 0;

// Asked at every door before a read starts. An owner who has left is closed here; an archived organization is left as it is.
const mayRead = async (deps, id) => !(await closeLeft(deps, { connectionId: id })).length && stillOpen(deps, id);

// Brought back. What came while it slept wasn't read and its notices were dropped, so each mailbox is read now, as a job
// under a key of its own (routes/jobs.js mailboxWake). That key also lets the card tell "catching up" from a mailbox that
// stopped being read: the everyday read's key is busy every five minutes, and would hide that.
const WAKE = id => "mailboxWake:" + id;
async function wake({ query }, orgId) {
  const mine = await query("SELECT id, user_id, provider FROM mailbox_connections WHERE org_id=? AND status='active' AND paused IS NOT TRUE AND credentials_sealed IS NOT NULL", [orgId]);
  for (const m of mine) await require("../jobs/jobQueue").enqueue({ name: "mailboxWake", orgId, key: WAKE(m.id), priority: 2,
    payload: { connectionId: m.id, userId: m.user_id, orgId, provider: m.provider } });
}
const waking = id => require("../jobs/jobQueue").keyBusy(WAKE(id));

// The same question for work that takes a while: call it before each request to the provider, and with `true` before
// each thing written, here or on their calendar. It asks the database at most once a second unless told `true`, and
// once the answer has been no it is always no. A no throws, so a loop stops where it is and nothing after it runs;
// `reason` is what the readers' own error handling lets through.
const watch = (deps, id) => {
  let last = -Infinity, left = false;
  return async (now = false) => {
    if (!left && (now || performance.now() - last >= 1000)) { last = performance.now(); left = !(await stillOpen(deps, id)); }
    if (left) throw Object.assign(new Error("the mailbox was disconnected"), { reason: "not_connected" });
  };
};
// Work that stopped because its owner left, or because the organization was archived, hasn't failed, however it noticed (a refresh refused at that moment included).
const leftWhile = async (deps, id, e) => (e && e.reason === "not_connected") || !(await stillOpen(deps, id).catch(() => true));

// A refreshed token is kept only on a connection that is still open, so a refresh that was in flight when it
// closed never puts a token back. False means it closed, and the token must not be used.
const keepToken = async ({ query }, id, sealed, expiresAt) =>
  (await query(`UPDATE mailbox_connections SET credentials_sealed=?, token_expires_at=?, updated_at=NOW()
                 WHERE id=? AND status <> 'disconnected' RETURNING id`, [sealed, expiresAt, id])).length > 0;
const markRefused = ({ query }, id, sentence) =>
  query(`UPDATE mailbox_connections SET status='error', last_error=?, last_error_at=NOW() WHERE id=? AND status <> 'disconnected' RETURNING id`, [sentence, id]);

const access = { mayRead, wake, waking, closeOwn, closeLeft, closeRemoved, stillOpen, watch, leftWhile, keepToken, markRefused };
DOORS.register(access);
module.exports = access;
