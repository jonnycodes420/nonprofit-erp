#!/usr/bin/env node
// scripts/ops/demo-logins.js · FIX-250. A PRIVATE PASSWORD FOR FOUR DEMO SIGN-INS.
//
// It only looks unless given --apply: it lists the four sign-ins and what each one has open (counts only), in a READ ONLY
// transaction. --apply gives each a private password, signs its browsers out, and ends its unused reset links, trusted
// browsers, API keys (with the addresses each key added) and unanswered invitations, with one line in each organization's
// record of changes. All of it is one transaction: if anything fails, nothing changed.
//
//   node scripts/ops/demo-logins.js                                       # look
//   node scripts/ops/demo-logins.js --apply --i-know-this-is-prod         # change a remote copy (on Jonathan's yes)
//
// Riverbend and Meadowbrook get the private setting Harborlight has (scripts/lib/demoPassword.js). CREO Arts (Demo) and
// Harbor Music School (Demo) get a random one that is thrown away. CREO's is left alone if somebody already changed it, and
// so is any sign-in that is a super-admin's. It prints no password, no key and no address.
"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const guard = require("../lib/prodGuard");
const { dbHost } = require("../lib/dbHost");
const { privatePassword, BOOT_PASSWORD } = require("../lib/demoPassword");

const APPLY = process.argv.includes("--apply");
const DONE = "demo sign-in closed";
const LOGINS = [
  { org: "org_riverbend_demo", user: "u_riverbend_demo", name: "Riverbend Food Pantry", to: "private" },
  { org: "org_meadowbrook_demo", user: "u_meadowbrook_demo", name: "Meadowbrook Riding Center", to: "private" },
  { org: "org_creo", user: "user_admin", name: "CREO Arts (Demo)", to: "nobody", was: BOOT_PASSWORD },
  { org: "org_b6e8feee", name: "Harbor Music School (Demo)", to: "nobody" },   // made by a sign-up, so its first admin is the one
];

async function main() {
  const url = APPLY ? guard.writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("REFUSED: DATABASE_URL is not set."); process.exit(1); }
  const secret = privatePassword({ refuse: m => { console.error(`REFUSED: ${m}`); process.exit(1); } });
  const c = new Client({ connectionString: url, ssl: ["localhost", "127.0.0.1"].includes(dbHost(url)) ? false : { rejectUnauthorized: false } });
  await c.connect();
  const q = (sql, p) => c.query(sql, p).then(r => r.rows);
  const n = async (sql, p) => Number((await q(sql, p))[0].n);
  let left = 0;
  await c.query(APPLY ? "BEGIN" : "BEGIN READ ONLY");
  for (const L of LOGINS) {
    const [u] = await q(`SELECT id, password_hash, is_super_admin, mfa_enabled_at FROM users
                          WHERE org_id=$1 AND ${L.user ? "id=$2" : "role=$2"} ORDER BY created_at, id LIMIT 1${APPLY ? " FOR UPDATE" : ""}`, [L.org, L.user || "admin"]);
    if (!u) { console.log(`${L.name}: not in this database.`); continue; }
    if (u.is_super_admin) { left++; console.log(`${L.name}: its sign-in is a super-admin's, so it was left alone. Look at it by hand.`); continue; }
    const at = [L.org, u.id];
    const ok = L.to === "private" ? bcrypt.compareSync(secret, u.password_hash)
      : L.was ? !bcrypt.compareSync(L.was, u.password_hash)
      : await n(`SELECT COUNT(*) AS n FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND action=$3`, [...at, DONE]) > 0;
    const keys = await n(`SELECT COUNT(*) AS n FROM api_keys WHERE org_id=$1 AND created_by=$2 AND revoked_at IS NULL`, at);
    const invites = await n(`SELECT COUNT(*) AS n FROM invites WHERE org_id=$1 AND invited_by=$2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()`, at);
    const browsers = await n(`SELECT COUNT(*) AS n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL AND last_active_at > NOW() - INTERVAL '8 days'`, [u.id]);
    const others = await n(`SELECT (SELECT COUNT(*) FROM users WHERE org_id=$1 AND id<>$2 AND deactivated_at IS NULL)
                                 + (SELECT COUNT(*) FROM org_memberships WHERE org_id=$1 AND user_id<>$2 AND revoked_at IS NULL) AS n`, at);
    const mailboxes = await n(`SELECT COUNT(*) AS n FROM mailbox_connections WHERE org_id=$1 AND status='active'`, [L.org]);
    const pages = await n(`SELECT COUNT(*) AS n FROM giving_pages WHERE org_id=$1 AND status='active'`, [L.org]);
    const hooks = await n(`SELECT COUNT(*) AS n FROM webhook_endpoints WHERE org_id=$1 AND paused_at IS NULL`, [L.org]);
    console.log(`${L.name}: ${ok ? "its password is private" : "its password needs changing"}.`);
    console.log(`   made with it and open: ${keys} API key(s), ${invites} invitation(s); browsers signed in within 8 days: ${browsers}`);
    console.log(`   look by hand: ${others} other person(s) who can sign in, ${mailboxes} connected mailbox(es), ${pages} public giving page(s), ${hooks} web address(es) told about changes${u.mfa_enabled_at ? ", and two-step sign-in is on" : ""}`);
    const open = !ok || keys || invites;
    if (open) left++;
    if (!APPLY || !open) continue;
    if (!ok) {
      // A few seconds ahead, so a sign-in with the old password while this is being saved is ended too.
      await q(`UPDATE users SET password_hash=$1, sessions_valid_after=clock_timestamp() + INTERVAL '5 seconds' WHERE id=$2 AND org_id=$3`,
        [bcrypt.hashSync(L.to === "private" ? secret : crypto.randomBytes(32).toString("hex"), 12), u.id, L.org]);
      await q(`UPDATE user_sessions SET revoked_at=NOW(), revoked_by='system:demo-logins' WHERE user_id=$1 AND revoked_at IS NULL`, [u.id]);
      await q(`UPDATE password_reset_tokens SET used=true WHERE user_id=$1 AND used=false`, [u.id]);
      await q(`DELETE FROM mfa_trusted_browsers WHERE user_id=$1`, [u.id]);
    }
    // As the app does it (server/connections/webhooksOut.js): a key and the addresses it added end together.
    const ended = await q(`UPDATE api_keys SET revoked_at=NOW() WHERE org_id=$1 AND created_by=$2 AND revoked_at IS NULL RETURNING id`, at);
    await q(`DELETE FROM webhook_endpoints WHERE org_id=$1 AND api_key_id = ANY($2)`, [L.org, ended.map(k => k.id)]);
    const withdrawn = await q(`UPDATE invites SET revoked_at=NOW() WHERE org_id=$1 AND invited_by=$2 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id`, at);
    await q(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, request_method, request_path)
             VALUES ($1,$2,'system:demo-logins','Demo sign-ins','system',$3,'user',$4,$5,'SCRIPT','scripts/ops/demo-logins.js')`,
      ["al_" + crypto.randomBytes(10).toString("hex"), L.org, DONE, u.id, JSON.stringify({ password: ok ? "kept" : "changed", keysEnded: ended.length, invitationsEnded: withdrawn.length })]);
    console.log(`   changing: ${ok ? "password kept" : "new password, every browser signed out"}; ${ended.length} key(s) and ${withdrawn.length} invitation(s) ended.`);
  }
  await c.query(APPLY ? "COMMIT" : "ROLLBACK");
  await c.end();
  console.log(APPLY ? "\nSaved. Wait a minute, then run it again without --apply: a browser that was open can take 30 seconds to be signed out."
    : left ? `\n${left} to change. Nothing was changed. Add --apply to change them.` : "\nNothing to change.");
}
main().catch(e => { console.error("FAILED, nothing was changed:", e.message); process.exit(1); });
