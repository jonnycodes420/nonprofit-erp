// server/core/lastChange.js · FIX-164. WHO MADE THE LAST CHANGE TO ONE RECORD.
//
// From the one audit trail, the name from `users`. Never guessed: { me: false, name: null, at: null } is "Somebody".
// `touches(row)` says whether a line of the trail is about the thing being asked about; `also(row)` adds what else the
// caller tells her about it (a page was published, not only saved). Reading only.
"use strict";

async function lastChange(query, { orgId, id, updatedAt, userId, touches, also }) {
  const nobody = { me: false, name: null, at: null };
  try {
    const read = () => query(`SELECT a.user_id, u.name AS user_name, a.created_at, a.request_method, a.request_path, a.before_fields, a.after_fields
        FROM fin_audit_log a LEFT JOIN users u ON u.id = a.user_id AND u.org_id = a.org_id
       WHERE a.org_id = ? AND a.entity_id = ? AND (a.status_code IS NULL OR a.status_code < 400) ORDER BY a.created_at DESC LIMIT 30`, [orgId, id]);
    // The trail is written just after a save answers, so it is given a moment. When the row's last change isn't in it
    // even then, or no person made it (the scheduler), its newest line is about another change, and names the wrong one.
    const behind = rs => !rs.length || new Date(rs[0].created_at) < new Date(updatedAt);
    let rows = await read();
    for (let i = 0; i < 4 && behind(rows); i++) { await new Promise(go => setTimeout(go, 300)); rows = await read(); }
    if (behind(rows)) return nobody;
    const r = rows.find(touches);
    return r ? { me: r.user_id === userId, name: r.user_name || null, at: r.created_at, ...(also ? also(r) : {}) } : nobody;
  } catch (e) { console.error("[last change]", e.message); return nobody; }
}

module.exports = { lastChange };
