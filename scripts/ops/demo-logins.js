#!/usr/bin/env node
// scripts/ops/demo-logins.js · FIX-250. A PRIVATE PASSWORD FOR FOUR DEMO SIGN-INS.
//
// It only looks unless given --apply: it lists the four sign-ins and what each one has open (counts only), in a READ ONLY
// transaction. --apply gives each a private password, signs its browsers out, and ends its unused reset links, trusted
// browsers, API keys, the addresses told about changes that it or its keys added, and its unanswered invitations, with one
// line in each organization's record of changes. All of it is one transaction. Straight after, one more pass ends whatever a
// sign-in made in the moments before that was saved.
//
//   node scripts/ops/demo-logins.js                                       # look
//   node scripts/ops/demo-logins.js --apply --i-know-this-is-prod         # change a remote copy (on Jonathan's yes)
//
// Riverbend and Meadowbrook get the private setting Harborlight has (scripts/lib/demoPassword.js). CREO Arts (Demo) and
// Harbor Music School (Demo) always get a random one that is thrown away, whoever changed it last: their line in the record
// of changes says it was done, and for which stored password, so a later change of any kind shows up here again.
// It stops, before any write, unless each organization it finds is one of ours by kind and by name and holds the sign-in it
// expects. A super-admin's sign-in is left alone. It prints no password, no key and no address.
"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const guard = require("../lib/prodGuard");
const { privatePassword } = require("../lib/demoPassword");
const { databaseIsLocal } = require("../../server/shared/localDatabase");

const APPLY = process.argv.includes("--apply");
const DONE = "demo sign-in closed";
const KINDS = ["demo", "internal_test"];   // as demo-tidy.js: CREO is internal_test on purpose
// Harbor Music School was made by a sign-up, so its sign-in has no fixed id: it is found by the tag in its address
// (scripts/once/seed-build50-demo.js), never by being the first admin.
const LOGINS = [
  { org: "org_riverbend_demo", names: ["Riverbend Food Pantry"], by: "id = $2", who: "u_riverbend_demo", to: "private" },
  { org: "org_meadowbrook_demo", names: ["Meadowbrook Riding Center"], by: "id = $2", who: "u_meadowbrook_demo", to: "private" },
  { org: "org_creo", names: ["CREO Arts (Demo)", "CREO Arts"], by: "id = $2", who: "user_admin", to: "nobody" },
  { org: "org_b6e8feee", names: ["Harbor Music School (Demo)"], by: "strpos(lower(email), $2) > 0", who: "+b50demo@", to: "nobody" },
];
// An address is this sign-in's when it added it by hand, or a key of its did. A copy from before a key could add one has no
// api_key_id column, and there only the first half is asked.
const mineSql = keysAdd => `((w.created_by=$2${keysAdd ? " OR w.api_key_id IN (SELECT id FROM api_keys WHERE org_id=$1 AND created_by=$2)" : ""}) IS TRUE)`;
const byHandSql = MINE => [
  ["other person(s) who can sign in", `(SELECT COUNT(*) FROM users WHERE org_id=$1 AND id<>$2 AND deactivated_at IS NULL)
                                     + (SELECT COUNT(*) FROM org_memberships WHERE org_id=$1 AND user_id<>$2 AND revoked_at IS NULL)`],
  ["other organization(s) this sign-in can open", `(SELECT COUNT(*) FROM org_memberships WHERE org_id<>$1 AND user_id=$2 AND revoked_at IS NULL)`],
  ["API key(s) somebody else made", `(SELECT COUNT(*) FROM api_keys WHERE org_id=$1 AND created_by IS DISTINCT FROM $2 AND revoked_at IS NULL)`],
  ["other web address(es) told about changes", `(SELECT COUNT(*) FROM webhook_endpoints w WHERE org_id=$1 AND paused_at IS NULL AND NOT ${MINE})`],
  ["connected mailbox(es)", `(SELECT COUNT(*) FROM mailbox_connections WHERE org_id=$1 AND status<>'disconnected')
                           + (SELECT COUNT(*) FROM gmail_connections WHERE org_id=$1 AND status<>'disconnected')`],
  ["public giving page(s)", `(SELECT COUNT(*) FROM giving_pages WHERE org_id=$1 AND status='active')`],
  ["online giving (Stripe) account(s)", `(SELECT COUNT(*) FROM orgs WHERE id=$1 AND stripe_account_id IS NOT NULL)`],
  ["payment company connection(s)", `(SELECT COUNT(*) FROM giving_sources WHERE org_id=$1 AND status<>'disconnected')`],
  ["email tool(s)", `(SELECT COUNT(*) FROM email_marketing_connections WHERE org_id=$1 AND status<>'disconnected')`],
  ["bookkeeping connection(s)", `(SELECT COUNT(*) FROM bookkeeping_connections WHERE org_id=$1 AND status<>'disconnected')`],
  ["scheduled report(s) sent by email", `(SELECT COUNT(*) FROM report_schedules WHERE org_id=$1 AND enabled AND deleted_at IS NULL)
                                       + (SELECT COUNT(*) FROM board_pack_schedules WHERE org_id=$1 AND enabled)`],
  ["open email review link(s)", `(SELECT COUNT(*) FROM email_review_links WHERE org_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()))`],
];
const markOf = hash => crypto.createHash("sha256").update(hash).digest("hex").slice(0, 24);   // of the salted, stored form: it says "the same one", nothing more

let stage = "before";   // before → saving (COMMIT is on its way) → saved
const refuse = m => { console.error(`REFUSED: ${m} Nothing was changed.`); process.exit(1); };

async function main() {
  const url = APPLY ? guard.writerDbUrl() : process.env.DATABASE_URL;
  if (!url) refuse("DATABASE_URL is not set.");
  const secret = privatePassword({ refuse });
  const c = new Client({ connectionString: url, ssl: databaseIsLocal(url) ? false : { rejectUnauthorized: false } });
  c.on("error", () => {});   // a lost connection fails the next query, and the message below says where things stand
  await c.connect();
  const q = (sql, p) => c.query(sql, p).then(r => r.rows);
  const n = async (sql, p) => Number((await q(`SELECT ${sql} AS n`, p))[0].n);
  // Worked out first, so nothing slow happens between the first write and the save.
  if (APPLY) for (const L of LOGINS) L.hash = await bcrypt.hash(L.to === "private" ? secret : crypto.randomBytes(32).toString("hex"), 12);

  await c.query(APPLY ? "BEGIN" : "BEGIN READ ONLY");
  const MINE = mineSql(await n(`(SELECT COUNT(*) FROM pg_attribute WHERE attrelid=to_regclass('webhook_endpoints') AND attname='api_key_id' AND NOT attisdropped)`) > 0);
  const BY_HAND = byHandSql(MINE);
  const found = [];
  for (const L of LOGINS) {
    const [o] = await q(`SELECT name, org_kind FROM orgs WHERE id=$1`, [L.org]);
    if (!o) { console.log(`${L.names[0]}: not in this database.`); continue; }
    if (!KINDS.includes(o.org_kind) || !L.names.includes(o.name)) refuse(`${L.org} should be ${L.names[0]}, a demo of ours, but here it is "${o.name}" (kind: ${o.org_kind || "not set"}).`);
    const us = await q(`SELECT id, password_hash, is_super_admin, mfa_enabled_at, sessions_valid_after FROM users WHERE org_id=$1 AND ${L.by}${APPLY ? " FOR UPDATE" : ""}`, [L.org, L.who]);
    if (us.length !== 1) refuse(`${o.name}: the demo sign-in isn't there (${us.length} found). Look at who can sign in by hand; nobody else's sign-in is changed in its place.`);
    found.push({ ...L, name: o.name, u: us[0], at: [L.org, us[0].id] });
  }

  // Everything a sign-in made that would outlive its password.
  const endMade = async ({ at }) => {
    const addresses = await q(`DELETE FROM webhook_endpoints w WHERE org_id=$1 AND ${MINE} RETURNING id`, at);
    const keys = await q(`UPDATE api_keys SET revoked_at=NOW() WHERE org_id=$1 AND created_by=$2 AND revoked_at IS NULL RETURNING id`, at);
    const invites = await q(`UPDATE invites SET revoked_at=NOW() WHERE org_id=$1 AND invited_by=$2 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id`, at);
    return { keysEnded: keys.length, addressesEnded: addresses.length, invitationsEnded: invites.length };
  };
  const endBrowsers = async ids => {
    await q(`UPDATE password_reset_tokens SET used=true WHERE user_id = ANY($1) AND used=false`, [ids]);
    await q(`DELETE FROM mfa_trusted_browsers WHERE user_id = ANY($1)`, [ids]);
    // A few seconds ahead, so a sign-in that was checked against the old password and finishes after this is ended too.
    await q(`UPDATE users SET sessions_valid_after=clock_timestamp() + INTERVAL '5 seconds' WHERE id = ANY($1)`, [ids]);
    await q(`UPDATE user_sessions SET revoked_at=NOW(), revoked_by='system:demo-logins' WHERE user_id = ANY($1) AND revoked_at IS NULL`, [ids]);
  };
  const record = (f, changes) => q(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, request_method, request_path, created_at)
             VALUES ($1,$2,'system:demo-logins','Demo sign-ins','system',$3,'user',$4,$5,'SCRIPT','scripts/ops/demo-logins.js',clock_timestamp())`,
    ["al_" + crypto.randomBytes(10).toString("hex"), f.org, DONE, f.u.id, JSON.stringify({ ...changes, mark: f.mark })]);

  let left = 0, byHand = 0;
  const changed = [];
  for (const f of found) {
    const { u, at } = f;
    if (u.is_super_admin) { byHand++; console.log(`${f.name}: its sign-in is a super-admin's, so it was left alone. Look at it by hand.`); continue; }
    f.mark = markOf(u.password_hash);
    const ok = f.to === "private" ? await bcrypt.compare(secret, u.password_hash)
      : await n(`(SELECT COUNT(*) FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND action=$3 AND user_id='system:demo-logins' AND strpos(changes::text, $4) > 0)`, [...at, DONE, f.mark]) > 0;
    const keys = await n(`(SELECT COUNT(*) FROM api_keys WHERE org_id=$1 AND created_by=$2 AND revoked_at IS NULL)`, at);
    const addresses = await n(`(SELECT COUNT(*) FROM webhook_endpoints w WHERE org_id=$1 AND ${MINE})`, at);
    const invites = await n(`(SELECT COUNT(*) FROM invites WHERE org_id=$1 AND invited_by=$2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW())`, at);
    const browsers = await n(`(SELECT COUNT(*) FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL AND last_active_at > NOW() - INTERVAL '8 days')`, [u.id]);
    // Opened before the last change of password and never ended.
    const old = await n(`(SELECT COUNT(*) FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL AND last_active_at > NOW() - INTERVAL '8 days' AND created_at < $2)`, [u.id, u.sessions_valid_after]);
    const hand = [];
    for (const [what, sql] of BY_HAND) { const [x] = await q(`SELECT ${sql} AS n, $1::text AS o, $2::text AS u`, at); if (Number(x.n)) hand.push(`${x.n} ${what}`); }
    if (u.mfa_enabled_at) hand.push("two-step sign-in is on");
    byHand += hand.length;
    console.log(`${f.name}: ${ok ? "its password is private" : "its password needs changing"}.`);
    console.log(`   made with it and open: ${keys} API key(s), ${addresses} web address(es) told about changes, ${invites} invitation(s); browsers signed in within 8 days: ${browsers}, ${old} of them from before its last change`);
    console.log(`   look by hand: ${hand.join(", ") || "nothing"}`);
    if (ok && !keys && !addresses && !invites && !old) continue;
    left++;
    if (!APPLY) continue;
    if (!ok) { await q(`UPDATE users SET password_hash=$1 WHERE id=$2 AND org_id=$3`, [f.hash, u.id, f.org]); f.mark = markOf(f.hash); }
    const ended = await endMade(f);
    await record(f, { password: ok ? "kept" : "changed", ...ended });
    changed.push(f);
    console.log(`   changing: ${ok ? "password kept" : "new password"}, every browser signed out; ${ended.keysEnded} key(s), ${ended.addressesEnded} address(es) and ${ended.invitationsEnded} invitation(s) ended.`);
  }
  const ids = changed.map(f => f.u.id);
  if (ids.length) await endBrowsers(ids);   // last, so the least time passes before the save
  if (!APPLY) await c.query("ROLLBACK");
  else {
    stage = "saving";
    if ((await c.query("COMMIT")).command !== "COMMIT") { stage = "before"; throw new Error("the database didn't save it"); }
    stage = "saved";
    // Whatever the old password opened or made while that was being saved. Both or neither.
    if (ids.length) {
      await c.query("BEGIN");
      for (const f of changed) { const more = await endMade(f); if (Object.values(more).some(Boolean)) await record(f, { password: "kept", ...more }); }
      await endBrowsers(ids);
      await c.query("COMMIT");
    }
  }
  await c.end().catch(() => {});
  const hand = byHand ? ` ${byHand} thing(s) above still need a look by hand.` : "";
  console.log(APPLY && ids.length ? `\nSaved. Wait a minute, then run it again without --apply: a browser that was open can take 30 seconds to be signed out.${hand}`
    : left ? `\n${left} to change. Nothing was changed. Add --apply to change them.${hand}` : `\nNothing to change with this script.${hand}`);
}
main().catch(e => {
  console.error({ before: "FAILED, nothing was changed:", saving: "FAILED while saving. It isn't known whether the change was saved. Run it again without --apply to see:",
    saved: "FAILED after the change was saved: the new passwords are in, but the last pass that signs browsers out didn't finish. Run it with --apply again:" }[stage], e.message);
  process.exit(1);
});
