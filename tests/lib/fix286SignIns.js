// tests/lib/fix286SignIns.js · FIX-286. A SIGN-IN THAT HAS ENDED STAYS ENDED. Run by sec1-two-factor.test.js §3.
//
// Every order is made certain with a lock this file holds in the database, never with a wait.
"use strict";
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const TOTP = require("../../server/auth/totp");
const { testNow } = require("../clock");

const A = "org_sec1_a", B = "org_sec1_b", PW = "loadtest1234", KEY = 2860286;

module.exports = async function signIns({ ok, api, q }) {
  const hash = bcrypt.hashSync(PW, 4);
  const holder = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await holder.connect();
  const triggers = [["user_sessions", "fix286_new"], ["user_sessions", "fix286_end"], ["support_sessions", "fix286_sup"], ["user_sessions", "fix286_fail"]];
  const untrigger = async () => { for (const [t, n] of triggers) await q(`DROP TRIGGER IF EXISTS ${n} ON ${t}`); };
  const wipe = async () => {
    await untrigger();
    const ids = (await q(`SELECT id FROM users WHERE org_id = ANY($1)`, [[A, B]])).map(r => r.id);
    for (const t of ["user_sessions", "support_sessions", "org_memberships", "mfa_recovery_codes", "mfa_email_codes", "mfa_trusted_browsers", "push_devices"]) await q(`DELETE FROM ${t} WHERE user_id = ANY($1)`, [ids]);
    for (const t of ["fin_audit_log", "users"]) await q(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [[A, B]]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id = ANY($1)`, [[A, B]]).catch(() => {});
  };
  // A write to the table stops here for as long as this file holds the lock.
  const stopAt = async (table, name, when) => { await untrigger(); await q(`CREATE TRIGGER ${name} BEFORE ${when} EXECUTE FUNCTION fix286_stop()`.replace("{t}", table)); };
  const waiting = async () => Number((await q(`SELECT COUNT(*)::int n FROM pg_locks WHERE locktype IN ('advisory','transactionid') AND NOT granted AND pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())`))[0].n);
  const until = async f => { for (let i = 0; i < 400; i++) { if (await f()) return true; await new Promise(r => setTimeout(r, 15)); } return false; };
  // `first` stops inside its write; then `second` is sent, and goes as far as it can; then both go on.
  const inOrder = async (first, second) => {
    await holder.query("SELECT pg_advisory_lock($1)", [KEY]);
    let done = false, held = false;
    try {
      const a = first(); held = await until(async () => (await waiting()) >= 1);
      const b = second().then(r => { done = true; return r; });
      await until(async () => done || (await waiting()) >= 2);
      await holder.query("SELECT pg_advisory_unlock($1)", [KEY]);
      return { a: await a, b: await b, held };
    } finally { await holder.query("SELECT pg_advisory_unlock_all()"); }
  };
  let n = 0;
  const person = async (extra = {}) => {
    const id = `u_sec1x_${++n}`, email = `${id.replace(/_/g, "-")}@sec1.example.org`;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,'Wren Tester',$5,$6)`, [id, A, email, hash, extra.role || "staff", !!extra.superAdmin]);
    if (!extra.alone) await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ($1,$2,$3,'staff','system:test/fix286','FIX-286 test')`, ["mem_" + id, id, B]);
    return { id, email };
  };
  const signIn = async p => { const b = (await api("POST", "/auth/login", null, { email: p.email, password: PW })).body; return b.token || b.setupToken; };
  const sidOf = t => JSON.parse(Buffer.from(t.split(".")[1], "base64url")).sid;
  const alive = async t => (t ? (await api("GET", "/me", t)).status : "no sign-in");
  const switchTo = (t, org = B, more = {}) => api("POST", "/auth/switch-org", t, { orgId: org, ...more });
  const log = async id => (await q(`SELECT 1 FROM fin_audit_log WHERE org_id=$1 AND user_id=$2 AND action ILIKE '%switched into%'`, [B, id])).length;
  const twoFactorOn = async t => { const s = await api("POST", "/me/mfa/setup", t, {}); return api("POST", "/me/mfa/enable", t, { code: TOTP.hotp(s.body.secret, Math.floor(testNow() / 30000)) }); };

  await wipe();
  await q(`CREATE OR REPLACE FUNCTION fix286_stop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock_shared(${KEY}); RETURN NEW; END $$`);
  await q(`CREATE OR REPLACE FUNCTION fix286_break() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fix286: this write fails'; END $$`);
  for (const [id, name] of [[A, "Alder Sec Trust"], [B, "Birch Sec Fund"]])
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind) VALUES ($1,$2,$3,1,'active','team','customer')`, [id, name, id.replace(/_/g, "-")]);

  try {
    const boss = await person({ role: "admin" }), bossTok = await signIn(boss);
    // What ends every sign-in of a person (or every other one). `keeps`: the browser that pressed it goes on.
    const ends = {
      "a new password": { keeps: true, go: me => api("POST", "/me/password", me, { current: PW, next: "Another-long-77" }) },
      "two-factor turned on": { keeps: true, prep: async me => (await api("POST", "/me/mfa/setup", me, {})).body.secret, go: (me, p, secret) => api("POST", "/me/mfa/enable", me, { code: TOTP.hotp(secret, Math.floor(testNow() / 30000)) }) },
      "Sign out everywhere else": { keeps: true, go: me => api("POST", "/me/sessions/sign-out-others", me, {}) },
      "an admin's two-factor reset": { says: [403, "two_factor_required"], go: (me, p) => api("POST", `/org/users/${p.id}/mfa/reset`, bossTok, {}) },
      "an admin's sign out everywhere": { go: (me, p) => api("POST", `/org/users/${p.id}/sign-out-everywhere`, bossTok, {}) },
      "access turned off": { says: [401, "account_deactivated"], go: (me, p) => api("DELETE", `/users/${p.id}`, bossTok) },
    };
    for (const [name, e] of Object.entries(ends)) {
      for (const switchFirst of [true, false]) {
        const p = await person(), me = await signIn(p), other = await signIn(p), prep = e.prep ? await e.prep(me) : null;
        if (switchFirst) await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}')`);
        else await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${sidOf(other)}' AND NEW.revoked_at IS NOT NULL AND NEW.revoked_by IS DISTINCT FROM 'system:switch-org')`);
        const sw = () => switchTo(other), end = () => e.go(me, p, prep);
        const r = switchFirst ? await inOrder(sw, end) : await inOrder(end, sw);
        const [moved, ended] = switchFirst ? [r.a, r.b] : [r.b, r.a];
        await untrigger();
        const after = { held: r.held, ended: ended.status, moved: moved.status, error: moved.body.error, newSignIn: await alive(moved.body.token), old: await alive(other) };
        const word = `§3 ${name}, ${switchFirst ? "a switch begun just before" : "a switch sent just after it began"}`;
        ok(`${word}: no other sign-in works afterwards`, r.held && ended.status < 300 && after.newSignIn !== 200 && after.old === 401, after);
        // Two of them have a nearer reason to refuse her, asked first: her two-factor is to be set up again, her account is off.
        const [status, error] = e.says || [401, "session_revoked"];
        if (!switchFirst) ok(`${word}: refused, and no line says it happened`,
          moved.status === status && moved.body.error === error && (e.says || moved.body.message === "This session was signed out. Please sign in again.") && (await log(p.id)) === 0, { ...after, log: await log(p.id) });
        if (e.keeps) ok(`${word}: the browser that pressed it stays signed in`, (await alive(ended.body.token || me)) === 200, after);
      }
    }

    // The browser that changes its password while another of its own tabs switches.
    for (const [name, e] of Object.entries(ends).filter(([, x]) => x.keeps)) {
      const p = await person(), me = await signIn(p), prep = e.prep ? await e.prep(me) : null;
      await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}')`);
      const r = await inOrder(() => switchTo(me), () => e.go(me, p, prep));
      await untrigger();
      const left = (await q(`SELECT COUNT(*)::int n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [p.id]))[0].n;
      ok(`§3 ${name} while a second tab of the same browser switches: that browser is still signed in, once`, r.held && r.b.status === 200 && (await alive(r.b.body.token)) === 200 && left === 1, { held: r.held, b: r.b.status, left });
    }

    // One sign-in switching twice at once.
    {
      const p = await person(), t = await signIn(p);
      await stopAt("user_sessions", "fix286_new", `INSERT ON {t} FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}')`);
      const r = await inOrder(() => switchTo(t), () => switchTo(t));
      await untrigger();
      const said = [r.a, r.b].map(x => x.status).sort();
      const live = (await q(`SELECT COUNT(*)::int n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [p.id]))[0].n;
      ok("§3 one sign-in switched twice at once: one new sign-in, one refusal, one line in Recent changes", r.held && said.join() === "200,401" && live === 1 && (await log(p.id)) === 1, { said, live, log: await log(p.id) });
    }
    // Making the new one fails: she is where she was.
    {
      const p = await person(), t = await signIn(p);
      await q(`CREATE TRIGGER fix286_fail BEFORE INSERT ON user_sessions FOR EACH ROW WHEN (NEW.org_id = '${B}' AND NEW.user_id = '${p.id}') EXECUTE FUNCTION fix286_break()`);
      const r = await switchTo(t);
      await untrigger();
      ok("§3 a switch that fails leaves the old sign-in working, and no line says it happened", r.status >= 500 && !r.body.token && (await alive(t)) === 200 && (await log(p.id)) === 0, { status: r.status, old: await alive(t) });
      const again = await switchTo(t);
      ok("§3 …and tried again it goes through, with its line", again.status === 200 && (await alive(again.body.token)) === 200 && (await alive(t)) === 401 && (await log(p.id)) === 1, again.status);
    }

    // Steward's own support sign-in, by both doors.
    const doors = { "Switch organization": t => switchTo(t, B, { reason: "Ticket 286: a check" }), "Open as support": t => api("POST", `/admin/orgs/${B}/support/open`, t, {}) };
    for (const [door, open] of Object.entries(doors)) {
      const p = await person({ superAdmin: true, role: "admin", alone: true });
      const t = (await twoFactorOn(await signIn(p))).body.token;
      const s = await open(t);
      const before = await alive(s.body.token);
      const c = await api("POST", "/me/sessions/sign-out-others", t, {});
      const after = await alive(s.body.token);
      ok(`§3 a support sign-in opened by ${door} a moment before "Sign out everywhere else" ends with it`, s.status === 200 && before === 200 && c.status === 200 && after === 401 && (await alive(c.body.token)) === 200, { s: s.status, said: s.body.message, before, c: c.status, after });
      // Another browser's sign-in is ended while it is opening one.
      const other = c.body.token, [row] = await q(`SELECT id FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [p.id]);
      await stopAt("user_sessions", "fix286_end", `UPDATE ON {t} FOR EACH ROW WHEN (NEW.id = '${row.id}' AND NEW.revoked_at IS NOT NULL)`);
      const r = await inOrder(() => api("POST", `/org/users/${p.id}/sign-out-everywhere`, bossTok, {}), () => open(other));
      await untrigger();
      const open_ = (await q(`SELECT COUNT(*)::int n FROM support_sessions WHERE user_id=$1 AND ended_at IS NULL`, [p.id]))[0].n;
      ok(`§3 …and one being opened by ${door} as that sign-in ends is refused, with none left open`, r.held && r.a.status === 200 && r.b.status === 401 && r.b.body.error === "session_revoked" && open_ === 0, { a: r.a.status, b: r.b.status, open: open_ });
    }
  } finally {
    await wipe().catch(e => console.error("fix286 clean-up:", e.message));
    await q("DROP FUNCTION IF EXISTS fix286_stop()"); await q("DROP FUNCTION IF EXISTS fix286_break()");
    await holder.end().catch(() => {});
  }
};
